import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { PROVIDER_ENTRIES } from './providers'
import { runByokStream } from './transport'

// The browser-direct path builds the prompt itself; what reaches the provider is
// only observable at the provider, so a local OpenAI-compatible endpoint stands in
// for it and records each request.
const ProviderRequest = z.object({ messages: z.array(z.object({ role: z.string(), content: z.unknown() })) })
type ProviderRequest = z.infer<typeof ProviderRequest>

const receivedBodies: string[] = []
const server: Server = createServer((request, response) => {
  const chunks: Buffer[] = []
  request.on('data', (chunk: Buffer) => chunks.push(chunk))
  request.on('end', () => {
    receivedBodies.push(Buffer.concat(chunks).toString('utf8'))
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(
      `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'local', choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    )
  })
})

const baseUrl = (): string => {
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('Local endpoint is not listening on a port')
  }
  return `http://127.0.0.1:${address.port}/v1`
}

beforeAll(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)))
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

const sendChat = async (
  body: Record<string, unknown>,
): Promise<{ status: number; systemPrompt: string | null }> => {
  const before = receivedBodies.length
  const response = await runByokStream({
    config: { provider: 'custom', model: 'local', apiKey: '', baseUrl: baseUrl(), customInstructions: null },
    init: { body: JSON.stringify(body) },
  })
  await response.text()
  const sent = receivedBodies.slice(before).at(0)
  if (sent === undefined) {
    return { status: response.status, systemPrompt: null }
  }
  const providerRequest: ProviderRequest = ProviderRequest.parse(JSON.parse(sent))
  const systemContent = providerRequest.messages.find((message) => message.role === 'system')?.content
  return { status: response.status, systemPrompt: typeof systemContent === 'string' ? systemContent : null }
}

const userMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Create an invoice' }] }

describe('runByokStream prompt per form', () => {
  it('sends the creation prompt from the Create a PDF entry', async () => {
    const { systemPrompt } = await sendChat({ messages: [userMessage], form: 'create' })
    expect(systemPrompt).toContain('designs a new PDF')
  })

  it('sends the form prompt from any other form', async () => {
    const { systemPrompt } = await sendChat({ messages: [userMessage], form: 'w9' })
    expect(systemPrompt).toContain('fills a PDF form')
  })

  it('refuses a build history under a fill form, before anything reaches the provider', async () => {
    const buildResult = {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-buildPdf',
          toolCallId: 'call_1',
          state: 'output-available',
          input: { action: 'build', code: '= Invoice' },
          output: { preview: { success: true, data: { imageDataUrl: 'data:image/png;base64,iVBORw0KGgo' } } },
        },
      ],
    }
    const { status, systemPrompt } = await sendChat({ messages: [userMessage, buildResult], form: 'w9' })
    expect(status).toBe(400)
    expect(systemPrompt).toBeNull()
  })

  it('refuses a malformed message part with a 400, before anything reaches the provider', async () => {
    const { status, systemPrompt } = await sendChat({
      messages: [userMessage, { id: 'a1', role: 'assistant', parts: [{ type: 42 }] }],
      form: 'create',
    })
    expect(status).toBe(400)
    expect(systemPrompt).toBeNull()
  })

  it('refuses a request whose form is not a known form id', async () => {
    const { status, systemPrompt } = await sendChat({ messages: [userMessage], form: 'anything' })
    expect(status).toBe(400)
    expect(systemPrompt).toBeNull()
  })
})

// SDK 7's OpenAI adapter asks for a detailed reasoning summary whenever an effort is set.
it('asks OpenAI for low reasoning effort and no reasoning summary', async () => {
  using provider = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async () => new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }),
    )
  const [model] = PROVIDER_ENTRIES.flatMap((entry) =>
    entry.id === 'openai' && 'models' in entry ? entry.models : [],
  )
  if (model === undefined) throw new Error('No OpenAI model in the catalog')
  const response = await runByokStream({
    config: { provider: 'openai', model: model.id, apiKey: 'test', customInstructions: null },
    init: { body: JSON.stringify({ messages: [userMessage], form: 'create' }) },
  })
  await response.text()
  const [, init] = provider.mock.calls[0] ?? []
  const sent = z.object({ reasoning: z.unknown() }).parse(JSON.parse(String(init?.body)))
  expect(sent.reasoning).toEqual({ effort: 'low' })
})
