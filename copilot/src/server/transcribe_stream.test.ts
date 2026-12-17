import { afterEach, describe, expect, it, vi } from 'vitest'
import { monitoring } from '../lib/monitoring'
import { drainTranscriptSse, MAX_TRANSCRIPT_CHARS } from '../lib/voice/transcript_sse'
import { streamTranscription } from './transcribe_stream'

const bytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02])
const fresh = (): AbortSignal => new AbortController().signal

const sseResponse = (lines: string[], status = 200): Response => {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(line))
      }
      controller.close()
    },
  })
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } })
}

// Drains the relayed body to its raw re-emitted SSE wire text (how the real
// client reads it). Avoids Response.text(), which stalls over a custom
// pull-driven stream in this Node version.
const readWire = async (body: ReadableStream<Uint8Array>): Promise<string> => {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let wire = ''
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) {
      break
    }
    wire += decoder.decode(chunk.value, { stream: true })
  }
  return wire
}

const call = (over?: { signal?: AbortSignal; timeoutMs?: number; mimeType?: string }) =>
  streamTranscription({
    apiKey: 'sk-demo',
    bytes,
    mimeType: over?.mimeType ?? 'audio/webm',
    requestSignal: over?.signal ?? fresh(),
    timeoutMs: over?.timeoutMs ?? 30_000,
    ipHash: 'iphash',
    startedAt: 0,
  })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('streamTranscription upstream request shape', () => {
  it('POSTs a stream:true multipart form with the model + bearer key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(['data: [DONE]\n\n']))
    vi.stubGlobal('fetch', fetchMock)
    await call()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions')
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ authorization: 'Bearer sk-demo' })
    expect(init.body).toBeInstanceOf(FormData)
    expect(init.body.get('model')).toBe('gpt-transcribe')
    expect(init.body.get('stream')).toBe('true')
  })
})

