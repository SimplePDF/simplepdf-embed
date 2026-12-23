import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { ByokConfig, ByokProviderId } from '../byok/providers'
import { runByokStream } from '../byok/transport'

// The real adapters on each provider's own wire format. Only the bytes are scripted: a cut
// call, a missing argument or a dropped connection cannot be asked of a live provider.
type Reply = {
  deltas: string[]
  // `closed` ends the stream without a finish reason.
  end: 'finished' | 'output_limit' | 'dropped' | 'closed'
  toolName?: string
  // A tool the same reply calls first, with `{}`.
  earlierToolName?: string
}

const NAME = 'deleteFields'
const ONE_FIELD = '{"fieldIds":["a"]}'

const chatCompletion = ({ deltas, end, toolName, earlierToolName }: Reply): unknown[] => {
  const chunk = (delta: unknown, finishReason: string | null): unknown => ({
    id: 'x',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'm',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })
  const [first, ...others] = deltas
  const index = earlierToolName === undefined ? 0 : 1
  const call = { index, id: 'call00001', type: 'function' }
  const finishReason = { finished: 'tool_calls', output_limit: 'length', dropped: null, closed: null }[end]
  const earlierCall = { index: 0, id: 'call00000', type: 'function' }
  return [
    ...(earlierToolName === undefined
      ? []
      : [
          chunk(
            {
              role: 'assistant',
              tool_calls: [{ ...earlierCall, function: { name: earlierToolName, arguments: '{}' } }],
            },
            null,
          ),
        ]),
    chunk(
      {
        role: 'assistant',
        tool_calls: [{ ...call, function: { name: toolName ?? NAME, arguments: first ?? '' } }],
      },
      null,
    ),
    ...others.map((delta) => chunk({ tool_calls: [{ index, function: { arguments: delta } }] }, null)),
    ...(finishReason === null ? [] : [chunk({ content: '' }, finishReason)]),
  ]
}

const openAiResponse = ({ deltas, end, toolName }: Reply): unknown[] => {
  const item = { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: toolName ?? NAME, arguments: '' }
  const usage = { input_tokens: 1, output_tokens: 1 }
  return [
    { type: 'response.created', response: { id: 'r', created_at: 0, model: 'm' } },
    { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress' } },
    ...deltas.map((delta) => ({
      type: 'response.function_call_arguments.delta',
      item_id: 'fc_1',
      output_index: 0,
      delta,
    })),
    {
      type: 'response.output_item.done',
      output_index: 0,
      item: {
        ...item,
        arguments: deltas.join(''),
        status: end === 'output_limit' ? 'incomplete' : 'completed',
      },
    },
    end === 'output_limit'
      ? {
          type: 'response.incomplete',
          response: { incomplete_details: { reason: 'max_output_tokens' }, usage },
        }
      : { type: 'response.completed', response: { usage } },
  ]
}

const anthropicMessage = ({ deltas, end, toolName, earlierToolName }: Reply): unknown[] => [
  {
    type: 'message_start',
    message: {
      id: 'm',
      type: 'message',
      role: 'assistant',
      content: [],
      model: 'm',
      usage: { input_tokens: 1 },
    },
  },
  ...(earlierToolName === undefined
    ? []
    : [
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'toolu_0', name: earlierToolName, input: {} },
        },
        { type: 'content_block_stop', index: 0 },
      ]),
  {
    type: 'content_block_start',
    index: 1,
    content_block: { type: 'tool_use', id: 'toolu_1', name: toolName ?? NAME, input: {} },
  },
  ...deltas.map((delta) => ({
    type: 'content_block_delta',
    index: 1,
    delta: { type: 'input_json_delta', partial_json: delta },
  })),
  { type: 'content_block_stop', index: 1 },
  {
    type: 'message_delta',
    delta: { stop_reason: end === 'output_limit' ? 'max_tokens' : 'tool_use' },
    usage: { output_tokens: 1 },
  },
  { type: 'message_stop' },
]

const googleContent = ({ deltas, end, toolName, earlierToolName }: Reply): unknown[] => [
  {
    candidates: [
      {
        content: {
          role: 'model',
          parts: [
            ...(earlierToolName === undefined ? [] : [{ functionCall: { name: earlierToolName, args: {} } }]),
            {
              functionCall: {
                name: toolName ?? NAME,
                ...(deltas.length === 0 ? {} : { args: JSON.parse(deltas.join('')) }),
              },
            },
          ],
        },
        finishReason: end === 'output_limit' ? 'MAX_TOKENS' : 'STOP',
      },
    ],
  },
]

