import type { ServerErrorBody } from '../lib/api_envelope'
import { TRANSCRIPTION_MODEL } from '../lib/byok/providers'
import { monitoring, normalizeError } from '../lib/monitoring'
import { recordingUploadFor } from '../lib/voice/recording_format'
import {
  MAX_TRANSCRIPT_CHARS,
  parseTranscriptDataLine,
  TRANSCRIPT_DELTA_EVENT,
  TRANSCRIPT_DONE_EVENT,
  TRANSCRIPT_FAILED_EVENT,
  type TranscriptEvent,
} from '../lib/voice/transcript_sse'

// Server-side streaming relay for the demo (SimplePDF-paid) transcription path
// (P070-02 Phase 5). The AI SDK's experimental_transcribe returns a complete
// result, so streaming bypasses it with a direct multipart POST + `stream: true`
// to OpenAI. The upstream SSE is PARSED and RE-EMITTED as sanitized
// `transcript.text.delta` / `.done` events carrying ONLY the transcript text, or
// a `transcript.failed` event when the upstream breaks —
// provider error events and unknown shapes are dropped, so no raw provider
// string ever reaches the browser (the same no-raw-provider-text contract the
// JSON route enforced via mapTranscriptionError). The wire shape is identical
// to the BYOK path, so the client consumer (`drainTranscriptSse`) is shared.
//
// Metering / auth / body validation all run in the route BEFORE this is called;
// this function owns only the paid upstream call + sanitized relay.

const OPENAI_TRANSCRIBE_URL = 'https://api.openai.com/v1/audio/transcriptions'

// A failure observed BEFORE the relay stream starts (non-OK upstream status,
// network error, timeout/abort to first byte). The route turns this into a
// sanitized JSON response with the right status — exactly as the old one-shot
// route did. Mid-stream failures can't become a JSON body (status 200 is
// already committed); they travel as a `transcript.failed` event, and the client
// treats a stream without `done` as a failure too.
type PreStreamError = { status: number; body: ServerErrorBody; logReason: string }

export type StreamTranscriptionResult =
  | { ok: true; response: Response }
  | { ok: false; error: PreStreamError }

const mapPreStreamThrow = ({
  error,
  clientAborted,
}: {
  error: unknown
  clientAborted: boolean
}): PreStreamError => {
  if (clientAborted) {
    return {
      status: 503,
      body: { error: 'service_unavailable', reason: 'client_aborted' },
      logReason: 'client_aborted',
    }
  }
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return {
      status: 503,
      body: { error: 'service_unavailable', reason: 'upstream_timeout' },
      logReason: 'upstream_timeout',
    }
  }
  return {
    status: 503,
    body: { error: 'service_unavailable', reason: 'upstream_error' },
    logReason: `upstream_unknown:${normalizeError(error)}`,
  }
}

// Mirrors the old APICallError mapping: a provider 400 is the user's audio
// (sanitized bad_request); every other non-OK status is an upstream fault.
const mapUpstreamStatus = (status: number): PreStreamError => {
  if (status === 400) {
    return {
      status: 400,
      body: { error: 'bad_request', message: 'Could not transcribe the audio' },
      logReason: 'upstream_invalid_audio',
    }
  }
  return {
    status: 503,
    body: { error: 'service_unavailable', reason: 'upstream_error' },
    logReason: `upstream_status_${status}`,
  }
}

const sanitizedSse = (event: TranscriptEvent): string => {
  const payload = (():
    | { type: typeof TRANSCRIPT_FAILED_EVENT }
    | { type: typeof TRANSCRIPT_DELTA_EVENT; delta: string }
    | { type: typeof TRANSCRIPT_DONE_EVENT; text: string } => {
    switch (event.kind) {
      case 'failed':
        return { type: TRANSCRIPT_FAILED_EVENT }
      case 'delta':
        return { type: TRANSCRIPT_DELTA_EVENT, delta: event.text }
      case 'done':
        return { type: TRANSCRIPT_DONE_EVENT, text: event.text }
      default:
        event satisfies never
        return { type: TRANSCRIPT_FAILED_EVENT }
    }
  })()
  return `data: ${JSON.stringify(payload)}\n\n`
}