describe('streamTranscription relay (sanitized re-emission)', () => {
  it('re-emits only delta/done events, and a client consumer drains them to the final text', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'data: {"type":"transcript.text.delta","delta":"Hel"}\n\n',
            'data: {"type":"transcript.text.delta","delta":"lo"}\n\n',
            'data: {"type":"transcript.text.done","text":"Hello"}\n\n',
          ]),
        ),
    )
    const result = await call()
    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.response.status).toBe(200)
    expect(result.response.headers.get('content-type')).toContain('text/event-stream')
    const body = result.response.body
    expect(body).not.toBeNull()
    if (body === null) {
      return
    }
    const deltas: string[] = []
    const drained = await drainTranscriptSse({
      body,
      onDelta: (text) => deltas.push(text),
      isAborted: () => false,
      source: 'relay',
    })
    expect(deltas).toEqual(['Hel', 'Hello'])
    expect(drained).toEqual({ ok: true, text: 'Hello' })
  })

  it('drops a provider error event mid-stream — no raw provider text reaches the wire', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'data: {"type":"transcript.text.delta","delta":"Hi"}\n\n',
            'data: {"error":{"message":"RAW_PROVIDER_LEAK secret detail"}}\n\n',
            'data: {"type":"transcript.text.done","text":"Hi"}\n\n',
          ]),
        ),
    )
    const result = await call()
    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    const body = result.response.body
    expect(body).not.toBeNull()
    if (body === null) {
      return
    }
    const wire = await readWire(body)
    expect(wire).not.toContain('RAW_PROVIDER_LEAK')
    expect(wire).toContain('transcript.text.delta')
    expect(wire).toContain('transcript.text.done')
  })

  it('an upstream that ends without the done event is relayed and logged as a failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(sseResponse(['data: {"type":"transcript.text.delta","delta":"Half a sen"}\n\n'])),
    )
    using errors = vi.spyOn(monitoring, 'error')
    const result = await call()
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    expect(await readWire(result.response.body)).toContain('"type":"transcript.failed"')
    expect(errors).toHaveBeenCalledWith('transcribe.failed', {
      ip_hash: 'iphash',
      detail: 'stream_ended_without_done',
    })
  })

  it('relays a done event the upstream ends without its trailing newline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(sseResponse(['data: {"type":"transcript.text.done","text":"Hello"}'])),
    )
    const result = await call()
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    const drained = await drainTranscriptSse({
      body: result.response.body,
      onDelta: () => {},
      isAborted: () => false,
      source: 'relay',
    })
    expect(drained).toEqual({ ok: true, text: 'Hello' })
  })

  it('a discard that also fails the upstream read is still only a cancel', async () => {
    const encoder = new TextEncoder()
    const upstream: { fail: (error: Error) => void } = { fail: () => {} }
    const pending = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"transcript.text.delta","delta":"Half a sen"}\n\n'))
        upstream.fail = (error) => controller.error(error)
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(pending, { status: 200 })))
    using errors = vi.spyOn(monitoring, 'error')
    const result = await call()
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    const reader = result.response.body.getReader()
    await reader.read()
    const inFlight = reader.read().catch(() => null)
    await new Promise((resolve) => setTimeout(resolve, 0))
    upstream.fail(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    await reader.cancel()
    await inFlight
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(errors).not.toHaveBeenCalled()
  })

  it('the done event is final: an upstream that then stalls and breaks cannot turn it into a failure', async () => {
    const encoder = new TextEncoder()
    const upstream: { fail: (error: Error) => void } = { fail: () => {} }
    const lingering = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"transcript.text.delta","delta":"Tot"}\n\n'))
        controller.enqueue(encoder.encode('data: {"type":"transcript.text.done","text":"Total 100"}\n\n'))
        upstream.fail = (error) => controller.error(error)
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(lingering, { status: 200 })))
    using errors = vi.spyOn(monitoring, 'error')
    const result = await call()
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    const [toWire, toClient] = result.response.body.tee()
    const relayed = Promise.all([
      readWire(toWire),
      drainTranscriptSse({ body: toClient, onDelta: () => {}, isAborted: () => false, source: 'relay' }),
    ])
    await new Promise((resolve) => setTimeout(resolve, 0))
    upstream.fail(new Error('upstream deadline'))
    const [wire, drained] = await relayed
    expect(wire).not.toContain('transcript.failed')
    expect(drained).toEqual({ ok: true, text: 'Total 100' })
    expect(errors).not.toHaveBeenCalled()
  })

  it('a request that aborts before the relay is cancelled is still only a cancel', async () => {
    const encoder = new TextEncoder()
    const visitor = new AbortController()
    const signalAware = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"type":"transcript.text.delta","delta":"Half a sen"}\n\n'))
        visitor.signal.addEventListener('abort', () =>
          controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        )
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(signalAware, { status: 200 })))
    using errors = vi.spyOn(monitoring, 'error')
    using infos = vi.spyOn(monitoring, 'info')
    const result = await call({ signal: visitor.signal })
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    const reader = result.response.body.getReader()
    await reader.read()
    const inFlight = reader.read().catch(() => null)
    await new Promise((resolve) => setTimeout(resolve, 0))
    visitor.abort()
    await inFlight
    await reader.cancel()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(errors).not.toHaveBeenCalled()
    expect(infos.mock.calls.filter(([event]) => event === 'transcribe.cancelled')).toHaveLength(1)
  })

  it.each([
    [
      'an over-cap done event',
      (huge: string) => [`data: {"type":"transcript.text.done","text":"${huge}"}\n\n`],
    ],
    [
      'an over-cap done event without its newline',
      (huge: string) => [`data: {"type":"transcript.text.done","text":"${huge}"}`],
    ],
    [
      'an over-cap delta before a done event',
      (huge: string) => [
        `data: {"type":"transcript.text.delta","delta":"${huge}"}\n\ndata: {"type":"transcript.text.done","text":"short"}\n\n`,
      ],
    ],
  ])('relays only the failure event for %s', async (_case, lines) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(sseResponse(lines('x'.repeat(MAX_TRANSCRIPT_CHARS + 1)))),
    )
    using errors = vi.spyOn(monitoring, 'error')
    using infos = vi.spyOn(monitoring, 'info')
    const result = await call()
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    const [toWire, toClient] = result.response.body.tee()
    const [wire, drained] = await Promise.all([
      readWire(toWire),
      drainTranscriptSse({ body: toClient, onDelta: () => {}, isAborted: () => false, source: 'relay' }),
    ])
    expect(wire).not.toContain('transcript.text')
    expect(wire.match(/transcript\.failed/g)).toHaveLength(1)
    expect(drained).toEqual({ ok: false, code: 'service_unavailable' })
    expect(errors).toHaveBeenCalledExactlyOnceWith('transcribe.failed', {
      ip_hash: 'iphash',
      detail: 'transcript_cap_exceeded',
    })
    expect(infos).not.toHaveBeenCalledWith('transcribe.done', expect.anything())
  })

  it.each([
    ['a finished', '"short"', 'transcribe.done'],
    ['a failed', `"${'x'.repeat(MAX_TRANSCRIPT_CHARS + 1)}"`, 'transcribe.failed'],
  ])('%s relay cancelled while its last events are still queued logs no cancel', async (_case, doneText, outcome) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            `data: {"type":"transcript.text.delta","delta":"Hi"}\n\ndata: {"type":"transcript.text.done","text":${doneText}}\n\n`,
          ]),
        ),
    )
    using errors = vi.spyOn(monitoring, 'error')
    using infos = vi.spyOn(monitoring, 'info')
    const result = await call()
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    const reader = result.response.body.getReader()
    await reader.read()
    await reader.cancel()
    const logged = [...infos.mock.calls, ...errors.mock.calls].map(([event]) => event)
    expect(logged).toContain(outcome)
    expect(logged).not.toContain('transcribe.cancelled')
  })

  it('does not relay an upstream copy of its own failure event, and ends once', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'data: {"type":"transcript.text.delta","delta":"Hi"}\n\n',
            'data: {"type":"transcript.failed"}\n\n',
          ]),
        ),
    )
    const result = await call()
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    const wire = await readWire(result.response.body)
    expect(wire.match(/transcript\.failed/g)).toHaveLength(1)
  })

  it('a visitor discarding the transcription is logged as a cancel, not as an upstream failure', async () => {
    const encoder = new TextEncoder()
    const pulls: string[] = []
    const pending = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls.push('pull')
        if (pulls.length === 1) {
          controller.enqueue(
            encoder.encode('data: {"type":"transcript.text.delta","delta":"Half a sen"}\n\n'),
          )
        }
        return new Promise<void>(() => {})
      },
      // The runtime aborts the upstream fetch before cancelling the relay: the upstream's own cancel then rejects.
      cancel() {
        throw new Error('The upstream request was already aborted')
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(pending, { status: 200 })))
    using errors = vi.spyOn(monitoring, 'error')
    using infos = vi.spyOn(monitoring, 'info')
    const result = await call()
    if (!result.ok || result.response.body === null) {
      throw new Error('The relay did not start')
    }
    const reader = result.response.body.getReader()
    await reader.read()
    // A consumer keeps reading (as the runtime does): the relay's next pull is in flight at the discard.
    const inFlight = reader.read().catch(() => null)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await reader.cancel()
    await inFlight
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(infos).toHaveBeenCalledWith('transcribe.cancelled', { ip_hash: 'iphash' })
    expect(errors).not.toHaveBeenCalled()
  })

  it('an upstream that breaks mid-stream reaches the client as a failure, never as the partial transcript', async () => {
    const encoder = new TextEncoder()
    const pulls: string[] = []
    const breaking = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls.push('pull')
        if (pulls.length === 1) {
          controller.enqueue(
            encoder.encode('data: {"type":"transcript.text.delta","delta":"Half a sen"}\n\n'),
          )
          return
        }
        controller.error(new Error('upstream reset'))
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(breaking, { status: 200 })))
    const result = await call()
    expect(result.ok).toBe(true)
    if (!result.ok || result.response.body === null) {
      return
    }
    const [toWire, toClient] = result.response.body.tee()
    const [wire, drained] = await Promise.all([
      readWire(toWire),
      drainTranscriptSse({ body: toClient, onDelta: () => {}, isAborted: () => false, source: 'relay' }),
    ])
    expect(wire).toContain('"delta":"Half a sen"')
    expect(wire).toContain('"type":"transcript.failed"')
    expect(wire).not.toContain('upstream reset')
    expect(drained).toEqual({ ok: false, code: 'service_unavailable' })
  })
})