const WIRE: Record<ByokProviderId, (reply: Reply) => unknown[]> = {
  anthropic: anthropicMessage,
  custom: chatCompletion,
  deepseek: chatCompletion,
  google: googleContent,
  mistral: chatCompletion,
  openai: openAiResponse,
}

const configFor = (provider: ByokProviderId): ByokConfig => {
  const shared = { model: 'm', apiKey: 'test', customInstructions: null }
  return provider === 'custom'
    ? { ...shared, provider, baseUrl: 'http://127.0.0.1/v1' }
    : { ...shared, provider }
}

const ToolChunk = z.object({ type: z.string(), input: z.unknown().optional() })

// As the browser does, keeps what arrived before a connection error.
const readUntilDrop = async (
  reader: ReadableStreamDefaultReader<string>,
  received: string,
): Promise<string> => {
  const next = await reader.read().catch(() => null)
  return next === null || next.done ? received : readUntilDrop(reader, received + next.value)
}

const callsOf = async ({
  provider,
  reply,
}: {
  provider: ByokProviderId
  reply: Reply
}): Promise<{ run: unknown[]; rejected: number }> => {
  const events = WIRE[provider](reply).map((event) => `data: ${JSON.stringify(event)}\n\n`)
  const encoder = new TextEncoder()
  using _provider = vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: async (controller) => {
            const event = events.shift()
            if (event !== undefined) {
              controller.enqueue(encoder.encode(event))
              return
            }
            if (reply.end === 'dropped') {
              // An error discards what the reader has not read yet.
              await new Promise((resolve) => setTimeout(resolve, 50))
              controller.error(new TypeError('network error'))
              return
            }
            controller.close()
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  )
  const response = await runByokStream({
    config: configFor(provider),
    init: {
      body: JSON.stringify({
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Clear the form' }] }],
        form: 'w9',
      }),
    },
  })
  if (response.body === null) throw new Error('Missing reply')
  const received = await readUntilDrop(response.body.pipeThrough(new TextDecoderStream()).getReader(), '')
  const chunks = received
    .split('\n\n')
    .filter((line) => line.startsWith('data: {'))
    .map((line) => ToolChunk.parse(JSON.parse(line.slice('data: '.length))))
  return {
    run: chunks.filter(({ type }) => type === 'tool-input-available').map(({ input }) => input),
    rejected: chunks.filter(({ type }) => type === 'tool-input-error').length,
  }
}

const PROVIDERS = [
  'anthropic',
  'custom',
  'deepseek',
  'google',
  'mistral',
  'openai',
] as const satisfies ByokProviderId[]

describe('a call that deletes every field when its arguments are missing', () => {
  it.each(PROVIDERS)('runs with the arguments the model sent (%s)', async (provider) => {
    const named = await callsOf({ provider, reply: { deltas: [ONE_FIELD], end: 'finished' } })
    expect(named).toEqual({ run: [{ fieldIds: ['a'] }], rejected: 0 })
    const every = await callsOf({ provider, reply: { deltas: ['{}'], end: 'finished' } })
    expect(every).toEqual({ run: [{}], rejected: 0 })
  })

  it.each([
    'custom',
    'deepseek',
    'google',
    'mistral',
    'openai',
  ] satisfies ByokProviderId[])('never runs without arguments (%s)', async (provider) => {
    for (const end of ['finished', 'output_limit'] as const) {
      expect(await callsOf({ provider, reply: { deltas: [], end } })).toEqual({ run: [], rejected: 0 })
    }
  })

  it.each(PROVIDERS)('never runs when the reply is cut after an empty object (%s)', async (provider) => {
    const calls = await callsOf({ provider, reply: { deltas: ['{}'], end: 'output_limit' } })
    expect(calls).toEqual({ run: [], rejected: 0 })
  })

  it('never runs when a local server stops after an empty object without a finish reason', async () => {
    const calls = await callsOf({ provider: 'custom', reply: { deltas: ['{}'], end: 'closed' } })
    expect(calls).toEqual({ run: [], rejected: 0 })
  })

  it('never runs on Anthropic when the reply is cut before the arguments', async () => {
    for (const blank of ['', ' ']) {
      const calls = await callsOf({ provider: 'anthropic', reply: { deltas: [blank], end: 'output_limit' } })
      expect(calls).toEqual({ run: [], rejected: 0 })
    }
  })

  // Claude has no other way to send a call without arguments.
  it('runs without arguments on Anthropic', async () => {
    const calls = await callsOf({ provider: 'anthropic', reply: { deltas: [''], end: 'finished' } })
    expect(calls).toEqual({ run: [{}], rejected: 0 })
  })
})

