import { createServer, type Server, type ServerResponse } from 'node:http'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { PROVIDER_ENTRIES } from '../../lib/byok'
import { runByokStream } from '../../lib/byok/transport'
import { monitoring } from '../../lib/monitoring'
import { FINALISATION_ACTION } from '../../lib/tools/definitions'
import { wrapToolData } from '../../lib/tools/tool_output'
import { chatPostHandler } from './chat'

// The hosted route end to end, every gate real, against a local
// Anthropic-compatible endpoint (ANTHROPIC_BASE_URL) that records what the model
// would receive.
const ProviderRequest = z.object({
  system: z.array(z.object({ text: z.string(), cache_control: z.unknown().optional() })),
  tools: z.array(z.object({ name: z.string() })),
})

const providerRequests: Array<z.infer<typeof ProviderRequest>> = []

const DEEPSEEK_MODEL_IDS = PROVIDER_ENTRIES.flatMap((entry) =>
  entry.id === 'deepseek' && 'models' in entry ? entry.models.map((model) => model.id) : [],
)

const sse = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`

const openingEvents = (text: string): string =>
  [
    sse('message_start', {
      type: 'message_start',
      message: {
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: 'local',
        content: [],
        stop_reason: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    }),
    sse('content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    }),
    sse('content_block_delta', {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text },
    }),
  ].join('')

const server: Server = createServer((request, response) => {
  const chunks: Buffer[] = []
  request.on('data', (chunk: Buffer) => chunks.push(chunk))
  request.on('end', () => {
    providerRequests.push(ProviderRequest.parse(JSON.parse(Buffer.concat(chunks).toString('utf8'))))
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(
      [
        openingEvents('Hello'),
        sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
        sse('message_delta', {
          type: 'message_delta',
          delta: { stop_reason: 'end_turn' },
          usage: { output_tokens: 1 },
        }),
        sse('message_stop', { type: 'message_stop' }),
      ].join(''),
    )
  })
})

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('Local provider is not listening on a port')
  }
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${address.port}/v1`
  process.env.DEMO_CHAT_API_KEY = 'sk-demo-chat'
  process.env.DEMO_CHAT_MODEL = 'anthropic_haiku_4_5'
  process.env.DEMO_STT_OPENAI_API_KEY = 'sk-transcribe-test'
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))
beforeEach(() => {
  providerRequests.length = 0
  process.env.DEMO_RATE_LIMIT_TURNS = '1000'
})

const userMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Create an invoice' }] }
const assistantMessage = { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: 'Sure.' }] }