describe('streamTranscription pre-stream failures (sanitized, status-mapped)', () => {
  it('upstream 400 → bad_request 400 (sanitized, no raw body)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('RAW_PROVIDER_LEAK', { status: 400 })))
    const result = await call()
    expect(result).toEqual({
      ok: false,
      error: {
        status: 400,
        body: { error: 'bad_request', message: 'Could not transcribe the audio' },
        logReason: 'upstream_invalid_audio',
      },
    })
  })

  it('upstream 401 → service_unavailable 503 upstream_error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('nope', { status: 401 })))
    const result = await call()
    expect(result).toMatchObject({
      ok: false,
      error: {
        status: 503,
        body: { error: 'service_unavailable', reason: 'upstream_error' },
        logReason: 'upstream_status_401',
      },
    })
  })

  it('upstream 503 → service_unavailable 503 upstream_error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('boom', { status: 503 })))
    const result = await call()
    expect(result).toMatchObject({
      ok: false,
      error: {
        status: 503,
        body: { error: 'service_unavailable', reason: 'upstream_error' },
        logReason: 'upstream_status_503',
      },
    })
  })

  it('network throw → service_unavailable 503 (upstream_unknown)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const result = await call()
    expect(result).toMatchObject({
      ok: false,
      error: { status: 503, body: { error: 'service_unavailable', reason: 'upstream_error' } },
    })
    if (!result.ok) {
      expect(result.error.logReason).toContain('upstream_unknown')
    }
  })

  it('upstream TimeoutError → service_unavailable 503 upstream_timeout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' })),
    )
    const result = await call()
    expect(result).toMatchObject({
      ok: false,
      error: {
        status: 503,
        body: { error: 'service_unavailable', reason: 'upstream_timeout' },
        logReason: 'upstream_timeout',
      },
    })
  })

  it('client-aborted (AbortError + aborted request signal) → 503 client_aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' })),
    )
    const result = await call({ signal: controller.signal })
    expect(result).toMatchObject({
      ok: false,
      error: {
        status: 503,
        body: { error: 'service_unavailable', reason: 'client_aborted' },
        logReason: 'client_aborted',
      },
    })
  })

  it('upstream 200 with no body → service_unavailable 503 upstream_no_body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })))
    const result = await call()
    expect(result).toMatchObject({
      ok: false,
      error: {
        status: 503,
        body: { error: 'service_unavailable', reason: 'upstream_error' },
        logReason: 'upstream_no_body',
      },
    })
  })
})