type LineOutcome = 'dropped' | 'relayed' | 'over_cap'

const buildSanitizedRelay = ({
  upstream,
  requestSignal,
  ipHash,
  bytes,
  startedAt,
}: {
  upstream: ReadableStream<Uint8Array>
  requestSignal: AbortSignal
  ipHash: string
  bytes: Uint8Array<ArrayBuffer>
  startedAt: number
}): ReadableStream<Uint8Array> => {
  const reader = upstream.getReader()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ''
  let accumulatedChars = 0
  let done: string | null = null
  // One terminal outcome per relay: the first of finished, failed or the visitor leaving is the only one logged.
  const relay: { state: 'open' | 'finished' | 'failed' | 'visitor_left' } = { state: 'open' }
  // The visitor leaving (the request aborts, or the response is cancelled) ends the upstream read: no upstream fault.
  const markVisitorLeft = (): void => {
    if (relay.state !== 'open') {
      return
    }
    relay.state = 'visitor_left'
    monitoring.info('transcribe.cancelled', { ip_hash: ipHash })
  }
  // The upstream may already have failed by then (the runtime aborts the upstream fetch first): its cancel rejects.
  const releaseUpstream = (): Promise<void> => reader.cancel().catch(() => undefined)
  // Relays one upstream line as a sanitized event, checked against the cap before anything is enqueued.
  const relayLine = (controller: ReadableStreamDefaultController<Uint8Array>, line: string): LineOutcome => {
    const event = parseTranscriptDataLine(line)
    if (event === null) {
      // Dropped (provider error event / unknown shape) — never relayed.
      return 'dropped'
    }
    switch (event.kind) {
      case 'delta':
        if (accumulatedChars + event.text.length > MAX_TRANSCRIPT_CHARS) {
          return 'over_cap'
        }
        accumulatedChars += event.text.length
        break
      case 'done':
        if (event.text.length > MAX_TRANSCRIPT_CHARS) {
          return 'over_cap'
        }
        done = event.text
        break
      case 'failed':
        // The relay's own event: an upstream copy is not relayed (the relay ends the stream itself).
        return 'dropped'
      default:
        event satisfies never
        return 'dropped'
    }
    controller.enqueue(encoder.encode(sanitizedSse(event)))
    return 'relayed'
  }
  // Relays lines until the done event (final: nothing after it is read or relayed) or the cap.
  const relayLines = (
    controller: ReadableStreamDefaultController<Uint8Array>,
    lines: string[],
  ): LineOutcome => {
    const relayed = { any: false }
    for (const line of lines) {
      const outcome = relayLine(controller, line)
      switch (outcome) {
        case 'over_cap':
          return 'over_cap'
        case 'relayed':
          relayed.any = true
          break
        case 'dropped':
          break
        default:
          outcome satisfies never
      }
      if (done !== null) {
        break
      }
    }
    return relayed.any ? 'relayed' : 'dropped'
  }
  const failRelay = (controller: ReadableStreamDefaultController<Uint8Array>, detail: string): void => {
    relay.state = 'failed'
    monitoring.error('transcribe.failed', { ip_hash: ipHash, detail })
    controller.enqueue(encoder.encode(sanitizedSse({ kind: 'failed' })))
    controller.close()
    void releaseUpstream()
  }
  const finishRelay = (controller: ReadableStreamDefaultController<Uint8Array>, finalText: string): void => {
    relay.state = 'finished'
    if (finalText.trim() === '') {
      monitoring.warn('transcribe.empty', { ip_hash: ipHash, bytes: bytes.byteLength })
    } else {
      monitoring.info('transcribe.done', {
        ip_hash: ipHash,
        bytes: bytes.byteLength,
        elapsed_ms: Date.now() - startedAt,
      })
    }
    controller.close()
    void releaseUpstream()
  }
  // Ends the relay once the transcript is final or the upstream closed; returns whether it ended.
  const endIfFinal = (
    controller: ReadableStreamDefaultController<Uint8Array>,
    upstreamEnded: boolean,
  ): boolean => {
    if (done !== null) {
      finishRelay(controller, done)
      return true
    }
    if (upstreamEnded) {
      failRelay(controller, 'stream_ended_without_done')
      return true
    }
    return false
  }
  return new ReadableStream<Uint8Array>({
    // Each pull reads upstream until it has at least one sanitized event to
    // enqueue, or the upstream closes — never resolving empty (dropped events
    // alone would otherwise stall the stream).
    async pull(controller) {
      try {
        while (true) {
          const chunk = await reader.read()
          if (relay.state !== 'open') {
            return
          }
          // An upstream may end its last event without the trailing newline.
          const lines = chunk.done
            ? [buffer]
            : (buffer + decoder.decode(chunk.value, { stream: true })).split('\n')
          buffer = chunk.done ? '' : (lines.pop() ?? '')
          const relayed = relayLines(controller, lines)
          switch (relayed) {
            case 'over_cap':
              // Defense-in-depth: an upstream that never stops streaming would
              // otherwise grow the transcript unbounded.
              failRelay(controller, 'transcript_cap_exceeded')
              return
            case 'relayed':
              endIfFinal(controller, chunk.done)
              return
            case 'dropped':
              if (endIfFinal(controller, chunk.done)) {
                return
              }
              break
            default:
              relayed satisfies never
              return
          }
        }
      } catch (error) {
        if (relay.state !== 'open') {
          return
        }
        if (requestSignal.aborted) {
          markVisitorLeft()
          controller.close()
          return
        }
        // Mid-stream upstream fault: the 200 and partial deltas are already
        // committed, so the failure travels as a sanitized event (no raw
        // provider text).
        failRelay(controller, `stream:${error instanceof Error ? normalizeError(error) : 'unknown'}`)
      }
    },
    cancel: () => {
      markVisitorLeft()
      return releaseUpstream()
    },
  })
}