const post = async ({ ip, body }: { ip: string; body: unknown }): Promise<Response> => {
  const headers = new Headers({
    host: 'localhost',
    origin: 'http://localhost',
    'x-real-ip': ip,
    'content-type': 'application/json',
  })
  const response = await chatPostHandler({
    request: new Request('http://localhost/api/chat', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
  })
  await response.clone().text()
  return response
}

describe('/api/chat prompt and tools per form', () => {
  // Only the provider sees the serialized effort. DeepSeek's SDK has no
  // base URL environment override, so capture its HTTP requests here.
  it.each(['create', 'w9'])('sends the DeepSeek settings for %s on both chat paths', async (form) => {
    using provider = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }),
      )
    const body = { messages: [userMessage], form }
    vi.stubEnv('DEMO_CHAT_MODEL', 'deepseek_v4_flash')
    try {
      await post({ ip: '10.1.0.4', body })
    } finally {
      vi.unstubAllEnvs()
    }
    const byokModel = 'deepseek-v4-pro'
    const response = await runByokStream({
      config: { provider: 'deepseek', model: byokModel, apiKey: 'test', customInstructions: null },
      init: { body: JSON.stringify(body) },
    })
    await response.text()
    const requests = provider.mock.calls.map(([url, init]) => {
      expect(String(url)).toBe('https://api.deepseek.com/chat/completions')
      return JSON.parse(String(init?.body))
    })
    if (form === 'create') {
      const flash = { model: 'deepseek-flash', reasoning_effort: 'high' }
      expect(requests).toMatchObject([
        { ...flash, max_tokens: 20_000 },
        { model: byokModel, reasoning_effort: 'high' },
      ])
      expect(requests[1]).not.toHaveProperty('max_tokens')
    } else {
      expect(requests).toMatchObject([
        { model: 'deepseek-flash', thinking: { type: 'disabled' } },
        { model: byokModel },
      ])
      for (const request of requests) {
        expect(request.max_tokens).toBe(4096)
        expect(request).not.toHaveProperty('reasoning_effort')
      }
    }
  })

  it('answers without thinking when thinking used the whole reply, on both chat paths', async () => {
    const chunk = (delta: object, finishReason: string | null) =>
      `data: ${JSON.stringify({ id: 'r', choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`
    using provider = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      const thinks = JSON.parse(String(init?.body)).thinking?.type !== 'disabled'
      const bytes = thinks
        ? chunk({ reasoning_content: 'Planning' }, null) + chunk({ content: ' ' }, null) + chunk({}, 'length')
        : chunk({ content: 'Which logo?' }, null) + chunk({}, 'stop')
      return new Response(`${bytes}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
    })
    const body = { messages: [userMessage], form: 'create' }
    vi.stubEnv('DEMO_CHAT_MODEL', 'deepseek_v4_flash')
    const hosted = await (async () => {
      try {
        return await (await post({ ip: '10.1.0.7', body })).text()
      } finally {
        vi.unstubAllEnvs()
      }
    })()
    const byok = await runByokStream({
      config: { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'test', customInstructions: null },
      init: { body: JSON.stringify(body) },
    })
    for (const reply of [hosted, await byok.text()]) {
      expect(reply).toContain('Which logo?')
      expect(reply).toContain('"finishReason":"stop"')
      expect(reply).not.toContain('"finishReason":"length"')
    }
    expect(provider).toHaveBeenCalledTimes(4)
  })

  it('logs a request the provider refuses, once and without the conversation', async () => {
    const message = 'The reasoning_content in the thinking mode must be passed back to the API.'
    using provider = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ error: { message } }, { status: 400 }))
    using logs = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('DEMO_CHAT_MODEL', 'deepseek_v4_flash')
    try {
      const response = await post({ ip: '10.1.0.8', body: { messages: [userMessage], form: 'create' } })
      expect(await response.text()).toContain(message)
    } finally {
      vi.unstubAllEnvs()
    }
    expect(provider).toHaveBeenCalledTimes(1)
    expect(logs.mock.calls).toEqual([
      [
        '[copilot] chat.provider_failed',
        {
          ip_hash: expect.any(String),
          provider: 'deepseek',
          status: 400,
          detail: `AI_APICallError: ${message}`,
        },
      ],
    ])
  })

  it('logs an unreadable reply or an unusable key without quoting it', async () => {
    using logs = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failWith = async (reply: () => Promise<Response>): Promise<void> => {
      using _provider = vi.spyOn(globalThis, 'fetch').mockImplementation(reply)
      vi.stubEnv('DEMO_CHAT_MODEL', 'deepseek_v4_flash')
      try {
        await post({ ip: '10.1.0.9', body: { messages: [userMessage], form: 'create' } })
      } finally {
        vi.unstubAllEnvs()
      }
    }
    await failWith(
      async () =>
        new Response('data: {"choices":[{"delta":{"content":"PRIVATE\n\ndata: [DONE]\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        }),
    )
    await failWith(async () => {
      throw new TypeError('Headers.append: "Bearer PRIVATE" is an invalid header value.')
    })
    expect(logs.mock.calls.map(([event]) => event)).toEqual([
      '[copilot] chat.provider_failed',
      '[copilot] chat.provider_failed',
    ])
    expect(JSON.stringify(logs.mock.calls)).not.toContain('PRIVATE')
  })

  // Flash reads the build preview; Pro has no vision and gets the result without it.
  it('sends the build preview to DeepSeek Flash as an image on both chat paths, and never to Pro', async () => {
    using provider = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }),
      )
    const imageDataUrl = 'data:image/png;base64,iVBORw0KGgo'
    const build = {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-buildPdf',
          toolCallId: 'call_1',
          state: 'output-available',
          input: { action: 'build', code: '= Invoice' },
          output: wrapToolData({
            jobId: 'job_1',
            status: 'succeeded',
            pageCount: 1,
            warnings: [],
            preview: {
              success: true,
              data: { page: 1, imageDataUrl, imageWidth: 860, imageHeight: 1216, badges: {} },
            },
          }),
        },
      ],
    }
    const body = { messages: [userMessage, build], form: 'create' }
    vi.stubEnv('DEMO_CHAT_MODEL', 'deepseek_v4_flash')
    try {
      await post({ ip: '10.1.0.5', body })
    } finally {
      vi.unstubAllEnvs()
    }
    for (const model of DEEPSEEK_MODEL_IDS) {
      const response = await runByokStream({
        config: { provider: 'deepseek', model, apiKey: 'test', customInstructions: null },
        init: { body: JSON.stringify(body) },
      })
      await response.text()
    }
    const toolContents = provider.mock.calls.map(([, init]) => {
      const sent = z
        .object({ messages: z.array(z.object({ role: z.string(), content: z.unknown() })) })
        .parse(JSON.parse(String(init?.body)))
      return sent.messages.find((message) => message.role === 'tool')?.content
    })
    const image = { type: 'image_url', image_url: { url: imageDataUrl } }
    expect(toolContents).toMatchObject([
      expect.arrayContaining([image]),
      expect.arrayContaining([image]),
      expect.any(String),
    ])
    expect(toolContents[2]).toContain('"image":"omitted"')
    expect(toolContents[2]).not.toContain('iVBORw0KGgo')
  })

  it('runs the creation prompt and tools for the Create entry', async () => {
    const response = await post({ ip: '10.1.0.1', body: { messages: [userMessage], form: 'create' } })
    expect(response.status).toBe(200)
    const [sent] = providerRequests
    const prompt = sent?.system.map((block) => block.text).join('\n')
    expect(prompt).toContain('designs a new PDF')
    expect(sent?.system.map((block) => block.cache_control)).toEqual([{ type: 'ephemeral' }, undefined])
    for (const topic of ['build_pdf.graphics', 'build_pdf.shaders', 'build_pdf.forms']) {
      expect(prompt).toContain(topic)
    }
    expect(sent?.tools.map((tool) => tool.name)).toEqual([
      'buildPdf',
      'getDocumentation',
      'goTo',
      FINALISATION_ACTION.toolName,
    ])
  })

  it('runs the form-filling prompt and tools for a form', async () => {
    const response = await post({ ip: '10.1.0.2', body: { messages: [userMessage], form: 'w9' } })
    expect(response.status).toBe(200)
    const [sent] = providerRequests
    expect(sent?.system.map((block) => block.text).join('\n')).toContain('fills a PDF form')
    expect(sent?.tools.map((tool) => tool.name)).not.toContain('buildPdf')
    expect(sent?.tools).toHaveLength(13)
  })
})

describe('/api/chat demo admission', () => {
  it('lets a continuation ride its admitted turn, and refuses both once the lifetime is spent', async () => {
    process.env.DEMO_RATE_LIMIT_TURNS = '1'
    const ip = '10.1.0.3'
    expect((await post({ ip, body: { messages: [userMessage], form: 'w9' } })).status).toBe(200)
    expect((await post({ ip, body: { messages: [userMessage, assistantMessage], form: 'w9' } })).status).toBe(
      200,
    )
    expect(
      (await post({ ip, body: { messages: [userMessage, assistantMessage, userMessage], form: 'w9' } }))
        .status,
    ).toBe(429)
    expect((await post({ ip, body: { messages: [userMessage, assistantMessage], form: 'w9' } })).status).toBe(
      429,
    )
    expect(providerRequests).toHaveLength(2)
  })
})

describe('/api/chat visitor disconnect', () => {
  // The provider sends one delta then stalls, as a long Create turn does mid-generation.
  // The upstream connection closing proves the provider request was cancelled.
  it('closes the provider connection when the visitor disconnects mid-stream', async () => {
    const stalledProvider = createServer((request, response) => {
      request.resume()
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.write(openingEvents('Drafting'))
      })
    })
    await new Promise<void>((resolve, reject) => {
      stalledProvider.once('error', reject)
      stalledProvider.listen(0, '127.0.0.1', resolve)
    })
    const address = stalledProvider.address()
    if (address === null || typeof address === 'string') {
      throw new Error('Stalled provider is not listening on a port')
    }
    vi.stubEnv('ANTHROPIC_BASE_URL', `http://127.0.0.1:${address.port}/v1`)
    const upstreamArrived = new Promise<ServerResponse>((resolve) =>
      stalledProvider.once('request', (_request, response) => resolve(response)),
    )
    const visitor = new AbortController()
    using logs = vi.spyOn(monitoring, 'info')
    try {
      const response = await chatPostHandler({
        request: new Request('http://localhost/api/chat', {
          method: 'POST',
          headers: {
            host: 'localhost',
            origin: 'http://localhost',
            'x-real-ip': '10.1.0.5',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ messages: [userMessage], form: 'create' }),
          signal: visitor.signal,
        }),
      })
      const reader = response.body?.getReader()
      if (reader === undefined) {
        throw new Error('The chat response has no body')
      }
      const readUntilDelta = async (received: string): Promise<void> => {
        if (received.includes('Drafting')) {
          return
        }
        const chunk = await reader.read()
        if (chunk.done) {
          throw new Error('The chat stream ended before the provider delta')
        }
        return readUntilDelta(received + new TextDecoder().decode(chunk.value))
      }
      await readUntilDelta('')
      const upstream = await upstreamArrived
      const upstreamClosed = new Promise<void>((resolve) => upstream.once('close', () => resolve()))
      visitor.abort()
      await reader.cancel()
      await upstreamClosed
      await vi.waitFor(() =>
        expect(logs).toHaveBeenCalledWith(
          'chat.aborted',
          expect.objectContaining({ ip_hash: expect.any(String) }),
        ),
      )
    } finally {
      vi.unstubAllEnvs()
      stalledProvider.closeAllConnections()
      await new Promise<void>((resolve) => stalledProvider.close(() => resolve()))
    }
  })
})
