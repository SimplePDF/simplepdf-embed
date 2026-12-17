import { createServer, type Server, type ServerResponse } from 'node:http'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { monitoring } from '../../lib/monitoring'
import { summarizePostHandler } from './summarize'

// A local Anthropic-compatible endpoint (ANTHROPIC_BASE_URL). It rejects a request whose pages carry the marker,
// quoting the marker as a provider error can quote submitted text, answers "overloaded" (529, retried once) to a
// request carrying OVERLOADED, and never answers any other request, as a slow provider does.
const MARKER = 'marker-7f3a-page-text'
const OVERLOADED = 'overloaded-2c9e'
const overloadedAttempts: string[] = []

const provider: Server = createServer((request, response) => {
  const chunks: Buffer[] = []
  request.on('data', (chunk: Buffer) => chunks.push(chunk))
  request.on('end', () => {
    const sent = Buffer.concat(chunks).toString('utf8')
    if (sent.includes(OVERLOADED)) {
      overloadedAttempts.push(OVERLOADED)
      response.writeHead(529, { 'content-type': 'application/json', 'retry-after-ms': '1' })
      response.end(
        JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }),
      )
      return
    }
    if (!sent.includes(MARKER)) {
      return
    }
    response.writeHead(400, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify({
        type: 'error',
        error: { type: 'invalid_request_error', message: `Cannot read ${MARKER}` },
      }),
    )
  })
})

beforeAll(async () => {
  await new Promise<void>((resolve, reject) => {
    provider.once('error', reject)
    provider.listen(0, '127.0.0.1', resolve)
  })
  const address = provider.address()
  if (address === null || typeof address === 'string') {
    throw new Error('The local provider is not listening on a port')
  }
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${address.port}/v1`
  process.env.DEMO_CHAT_API_KEY = 'sk-demo-chat'
  process.env.DEMO_CHAT_MODEL = 'anthropic_haiku_4_5'
  process.env.DEMO_RATE_LIMIT_TURNS = '1000'
  process.env.DEMO_STT_OPENAI_API_KEY = 'sk-transcribe-test'
})
afterAll(async () => {
  provider.closeAllConnections()
  await new Promise<void>((resolve) => provider.close(() => resolve()))
})

const summarize = ({ content, signal }: { content: string; signal?: AbortSignal }): Promise<Response> =>
  summarizePostHandler({
    request: new Request('http://localhost/api/summarize', {
      method: 'POST',
      headers: {
        host: 'localhost',
        origin: 'http://localhost',
        'x-real-ip': '10.2.0.1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ pages: [{ page: 1, content }] }),
      signal,
    }),
  })

it('closes the provider connection when the visitor disconnects', async () => {
  using errors = vi.spyOn(monitoring, 'error')
  using infos = vi.spyOn(monitoring, 'info')
  const upstreamArrived = new Promise<ServerResponse>((resolve) =>
    provider.once('request', (_request, response) => resolve(response)),
  )
  const visitor = new AbortController()
  const pending = summarize({ content: 'Name, address, signature.', signal: visitor.signal })
  const upstream = await upstreamArrived
  const upstreamClosed = new Promise<void>((resolve) => upstream.once('close', () => resolve()))
  visitor.abort()
  await upstreamClosed
  const response = await pending
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: 'service_unavailable', reason: 'upstream_error' })
  expect(infos).toHaveBeenCalledExactlyOnceWith('summarize.aborted', { ip_hash: expect.any(String) })
  expect(errors).not.toHaveBeenCalled()
})

it('keeps the provider error message out of the response and the log', async () => {
  using errors = vi.spyOn(monitoring, 'error')
  const response = await summarize({ content: `Section 1: ${MARKER}` })
  expect(response.status).toBe(503)
  expect(await response.text()).not.toContain(MARKER)
  expect(errors).toHaveBeenCalledExactlyOnceWith('summarize.failed', {
    ip_hash: expect.any(String),
    detail: 'AI_APICallError:400',
  })
})

it('logs the status of a provider failure that outlasts its retry', async () => {
  using errors = vi.spyOn(monitoring, 'error')
  const response = await summarize({ content: OVERLOADED })
  expect(response.status).toBe(503)
  expect(overloadedAttempts).toHaveLength(2)
  expect(errors).toHaveBeenCalledWith(
    'summarize.failed',
    expect.objectContaining({ detail: 'AI_APICallError:529' }),
  )
})

// The 60 s deadline is injected: it expires while the provider call is open.
it('answers 503 when the deadline expires mid-call, logged as a failure', async () => {
  using errors = vi.spyOn(monitoring, 'error')
  const deadline = new AbortController()
  using timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  const upstreamArrived = new Promise<ServerResponse>((resolve) =>
    provider.once('request', (_request, response) => resolve(response)),
  )
  const pending = summarize({ content: 'Name, address, signature.' })
  const upstream = await upstreamArrived
  const upstreamClosed = new Promise<void>((resolve) => upstream.once('close', () => resolve()))
  expect(timeout).toHaveBeenCalledWith(60_000)
  deadline.abort(new DOMException('The deadline passed.', 'TimeoutError'))
  await upstreamClosed
  const response = await pending
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: 'service_unavailable', reason: 'upstream_error' })
  expect(errors).toHaveBeenCalledExactlyOnceWith('summarize.failed', {
    ip_hash: expect.any(String),
    detail: 'TimeoutError',
  })
})
