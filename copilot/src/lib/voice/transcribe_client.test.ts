// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServerErrorBody } from '../api_envelope'
import type { TranscribeErrorCode } from './error_codes'
import { mapServerErrorBodyToTranscribeErrorCode, transcribeClient } from './transcribe_client'

const blob = new Blob(['audio-bytes'], { type: 'audio/webm' })
const noop = (): void => {}

// 200 `text/event-stream` of transcript SSE lines (P070-02 Phase 5), mirroring
// what /api/transcribe's relay re-emits.
const sseResponse = (lines: string[]): Response => {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) {
        controller.enqueue(encoder.encode(line))
      }
      controller.close()
    },
  })
  return new Response(stream, { status: 200 })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('transcribeClient request shape', () => {
  it('POSTs the blob to /api/transcribe with content-type + abort signal, and streams deltas into the final text', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        sseResponse([
          'data: {"type":"transcript.text.delta","delta":"hel"}\n\n',
          'data: {"type":"transcript.text.delta","delta":"lo"}\n\n',
          'data: {"type":"transcript.text.done","text":"hello"}\n\n',
          'data: [DONE]\n\n',
        ]),
      )
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()
    const deltas: string[] = []
    const result = await transcribeClient({
      blob,
      signal: controller.signal,
      onDelta: (text) => deltas.push(text),
    })
    expect(result).toEqual({ success: true, data: { text: 'hello' } })
    expect(deltas).toEqual(['hel', 'hello'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url.toString()).toMatch(/\/api\/transcribe$/)
    expect(url.toString()).not.toContain('share')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(blob)
    expect(init.headers).toEqual({ 'content-type': 'audio/webm' })
    expect(init.signal).toBe(controller.signal)
  })

  it.each([
    ['the visitor discarded it', true, 'cancelled'],
    ['the visitor did not', false, 'service_unavailable'],
  ])('maps a fetch AbortError when %s', async (_case, discarded, code) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' })),
    )
    const visitor = new AbortController()
    if (discarded) {
      visitor.abort()
    }
    const result = await transcribeClient({ blob, signal: visitor.signal, onDelta: noop })
    expect(result).toEqual({ success: false, error: { code, message: expect.any(String) } })
  })

  it('maps a non-abort network error to service_unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const result = await transcribeClient({
      blob,
      signal: new AbortController().signal,
      onDelta: noop,
    })
    expect(result).toMatchObject({ success: false, error: { code: 'service_unavailable' } })
  })

  it('maps a non-2xx ServerErrorBody to its UI code', async () => {
    const body = JSON.stringify({ error: 'rate_limited', reason: 'lifetime' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, { status: 429 })))
    const result = await transcribeClient({
      blob,
      signal: new AbortController().signal,
      onDelta: noop,
    })
    expect(result).toMatchObject({ success: false, error: { code: 'rate_limited' } })
  })

  it('an empty transcript (no speech) maps to bad_request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(sseResponse(['data: {"type":"transcript.text.done","text":""}\n\n'])),
    )
    const result = await transcribeClient({
      blob,
      signal: new AbortController().signal,
      onDelta: noop,
    })
    expect(result).toMatchObject({ success: false, error: { code: 'bad_request' } })
  })
})

describe('transcribeClient incomplete streams', () => {
  it('keeps a done transcript whatever the stream does after it', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          sseResponse([
            'data: {"type":"transcript.text.done","text":"Total 100"}\n\n',
            'data: {"type":"transcript.failed"}\n\n',
          ]),
        ),
    )
    const result = await transcribeClient({ blob, signal: new AbortController().signal, onDelta: noop })
    expect(result).toEqual({ success: true, data: { text: 'Total 100' } })
  })

  it.each([
    ['ends without the done event', ['data: {"type":"transcript.text.delta","delta":"Half a sen"}\n\n']],
    [
      'reports the relay failure event, even with a done event after it',
      [
        'data: {"type":"transcript.text.delta","delta":"Half a sen"}\n\n',
        'data: {"type":"transcript.failed"}\n\n',
        'data: {"type":"transcript.text.done","text":"Half a sentence"}\n\n',
      ],
    ],
  ])('a stream that %s is a failure, never the partial transcript', async (_case, lines) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sseResponse(lines)))
    const result = await transcribeClient({ blob, signal: new AbortController().signal, onDelta: noop })
    expect(result).toMatchObject({ success: false, error: { code: 'service_unavailable' } })
  })
})

describe('mapServerErrorBodyToTranscribeErrorCode (exhaustive)', () => {
  const cases: Array<[ServerErrorBody, TranscribeErrorCode]> = [
    [{ error: 'forbidden_blocked' }, 'unauthorized'],
    [{ error: 'forbidden_origin' }, 'unauthorized'],
    [{ error: 'rate_limited', reason: 'lifetime' }, 'rate_limited'],
    [{ error: 'payload_too_large', message: 'x' }, 'too_large'],
    [{ error: 'unsupported_media_type', message: 'x' }, 'unsupported_media_type'],
    [{ error: 'bad_request', message: 'x' }, 'bad_request'],
    [{ error: 'service_unavailable', reason: 'x' }, 'service_unavailable'],
  ]

  it.each(cases)('maps %o → %s', (body, expected) => {
    expect(mapServerErrorBodyToTranscribeErrorCode(body)).toBe(expected)
  })
})