export const streamTranscription = async ({
  apiKey,
  bytes,
  mimeType,
  requestSignal,
  timeoutMs,
  ipHash,
  startedAt,
}: {
  apiKey: string
  bytes: Uint8Array<ArrayBuffer>
  // The recorded container's mime (from the request content-type) so the
  // upstream upload is named for its real format — Safari MP4 must not be sent
  // as `.webm`. Derived to a filename + Blob type via the recording-format owner.
  mimeType: string
  requestSignal: AbortSignal
  timeoutMs: number
  ipHash: string
  startedAt: number
}): Promise<StreamTranscriptionResult> => {
  const combined = AbortSignal.any([requestSignal, AbortSignal.timeout(timeoutMs)])
  const upload = recordingUploadFor(mimeType)
  const form = new FormData()
  form.append('model', TRANSCRIPTION_MODEL.id)
  form.append('file', new Blob([bytes], { type: upload.type }), upload.fileName)
  form.append('stream', 'true')

  const opened = await (async (): Promise<
    { ok: true; response: Response } | { ok: false; error: unknown }
  > => {
    try {
      const response = await fetch(OPENAI_TRANSCRIBE_URL, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}` },
        body: form,
        signal: combined,
      })
      return { ok: true, response }
    } catch (error) {
      return { ok: false, error }
    }
  })()
  if (!opened.ok) {
    return {
      ok: false,
      error: mapPreStreamThrow({ error: opened.error, clientAborted: requestSignal.aborted }),
    }
  }
  if (!opened.response.ok) {
    return { ok: false, error: mapUpstreamStatus(opened.response.status) }
  }
  if (opened.response.body === null) {
    return {
      ok: false,
      error: {
        status: 503,
        body: { error: 'service_unavailable', reason: 'upstream_error' },
        logReason: 'upstream_no_body',
      },
    }
  }
  return {
    ok: true,
    response: new Response(
      buildSanitizedRelay({ upstream: opened.response.body, requestSignal, ipHash, bytes, startedAt }),
      {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' },
      },
    ),
  }
}
