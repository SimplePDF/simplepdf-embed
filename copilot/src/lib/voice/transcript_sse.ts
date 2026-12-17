import type { TranscribeClientErrorCode } from './error_codes'

// Single owner of the OpenAI-compatible transcription SSE contract (P070-02
// Phase 5). Both streaming paths return a `text/event-stream` of
// `transcript.text.delta` / `transcript.text.done` events:
//   - BYOK browser-direct: straight from the user's provider.
//   - Demo server: `/api/transcribe` relays OpenAI's stream, re-emitting these
//     EXACT event shapes after sanitizing them, plus its own `transcript.failed`.
// Because the wire shape is identical, the client consumer (`drainTranscriptSse`)
// is shared by both, and the server relay reuses the same line parser to
// sanitize — so the two can never drift.

export const TRANSCRIPT_DELTA_EVENT = 'transcript.text.delta'
export const TRANSCRIPT_DONE_EVENT = 'transcript.text.done'
// Not an OpenAI event: the demo relay sends it when the upstream stream breaks, so a partial transcript is never
// taken for a complete one.
export const TRANSCRIPT_FAILED_EVENT = 'transcript.failed'

export type TranscriptEvent =
  | { kind: 'delta'; text: string }
  | { kind: 'done'; text: string }
  | { kind: 'failed' }

// Defense-in-depth cap on the accumulated transcript. A ~2-minute recording
// transcribes to a few thousand chars; this is far above any legitimate output
// but bounds heap if an upstream misbehaves — relevant on the BYOK path, where
// the upstream is a user-configured endpoint, not api.openai.com. Exceeding it
// degrades to a sanitized failure rather than unbounded growth.
export const MAX_TRANSCRIPT_CHARS = 200_000

// One parsed SSE JSON payload → its transcript event (or null for unknown
// shapes). Matches the event types EXACTLY (`transcript.text.delta` / `.done` /
// `transcript.failed`): anything else — including a provider error event —
// returns null and is dropped, which is what keeps raw provider strings out of
// the relayed stream.
export const readTranscriptEvent = (json: unknown): TranscriptEvent | null => {
  if (typeof json !== 'object' || json === null) {
    return null
  }
  const type = 'type' in json && typeof json.type === 'string' ? json.type : ''
  if (type === TRANSCRIPT_DELTA_EVENT && 'delta' in json && typeof json.delta === 'string') {
    return { kind: 'delta', text: json.delta }
  }
  if (type === TRANSCRIPT_DONE_EVENT && 'text' in json && typeof json.text === 'string') {
    return { kind: 'done', text: json.text }
  }
  if (type === TRANSCRIPT_FAILED_EVENT) {
    return { kind: 'failed' }
  }
  return null
}

// One raw SSE line → its transcript event, or null (non-`data:` line, `[DONE]`,
// empty payload, or unparseable JSON).
export const parseTranscriptDataLine = (line: string): TranscriptEvent | null => {
  const trimmed = line.trim()
  if (!trimmed.startsWith('data:')) {
    return null
  }
  const payload = trimmed.slice(5).trim()
  if (payload === '' || payload === '[DONE]') {
    return null
  }
  const parsed = ((): unknown => {
    try {
      return JSON.parse(payload)
    } catch {
      return null
    }
  })()
  return readTranscriptEvent(parsed)
}

// Drain a transcription SSE body to its final transcript, emitting the
// accumulated text on every delta. `isAborted` reports the caller's own
// cancellation: any other interruption (a deadline included) is a failure the
// visitor sees. The demo `relay` always ends with `done` or `transcript.failed`;
// a BYOK `provider` may legitimately send deltas only. An empty final
// transcript is reported as `bad_request` (no speech), matching the JSON
// route's old empty-text → 400, so both streaming callers surface "no speech"
// identically.
export const drainTranscriptSse = async ({
  body,
  onDelta,
  isAborted,
  source,
}: {
  body: ReadableStream<Uint8Array>
  onDelta: (textSoFar: string) => void
  isAborted: () => boolean
  source: 'relay' | 'provider'
}): Promise<{ ok: true; text: string } | { ok: false; code: TranscribeClientErrorCode }> => {
  const isRelay = ((): boolean => {
    switch (source) {
      case 'relay':
        return true
      case 'provider':
        return false
      default:
        source satisfies never
        return true
    }
  })()
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const drained = await (async (): Promise<
    { ok: true; text: string } | { ok: false; code: TranscribeClientErrorCode }
  > => {
    let buffer = ''
    let accumulated = ''
    let done: string | null = null
    // Applies one SSE line: accumulates a delta (emitting it only if still under
    // the cap, so an over-cap string is never pushed to the UI) or records the
    // done text. Returns false to abort the drain (over the cap, or the relay's failure event).
    const applyLine = (line: string): boolean => {
      const event = parseTranscriptDataLine(line)
      if (event === null) {
        return true
      }
      switch (event.kind) {
        case 'failed':
          return !isRelay
        case 'delta':
          accumulated += event.text
          if (accumulated.length > MAX_TRANSCRIPT_CHARS) {
            return false
          }
          onDelta(accumulated)
          return true
        case 'done':
          done = event.text
          return event.text.length <= MAX_TRANSCRIPT_CHARS
        default:
          event satisfies never
          return false
      }
    }
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) {
          break
        }
        buffer += decoder.decode(chunk.value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!applyLine(line)) {
            return { ok: false, code: 'service_unavailable' }
          }
          // The done event is final: whatever the connection does afterwards cannot undo it.
          if (done !== null) {
            void reader.cancel().catch(() => undefined)
            return { ok: true, text: done }
          }
        }
      }
      // A compliant OpenAI stream ends events with `\n\n`, but a non-spec BYOK
      // endpoint may omit the final newline — parse the leftover line too.
      if (!applyLine(buffer)) {
        return { ok: false, code: 'service_unavailable' }
      }
    } catch {
      return { ok: false, code: isAborted() ? 'cancelled' : 'service_unavailable' }
    }
    if (done === null && isRelay) {
      return { ok: false, code: 'service_unavailable' }
    }
    return { ok: true, text: done ?? accumulated }
  })()
  if (!drained.ok) {
    return drained
  }
  if (drained.text.trim() === '') {
    return { ok: false, code: 'bad_request' }
  }
  return { ok: true, text: drained.text }
}
