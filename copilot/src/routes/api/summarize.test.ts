import { createServer, type Server, type ServerResponse } from 'node:http'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { summarizePostHandler } from './summarize'

// A local Anthropic-compatible endpoint (ANTHROPIC_BASE_URL) that accepts the request and never answers,
// as a slow provider does. The upstream connection closing is the only proof the provider call stopped.
const upstreams: ServerResponse[] = []

const stalledProvider: Server = createServer((request, response) => {
  request.resume()
  upstreams.push(response)
})

beforeAll(async () => {
  await new Promise<void>((resolve) => stalledProvider.listen(0, '127.0.0.1', resolve))
  const address = stalledProvider.address()
  if (address === null || typeof address === 'string') {
    throw new Error('Stalled provider is not listening on a port')
  }
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${address.port}/v1`
  process.env.DEMO_CHAT_API_KEY = 'sk-demo-chat'
  process.env.DEMO_CHAT_MODEL = 'anthropic_haiku_4_5'
  process.env.DEMO_RATE_LIMIT_TURNS = '1000'
  process.env.DEMO_STT_OPENAI_API_KEY = 'sk-transcribe-test'
})
afterAll(async () => {
  stalledProvider.closeAllConnections()
  await new Promise<void>((resolve) => stalledProvider.close(() => resolve()))
})

it('closes the provider connection when the visitor disconnects', async () => {
  const visitor = new AbortController()
  const pending = summarizePostHandler({
    request: new Request('http://localhost/api/summarize', {
      method: 'POST',
      headers: {
        host: 'localhost',
        origin: 'http://localhost',
        'x-real-ip': '10.2.0.1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ pages: [{ page: 1, content: 'Name, address, signature.' }] }),
      signal: visitor.signal,
    }),
  }).catch(() => null)
  await vi.waitFor(() => expect(upstreams).toHaveLength(1))
  const [upstream] = upstreams
  if (upstream === undefined) {
    throw new Error('The provider received no request')
  }
  const upstreamClosed = new Promise<'closed'>((resolve) => upstream.once('close', () => resolve('closed')))
  visitor.abort()
  const outcome = await Promise.race([
    upstreamClosed,
    new Promise<'still_open'>((resolve) => setTimeout(() => resolve('still_open'), 2_000)),
  ])
  expect(outcome).toBe('closed')
  await pending
})