it.each([
  'deepseek',
  'google',
  'mistral',
  'openai',
] satisfies ByokProviderId[])('still runs a harmless call without arguments (%s)', async (provider) => {
  const calls = await callsOf({ provider, reply: { deltas: [], end: 'finished', toolName: 'getFields' } })
  expect(calls).toEqual({ run: [{}], rejected: 0 })
})

it.each([
  'anthropic',
  'deepseek',
  'mistral',
  'openai',
] satisfies ByokProviderId[])('returns malformed arguments to the model to correct (%s)', async (provider) => {
  const calls = await callsOf({ provider, reply: { deltas: ['{"fieldIds":[a]}'], end: 'finished' } })
  expect(calls).toEqual({ run: [], rejected: 1 })
})

it.each([
  'custom',
  'deepseek',
  'mistral',
] satisfies ByokProviderId[])('keeps a complete call when the connection then drops (%s)', async (provider) => {
  const calls = await callsOf({ provider, reply: { deltas: [ONE_FIELD], end: 'dropped' } })
  expect(calls).toEqual({ run: [{ fieldIds: ['a'] }], rejected: 0 })
})

it.each([
  'custom',
  'deepseek',
  'mistral',
] satisfies ByokProviderId[])('runs the calls in the order the model made them (%s)', async (provider) => {
  const calls = await callsOf({
    provider,
    reply: { deltas: [ONE_FIELD], end: 'finished', earlierToolName: 'detectFields' },
  })
  expect(calls).toEqual({ run: [{}, { fieldIds: ['a'] }], rejected: 0 })
})

it.each([
  'anthropic',
  'custom',
  'google',
  'mistral',
] satisfies ByokProviderId[])('runs only the call that names fields when an empty one comes first (%s)', async (provider) => {
  const calls = await callsOf({
    provider,
    reply: { deltas: [ONE_FIELD], end: 'finished', earlierToolName: NAME },
  })
  expect(calls).toEqual({ run: [{ fieldIds: ['a'] }], rejected: 0 })
})

it.each([
  'custom',
  'mistral',
] satisfies ByokProviderId[])('keeps an earlier call without arguments when the connection drops during the next one (%s)', async (provider) => {
  const calls = await callsOf({
    provider,
    reply: { deltas: ['{"fieldIds":["a'], end: 'dropped', earlierToolName: 'getFields' },
  })
  expect(calls).toEqual({ run: [{}], rejected: 0 })
})

it('never runs a Google call cut before its arguments', async () => {
  const calls = await callsOf({
    provider: 'google',
    reply: { deltas: [], end: 'output_limit', toolName: 'detectFields' },
  })
  expect(calls).toEqual({ run: [], rejected: 0 })
})

it('waits for the arguments of a server that sends an empty object first', async () => {
  const calls = await callsOf({ provider: 'custom', reply: { deltas: ['{}', ONE_FIELD], end: 'finished' } })
  expect(calls).toEqual({ run: [], rejected: 0 })
})

it('runs only the call that names fields inside an OpenAI parallel call', async () => {
  const call = (parameters: string): string =>
    `{"recipient_name":"functions.${NAME}","parameters":${parameters}}`
  const calls = await callsOf({
    provider: 'openai',
    reply: {
      deltas: [`{"tool_uses":[${call('{}')},${call(ONE_FIELD)}]}`],
      end: 'finished',
      toolName: 'parallel',
    },
  })
  expect(calls).toEqual({ run: [{ fieldIds: ['a'] }], rejected: 0 })
})

it.each([
  { deltas: ['{}'] },
  {
    deltas: ['{"tool_uses":[{"recipient_name":"functions.deleteFields","parameters":{}}]}'],
    toolName: 'parallel',
  },
])('never runs a call OpenAI marks incomplete', async (reply) => {
  const calls = await callsOf({ provider: 'openai', reply: { ...reply, end: 'output_limit' } })
  expect(calls).toEqual({ run: [], rejected: 0 })
})
