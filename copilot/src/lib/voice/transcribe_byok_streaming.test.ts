// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ByokSttConfig } from '../byok/providers'
import { transcribeByokStreaming } from './transcribe_byok_streaming'

const openai: ByokSttConfig = { provider: 'openai', model: 'gpt-4o-mini-transcribe', apiKey: 'sk-test' }
const bytes = new Uint8Array([1, 2, 3])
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
  return new Response(stream, { status })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('transcribeByokStreaming', () => {
  it('parses SSE deltas, emits accumulated text, and returns the final transcript', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'data: {"type":"transcript.text.delta","delta":"Hello"}\n\n',
            'data: {"type":"transcript.text.delta","delta":" world"}\n\n',
            'data: {"type":"transcript.text.done","text":"Hello world"}\n\n',
            'data: [DONE]\n\n',
          ]),
        ),
    )
    const deltas: string[] = []
    const result = await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/webm',
      signal: fresh(),
      config: openai,
      onDelta: (text) => deltas.push(text),
    })
    expect(deltas).toEqual(['Hello', 'Hello world'])
    expect(result).toEqual({ success: true, data: { text: 'Hello world' } })
  })

  it('names the multipart upload for the recorded container (Safari MP4, not .webm)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(sseResponse(['data: [DONE]\n\n']))
    vi.stubGlobal('fetch', fetchMock)
    await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/mp4',
      signal: fresh(),
      config: openai,
      onDelta: () => {},
    })
    const file = fetchMock.mock.calls[0][1].body.get('file')
    expect(file.name).toBe('audio.mp4')
    expect(file.type).toBe('audio/mp4')
  })

  it('falls back to the accumulated deltas when no done event arrives', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(sseResponse(['data: {"type":"transcript.text.delta","delta":"partial"}\n\n'])),
    )
    const result = await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/webm',
      signal: fresh(),
      config: openai,
      onDelta: () => {},
    })
    expect(result).toEqual({ success: true, data: { text: 'partial' } })
  })

  // The 60 s deadline is injected: it fires while the body drains, with no visitor action.
  it('a deadline during the drain is a failure the visitor sees, not a silent cancellation', async () => {
    const deadline = new AbortController()
    using _timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
    const encoder = new TextEncoder()
    // The body fails only when the request's own signal aborts, as a real fetch body does.
    const fetchMock = vi.fn(async (_url: string, init: { signal: AbortSignal }): Promise<Response> => {
      const pulls: string[] = []
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls.push('pull')
          if (pulls.length === 1) {
            controller.enqueue(encoder.encode('data: {"type":"transcript.text.delta","delta":"partial"}\n\n'))
            return
          }
          return new Promise<void>((_resolve, reject) => {
            init.signal.addEventListener('abort', () =>
              reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })),
            )
          })
        },
      })
      return new Response(body, { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const visitor = new AbortController()
    const result = await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/webm',
      signal: visitor.signal,
      config: openai,
      onDelta: () => deadline.abort(new DOMException('The deadline passed.', 'TimeoutError')),
    })
    expect(fetchMock.mock.calls[0]?.[1]?.signal.aborted).toBe(true)
    expect(visitor.signal.aborted).toBe(false)
    expect(result).toMatchObject({ success: false, error: { code: 'service_unavailable' } })
  })

  it('ignores a relay failure event from a provider stream, which may send deltas only', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'data: {"type":"transcript.text.delta","delta":"partial"}\n\n',
            'data: {"type":"transcript.failed"}\n\n',
          ]),
        ),
    )
    const result = await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/webm',
      signal: fresh(),
      config: openai,
      onDelta: () => {},
    })
    expect(result).toEqual({ success: true, data: { text: 'partial' } })
  })

  it('a request aborted before its headers, with the visitor still waiting, is a failure, not a cancellation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' })),
    )
    const result = await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/webm',
      signal: fresh(),
      config: openai,
      onDelta: () => {},
    })
    expect(result).toMatchObject({ success: false, error: { code: 'service_unavailable' } })
  })

  it('maps a 401 to a sanitized unauthorized failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('RAW', { status: 401 })))
    const result = await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/webm',
      signal: fresh(),
      config: openai,
      onDelta: () => {},
    })
    expect(result).toMatchObject({ success: false, error: { code: 'unauthorized' } })
    expect(JSON.stringify(result)).not.toContain('RAW')
  })

  it('maps a network error to service_unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const result = await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/webm',
      signal: fresh(),
      config: openai,
      onDelta: () => {},
    })
    expect(result).toMatchObject({ success: false, error: { code: 'service_unavailable' } })
  })

  it('empty stream → bad_request (no speech)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(['data: [DONE]\n\n'])))
    const result = await transcribeByokStreaming({
      audioBytes: bytes,
      mimeType: 'audio/webm',
      signal: fresh(),
      config: openai,
      onDelta: () => {},
    })
    expect(result).toMatchObject({ success: false, error: { code: 'bad_request' } })
  })
})
