import { createServer, type Server, type ServerResponse } from 'node:http'
import type { Chat } from '@ai-sdk/react'
import { DefaultChatTransport, isToolUIPart, type UIMessage } from 'ai'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ChatLLMMessage } from '../components/chat/chat_llm_message'
import type { DemoGate } from '../routes/index'
import type { ChatMode } from '../server/tools'
import { CHAT_REQUEST_MAX_BYTES } from './api_envelope'
import { type ByokConfig, credentialKey } from './byok'
import { createChatTransport } from './chat_transport'
import {
  type ChatDestination,
  type ChatTurn,
  type CredentialChange,
  createSessionChat,
  createTurnController,
  credentialChangeEndsTurn,
  type ExecuteToolCall,
  REPLY_CUT_OFF,
  REPLY_TIMEOUT,
  resolveChatDestination,
  sendFieldHint,
  type TurnController,
} from './chat_turn'
import { type FormId, getChatMode } from './demo/forms'
import { i18n, i18nReady } from './i18n'
import { hasOutstandingToolCalls, settleAbandonedToolCalls } from './tools/tool_call_state'
import { BUILD_BUDGET, BUILD_BUDGET_SPENT, type BuildLint, wrapToolData } from './tools/tool_output'

// The production chat wiring (createSessionChat, createChatTransport) on the real
// AI SDK against a local OpenAI-compatible provider: which requests leave the
// browser across Stop, abandonment and credential changes is only observable at
// the provider.
type ProviderReply =
  | 'build_call'
  | 'superseded_source_call'
  | 'invalid_build_call'
  | 'other_mode_tool_call'
  | 'empty_at_output_limit'
  | 'truncated_build_call'
  | 'rejected_call_at_output_limit'
  | 'valid_and_invalid_calls'
  | 'slow_text'
  | 'streaming_arguments'
  | 'build_call_then_eof'
  | 'truncated_build_call_then_eof'
  | 'truncated_build_call_with_tool_calls_finish'
  | 'argumentless_call_then_eof'
  | 'argumentless_call_at_output_limit'
  | 'argumentless_call'
  | 'argumentless_call_with_stop'
  | 'argumentless_call_at_content_filter'
  | 'empty_object_call'
  | 'truncated_build_call_at_content_filter'
  | 'json_string_call'
  | 'build_and_argumentless_calls'
  | 'build_call_then_dropped_text'

const providerRequests: string[] = []
const replies: ProviderReply[] = []
const arrivals: Array<() => void> = []

const chunk = (delta: unknown, finishReason: string | null = null): string =>
  `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'local', choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`

// Every turn here runs under TEST_FORM. A single-form fork sets it to its own
// form id: the provider's tool calls follow that form's mode.
const TEST_FORM: FormId = 'create'

const CALL_FIXTURES = {
  create: {
    toolName: 'buildPdf',
    valid: '{"action":"build","code":"= Hi"}',
    invalid: '{"action":"explode"}',
    truncated: '{"action":"build","code":"= Inv',
    otherModeToolName: 'getFields',
    otherModeArguments: '{}',
    argumentlessToolName: 'getDocumentation',
  },
  fill: {
    toolName: 'setFieldValue',
    valid: '{"fieldId":"name","value":"Ada"}',
    invalid: '{"fieldId":42}',
    truncated: '{"fieldId":"name","value":"Ad',
    otherModeToolName: 'buildPdf',
    otherModeArguments: '{"action":"build","code":"= Hi"}',
    argumentlessToolName: 'deleteFields',
  },
} as const satisfies Record<
  ChatMode,
  Record<
    | 'toolName'
    | 'valid'
    | 'invalid'
    | 'truncated'
    | 'otherModeToolName'
    | 'otherModeArguments'
    | 'argumentlessToolName',
    string
  >
>

const CALLS = CALL_FIXTURES[getChatMode(TEST_FORM)]
const TEST_CHAT_KEY = `${TEST_FORM}:en|en`
const PREVIOUS_CHAT_KEY = `${TEST_FORM}:url|en`

const toolCall = (index: number, id: string, argumentsText: string, name?: string) => ({
  index,
  id,
  type: 'function',
  function: { name: name ?? CALLS.toolName, arguments: argumentsText },
})

const reply = (kind: ProviderReply, response: ServerResponse): void => {
  switch (kind) {
    case 'build_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'superseded_source_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_copied', '{"action":"build","code":"[replaced by a later build]"}')] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'invalid_build_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bad', CALLS.invalid)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'empty_at_output_limit':
      response.end(`${chunk({ role: 'assistant' })}${chunk({}, 'length')}data: [DONE]\n\n`)
      return
    case 'truncated_build_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_cut', CALLS.truncated)] })}${chunk({}, 'length')}data: [DONE]\n\n`,
      )
      return
    case 'rejected_call_at_output_limit':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bad', CALLS.invalid)] })}${chunk({}, 'length')}data: [DONE]\n\n`,
      )
      return
    case 'other_mode_tool_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_other_mode', CALLS.otherModeArguments, CALLS.otherModeToolName)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'valid_and_invalid_calls':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid), toolCall(1, 'call_bad', CALLS.invalid)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'slow_text':
      response.write(chunk({ role: 'assistant', content: 'Your ' }))
      setTimeout(() => response.end(`${chunk({ content: 'PDF is ready.' }, 'stop')}data: [DONE]\n\n`), 300)
      return
    case 'build_call_then_eof':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid)] })}data: [DONE]\n\n`,
      )
      return
    case 'truncated_build_call_then_eof':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_cut', CALLS.truncated)] })}data: [DONE]\n\n`,
      )
      return
    case 'truncated_build_call_with_tool_calls_finish':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_cut', CALLS.truncated)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'argumentless_call_then_eof':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bare', '', CALLS.argumentlessToolName)] })}data: [DONE]\n\n`,
      )
      return
    case 'argumentless_call_at_output_limit':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bare', '', CALLS.argumentlessToolName)] })}${chunk({}, 'length')}data: [DONE]\n\n`,
      )
      return
    case 'argumentless_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bare', '', CALLS.argumentlessToolName)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'argumentless_call_with_stop':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bare', '', CALLS.argumentlessToolName)] })}${chunk({}, 'stop')}data: [DONE]\n\n`,
      )
      return
    case 'argumentless_call_at_content_filter':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bare', '', CALLS.argumentlessToolName)] })}${chunk({}, 'content_filter')}data: [DONE]\n\n`,
      )
      return
    case 'empty_object_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bare', '{}', CALLS.argumentlessToolName)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'truncated_build_call_at_content_filter':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_cut', CALLS.truncated)] })}${chunk({}, 'content_filter')}data: [DONE]\n\n`,
      )
      return
    case 'json_string_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_string', '"hello"')] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'build_and_argumentless_calls':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid), toolCall(1, 'call_bare', '{}', CALLS.argumentlessToolName)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'build_call_then_dropped_text':
      response.write(chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid)] }))
      response.write(chunk({ content: 'Your PDF' }))
      setTimeout(() => response.destroy(), 100)
      return
    case 'streaming_arguments':
      response.write(chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.truncated)] }))
      setTimeout(() => response.end(), 1000)
      return
    default:
      kind satisfies never
      response.end()
  }
}

const server: Server = createServer((request, response) => {
  const chunks: Buffer[] = []
  request.on('data', (data: Buffer) => chunks.push(data))
  request.on('end', () => {
    providerRequests.push(Buffer.concat(chunks).toString('utf8'))
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    reply(replies.shift() ?? 'slow_text', response)
    arrivals.shift()?.()
  })
})

const providerConfig = (): ByokConfig => {
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('Local provider is not listening on a port')
  }
  return {
    provider: 'custom',
    model: 'local',
    apiKey: '',
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    customInstructions: null,
  }
}

beforeAll(() => new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)))
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))
beforeEach(() => {
  providerRequests.length = 0
  replies.length = 0
  arrivals.length = 0
})

const settle = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const nextArrival = (): Promise<void> => new Promise((resolve) => arrivals.push(resolve))

type Harness = {
  turns: TurnController
  hostedRequests: string[]
  pendingReports: Array<() => Promise<void>>
  executed: string[]
  createChat: (options: { chatKey: string; messages?: UIMessage[]; holdBuilds?: boolean }) => Chat<UIMessage>
  startTurn: (chatKey: string) => ChatTurn
}

const createHarness = (): Harness => {
  const turns = createTurnController()
  const hostedRequests: string[] = []
  const pendingReports: Array<() => Promise<void>> = []
  const executed: string[] = []
  const transport = createChatTransport({
    turns,
    getLanguageLabel: () => 'English',
    getForm: () => TEST_FORM,
    getDemoGate: () => ({ kind: 'byok' }),
    fetchHosted: (input) => {
      hostedRequests.push(String(input))
      return Promise.resolve(new Response('{}', { status: 500 }))
    },
  })
  const createChat: Harness['createChat'] = ({ chatKey, messages, holdBuilds }) => {
    const executeToolCall: ExecuteToolCall = ({ toolName, report }) => {
      executed.push(toolName)
      const succeed = (): Promise<void> => report({ kind: 'output', output: { status: 'succeeded' } })
      if (holdBuilds === true) {
        pendingReports.push(succeed)
        return
      }
      void succeed()
    }
    return createSessionChat({
      chatKey,
      messages: messages ?? [],
      transport,
      turns,
      executeToolCall,
      onError: () => {},
    })
  }
  const startTurn = (chatKey: string): ChatTurn =>
    turns.start({ destination: { kind: 'byok', config: providerConfig() }, form: TEST_FORM, chatKey })
  return { turns, hostedRequests, pendingReports, executed, createChat, startTurn }
}

const changeCredential = ({ turns, change }: { turns: TurnController; change: CredentialChange }): void => {
  if (credentialChangeEndsTurn({ turn: turns.current(), change })) {
    turns.end()
  }
}

const creating = ({ create: true, fill: false } satisfies Record<ChatMode, boolean>)[getChatMode(TEST_FORM)]
// What the BYOK provider receives, read back from its request body.
const ProviderRequest = z.object({ messages: z.array(z.object({ role: z.string(), content: z.unknown() })) })
const ToolMessageContent = z.object({ data: z.object({ lint: z.unknown() }) })

it.runIf(creating)('forwards the full report to BYOK above the hosted cap', async () => {
  const { createChat, startTurn } = createHarness()
  const findings: Extract<BuildLint, { coverage: 'complete' }>['findings'] = Array.from(
    { length: 2000 },
    (_, i) => ({
      page: 1 + Math.floor(i / 100),
      rule: 'text_clipped',
      severity: 'error',
      textBox: { x: 5, y: i % 100, width: 70, height: 12 },
      overflowPt: { right: 3.121 },
      hint: 'Check the clip and move the text inside.',
    }),
  )
  const lint = { coverage: 'complete', findings } satisfies BuildLint
  expect(JSON.stringify(lint).length).toBeGreaterThan(CHAT_REQUEST_MAX_BYTES)
  const chat = createChat({
    chatKey: TEST_CHAT_KEY,
    messages: [
      {
        id: 'build',
        role: 'assistant',
        parts: [
          {
            type: 'tool-buildPdf',
            toolCallId: 'build',
            state: 'output-available',
            input: { action: 'build', code: 'Calendar' },
            output: wrapToolData({ status: 'succeeded', lint }),
          },
        ],
      },
    ],
  })
  startTurn(TEST_CHAT_KEY)
  await chat.sendMessage({ text: 'Fix the layout' })
  const toolMessage = ProviderRequest.parse(JSON.parse(providerRequests[0] ?? '{}')).messages.find(
    (message) => message.role === 'tool',
  )
  const toolContent = ToolMessageContent.parse(JSON.parse(z.string().parse(toolMessage?.content)))
  expect(toolContent.data.lint).toEqual(lint)
})

describe('a stopped turn never sends again', () => {
  it('sends nothing after Stop during the continuation that follows a build', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('build_call', 'slow_text', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    const continuation = nextArrival().then(nextArrival)
    void chat.sendMessage({ text: 'Create an invoice' })
    await continuation
    harness.turns.end()
    await chat.stop()
    await vi.waitFor(() => expect(chat.status).toBe('ready'))
    await settle(400)
    expect(providerRequests).toHaveLength(2)
  })

  // Stopping while the arguments still streamed left a spinning card forever.
  it('drops a call still streaming its arguments when stopped', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('streaming_arguments')
    harness.startTurn(TEST_CHAT_KEY)
    const arrival = nextArrival()
    void chat.sendMessage({ text: 'Create an invoice' })
    await arrival
    await vi.waitFor(() =>
      expect(
        chat.messages.some((message) => message.parts.some((part) => part.type === `tool-${CALLS.toolName}`)),
      ).toBe(true),
    )
    harness.turns.end()
    await chat.stop()
    chat.messages = settleAbandonedToolCalls(chat.messages, { reason: 'Cancelled' })
    const toolParts = chat.messages.flatMap((message) =>
      message.parts.filter((part) => part.type === `tool-${CALLS.toolName}`),
    )
    expect(toolParts).toEqual([])
    expect(providerRequests).toHaveLength(1)
  })

  it('discards a build that finishes after Stop, and does not continue', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdBuilds: true })
    replies.push('build_call', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    harness.turns.end()
    await chat.stop()
    chat.messages = settleAbandonedToolCalls(chat.messages, { reason: 'Cancelled' })
    await Promise.all(harness.pendingReports.map((report) => report()))
    await settle(300)
    expect(providerRequests).toHaveLength(1)
    expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({
      state: 'output-error',
      errorText: 'Cancelled',
    })
  })
})

describe('a call the SDK rejected still belongs to the live turn', () => {
  // Invalid arguments never reach onToolCall: the SDK records the error itself,
  // and the model must still get it back to correct its call.
  it('sends the invalid-arguments error back to the model', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('invalid_build_call', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(providerRequests).toHaveLength(2))
  })

  it('continues a step mixing a valid call with a rejected one', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('valid_and_invalid_calls', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(providerRequests).toHaveLength(2))
  })
})

describe('a reply cut off before completion', () => {
  // Only Create uses the hosted abort chunk as a timeout signal.
  it.each(
    ({ create: ['abort', 'error'], fill: ['error'] } satisfies Record<ChatMode, string[]>)[
      getChatMode(TEST_FORM)
    ],
  )('handles a hosted %s before the reply completes', async (end) => {
    const turns = createTurnController()
    const chunks =
      end === 'abort'
        ? [
            { type: 'start' },
            { type: 'reasoning-start', id: 'r' },
            { type: 'reasoning-delta', id: 'r', delta: 'private' },
            { type: 'abort' },
          ]
        : [
            { type: 'start' },
            { type: 'tool-input-start', toolCallId: 'call', toolName: CALLS.toolName },
            { type: 'tool-input-delta', toolCallId: 'call', inputTextDelta: CALLS.truncated },
            { type: 'error', errorText: 'Connection lost' },
          ]
    const chat = createSessionChat({
      chatKey: TEST_CHAT_KEY,
      turns,
      messages: [],
      transport: new DefaultChatTransport({
        fetch: async () => new Response(chunks.map((part) => `data: ${JSON.stringify(part)}\n\n`).join('')),
      }),
      executeToolCall: () => {
        throw new Error('Unexpected tool call')
      },
      onError: () => {},
    })
    turns.start({ destination: { kind: 'hosted' }, form: TEST_FORM, chatKey: TEST_CHAT_KEY })
    await chat.sendMessage({ text: 'Create a calendar' })
    if (end === 'abort') {
      expect(chat.messages.at(-1)?.metadata).toBe(REPLY_TIMEOUT)
    } else {
      expect(chat.error?.message).toContain('Connection lost')
      expect(chat.messages.at(-1)?.metadata).toBeUndefined()
      expect(chat.messages.at(-1)?.parts.find(isToolUIPart)).toMatchObject({ state: 'output-error' })
    }
    expect(turns.current()).toBeNull()
  })

  it.runIf(creating)('marks a reply cut off before any text or tool call', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('empty_at_output_limit')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create a calendar' })
    expect(chat.messages.at(-1)).toMatchObject({ role: 'assistant', metadata: REPLY_CUT_OFF })
    expect(harness.turns.current()).toBeNull()
  })
  it('settles the unfinished call with an error, ends the turn, and gives the model the reason on the next message', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdBuilds: true })
    replies.push('truncated_build_call', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    expect(chat.messages.at(-1)?.metadata).toBe(
      (
        { create: REPLY_CUT_OFF, fill: undefined } satisfies Record<
          ChatMode,
          typeof REPLY_CUT_OFF | undefined
        >
      )[getChatMode(TEST_FORM)],
    )
    const cutCall = chat.messages.at(-1)?.parts.find((part) => isToolUIPart(part))
    expect(cutCall).toMatchObject({ state: 'output-error', input: {} })
    expect(harness.pendingReports).toEqual([])
    expect(harness.turns.current()).toBeNull()
    expect(providerRequests).toHaveLength(1)
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Try again' })
    expect(providerRequests[1]).toContain('reached its output limit')
  })
  // Some providers close the cut-off call themselves, and the SDK then rejects
  // its arguments: the turn ends there too instead of sending the error back.
  it.runIf(creating)('ends a turn on a rejected, truncated build', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('rejected_call_at_output_limit', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    await i18nReady
    const message = chat.messages.at(-1)
    if (!message) throw new Error('Missing reply')
    const html = renderToStaticMarkup(createElement(ChatLLMMessage, { message, active: false }))
    expect(html).toContain(i18n.t('toolInvocation.build.limit'))
    expect(html.match(/role="status"/g)).toHaveLength(1)
    await settle(300)
    expect(harness.turns.current()).toBeNull()
    expect(providerRequests).toHaveLength(1)
  })
})

describe('a call of the other mode never runs', () => {
  // The request after it drops the rejected call, so continuing would resend the
  // same history to a model that answers it the same way.
  it('ends the turn after a step made only of a rejected call of the other mode, and the next visitor message goes without it', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('other_mode_tool_call', 'other_mode_tool_call', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(chat.status).toBe('ready'))
    expect(providerRequests).toHaveLength(1)
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Make it an invoice for Acme' })
    expect(providerRequests).toHaveLength(2)
    expect(providerRequests[1]).toContain('Make it an invoice for Acme')
    expect(providerRequests[1]).not.toContain('call_other_mode')
  })
})

describe('an abandoned conversation never sends on its own', () => {
  // Switching editors leaves the previous chat's call pending; its late result
  // must neither report into it nor send, even once the new chat has a live turn.
  it('keeps the previous chat still when its build finishes after a switch', async () => {
    const harness = createHarness()
    const previous = harness.createChat({ chatKey: PREVIOUS_CHAT_KEY, holdBuilds: true })
    replies.push('build_call')
    harness.startTurn(PREVIOUS_CHAT_KEY)
    void previous.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    harness.turns.end()
    void previous.stop()
    const restored = harness.createChat({
      chatKey: TEST_CHAT_KEY,
      messages: settleAbandonedToolCalls(previous.messages, { reason: 'Cancelled' }),
    })
    harness.startTurn(TEST_CHAT_KEY)
    await Promise.all(harness.pendingReports.map((report) => report()))
    await settle(300)
    expect(providerRequests).toHaveLength(1)
    expect(restored.status).toBe('ready')
  })
})

describe('credential changes during a pending build', () => {
  it('sends nothing anywhere after its credential is forgotten', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdBuilds: true })
    replies.push('build_call')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    changeCredential({
      turns: harness.turns,
      change: { kind: 'forget', key: credentialKey(providerConfig()) },
    })
    await Promise.all(harness.pendingReports.map((report) => report()))
    await settle(300)
    expect(harness.hostedRequests).toEqual([])
    expect(providerRequests).toHaveLength(1)
  })

  it('sends nothing anywhere after its credential is replaced', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdBuilds: true })
    replies.push('build_call')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    changeCredential({
      turns: harness.turns,
      change: { kind: 'apply', config: { ...providerConfig(), model: 'another-model' } },
    })
    await Promise.all(harness.pendingReports.map((report) => report()))
    await settle(300)
    expect(harness.hostedRequests).toEqual([])
    expect(providerRequests).toHaveLength(1)
  })

  it('keeps the turn on its provider when another saved credential is forgotten', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdBuilds: true })
    replies.push('build_call', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    changeCredential({ turns: harness.turns, change: { kind: 'forget', key: 'openai:gpt-5' } })
    await Promise.all(harness.pendingReports.map((report) => report()))
    await vi.waitFor(() => expect(providerRequests).toHaveLength(2))
    expect(harness.hostedRequests).toEqual([])
  })
})

// A field the visitor adds sends a hint through the production chat wiring: the
// only requests observable are the provider's and the hosted server's.
describe(sendFieldHint.name, () => {
  const hint = { text: 'A new TEXT field was just added to the document.', metadata: null }
  const demoGate = { kind: 'demo', model: 'anthropic_haiku_4_5' } as const satisfies DemoGate

  it('sends nothing to the hosted server while the vault loads, and the visitor message then goes to the saved provider', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    const whileLoading = resolveChatDestination({ isVaultLoading: true, byokConfig: null, demoGate })
    expect(
      sendFieldHint({
        turns: harness.turns,
        chat,
        chatKey: TEST_CHAT_KEY,
        form: TEST_FORM,
        destination: whileLoading,
        message: hint,
      }),
    ).toBe('dropped')
    const resolved = resolveChatDestination({ isVaultLoading: false, byokConfig: providerConfig(), demoGate })
    expect(resolved).toEqual({ kind: 'byok', config: providerConfig() })
    replies.push('slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'My name is Ada' })
    expect(providerRequests).toHaveLength(1)
    expect(providerRequests[0]).not.toContain(hint.text)
    expect(harness.hostedRequests).toEqual([])
  })

  it('starts a turn for a conversation without history at the resolved destination', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('slow_text')
    const arrival = nextArrival()
    expect(
      sendFieldHint({
        turns: harness.turns,
        chat,
        chatKey: TEST_CHAT_KEY,
        form: TEST_FORM,
        destination: { kind: 'byok', config: providerConfig() },
        message: hint,
      }),
    ).toBe('sent')
    await arrival
    expect(providerRequests[0]).toContain(hint.text)
  })

  it('reaches the provider for a restored conversation whose last turn went there, and is dropped once the destination changed', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'My name is Ada' })
    harness.turns.end()
    const byok = { kind: 'byok', config: providerConfig() } as const satisfies ChatDestination
    expect(
      sendFieldHint({
        turns: harness.turns,
        chat,
        chatKey: TEST_CHAT_KEY,
        form: TEST_FORM,
        destination: { kind: 'hosted' },
        message: hint,
      }),
    ).toBe('dropped')
    replies.push('slow_text')
    const arrival = nextArrival()
    expect(
      sendFieldHint({
        turns: harness.turns,
        chat,
        chatKey: TEST_CHAT_KEY,
        form: TEST_FORM,
        destination: byok,
        message: hint,
      }),
    ).toBe('sent')
    await arrival
    expect(providerRequests).toHaveLength(2)
    expect(providerRequests[1]).toContain('My name is Ada')
    expect(harness.hostedRequests).toEqual([])
  })

  it('rides the live turn of the same chat, whatever is configured now', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    harness.startTurn(TEST_CHAT_KEY)
    replies.push('slow_text')
    const arrival = nextArrival()
    expect(
      sendFieldHint({
        turns: harness.turns,
        chat,
        chatKey: TEST_CHAT_KEY,
        form: TEST_FORM,
        destination: { kind: 'hosted' },
        message: hint,
      }),
    ).toBe('sent')
    await arrival
    expect(providerRequests).toHaveLength(1)
    expect(harness.hostedRequests).toEqual([])
  })
})

describe(resolveChatDestination.name, () => {
  it('resolves nowhere on a BYOK-only server without a configured provider', () => {
    expect(
      resolveChatDestination({ isVaultLoading: false, byokConfig: null, demoGate: { kind: 'byok' } }),
    ).toBeNull()
  })
})

// AI SDK 7 calls a stream without a finish reason `interrupted` and never continues
// it; the transport restores what the chat did before.
describe('a reply whose stream ends without a finish reason', () => {
  it('runs a complete call and continues to the closing reply', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('build_call_then_eof', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() =>
      expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ text: 'Your PDF is ready.' }),
    )
    expect(harness.executed).toEqual([CALLS.toolName])
    expect(providerRequests).toHaveLength(2)
  })

  it('runs a complete call and continues when the connection drops during the text after it', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdBuilds: true })
    replies.push('build_call_then_dropped_text', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    expect(chat.error).toBeDefined()
    expect(harness.executed).toEqual([CALLS.toolName])
    await harness.pendingReports[0]?.()
    await vi.waitFor(() =>
      expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ text: 'Your PDF is ready.' }),
    )
    expect(providerRequests).toHaveLength(2)
  })

  it('settles a call cut mid-arguments as cut off and ends the turn', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('truncated_build_call_then_eof', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    const cutCall = chat.messages.at(-1)?.parts.find((part) => isToolUIPart(part))
    expect(cutCall).toMatchObject({ state: 'output-error', input: {}, errorText: REPLY_CUT_OFF })
    expect(harness.executed).toEqual([])
    await settle(300)
    expect(harness.turns.current()).toBeNull()
    expect(providerRequests).toHaveLength(1)
  })
})

// AI SDK 7 settles the first call with a given id; this provider numbers every call call_1.
it('keeps each result on its own call when the provider reuses call ids across turns', async () => {
  const harness = createHarness()
  const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
  for (const text of ['Create an invoice', 'Make it blue']) {
    replies.push('build_call', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text })
    await vi.waitFor(() =>
      expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ text: 'Your PDF is ready.' }),
    )
  }
  const calls = chat.messages.flatMap((message) => message.parts.filter((part) => isToolUIPart(part)))
  expect(calls).toHaveLength(2)
  expect(calls.map((part) => part.state)).toEqual(['output-available', 'output-available'])
  expect(new Set(calls.map((part) => part.toolCallId)).size).toBe(2)
  expect(providerRequests).toHaveLength(4)
})

// Claude's adapter adds a bookkeeping part to each reply, and Mistral's refuses a history holding one.
it('continues on Mistral a conversation started on Claude', async () => {
  const usage = { input_tokens: 1, output_tokens: 1 }
  const claudeEvents = [
    {
      type: 'message_start',
      message: { id: 'm', type: 'message', role: 'assistant', content: [], model: 'm', usage },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'For whom?' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage },
    { type: 'message_stop' },
  ]
  const claudeReply = claudeEvents.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
  using _providers = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async (url) =>
        new Response(
          String(url).includes('anthropic')
            ? claudeReply
            : chunk({ role: 'assistant', content: 'Done.' }, 'stop'),
          { headers: { 'content-type': 'text/event-stream' } },
        ),
    )
  const { turns, createChat } = createHarness()
  const chat = createChat({ chatKey: TEST_CHAT_KEY })
  for (const provider of ['anthropic', 'mistral'] as const) {
    const config: ByokConfig = { provider, model: 'm', apiKey: 'test', customInstructions: null }
    turns.start({ destination: { kind: 'byok', config }, form: TEST_FORM, chatKey: TEST_CHAT_KEY })
    await chat.sendMessage({ text: 'Create an invoice' })
  }
  expect(chat.error).toBeUndefined()
  expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ type: 'text', text: 'Done.' })
})

describe.runIf(creating)('the build budget of a reply', () => {
  it('refuses the build past the budget and lets the model close the reply', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push(...Array.from({ length: BUILD_BUDGET + 1 }, (): ProviderReply => 'build_call'), 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(
      () => expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ text: 'Your PDF is ready.' }),
      {
        timeout: 10_000,
      },
    )
    expect(harness.executed).toHaveLength(BUILD_BUDGET)
    const builds = chat.messages.at(-1)?.parts.filter((part) => isToolUIPart(part)) ?? []
    expect(builds.at(-1)).toMatchObject({ state: 'output-error', errorText: BUILD_BUDGET_SPENT })
    expect(providerRequests).toHaveLength(BUILD_BUDGET + 2)
  })

  it('still runs the other calls of the reply, and sends nothing after a second refusal', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push(
      ...Array.from({ length: BUILD_BUDGET + 1 }, (): ProviderReply => 'build_call'),
      'build_and_argumentless_calls',
      'slow_text',
    )
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.executed.at(-1)).toBe(CALLS.argumentlessToolName), {
      timeout: 10_000,
    })
    await settle(300)
    expect(harness.executed).toHaveLength(BUILD_BUDGET + 1)
    expect(hasOutstandingToolCalls(chat.messages)).toBe(false)
    expect(providerRequests).toHaveLength(BUILD_BUDGET + 2)
  })
})

// The trimmed history shows this text in place of older sources, and DeepSeek has sent it back.
it.runIf(creating)('keeps the PDF when the model builds the stand-in of an older source', async () => {
  const harness = createHarness()
  const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
  replies.push('superseded_source_call', 'build_call', 'slow_text')
  harness.startTurn(TEST_CHAT_KEY)
  await chat.sendMessage({ text: 'Create an invoice' })
  await vi.waitFor(() =>
    expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ text: 'Your PDF is ready.' }),
  )
  expect(harness.executed).toHaveLength(1)
  expect(providerRequests[1]).toContain('Send the complete source')
})

it.runIf(creating)('sends every build source to a provider other than DeepSeek', async () => {
  const { createChat, startTurn } = createHarness()
  const build = (n: number): UIMessage => ({
    id: `build_${n}`,
    role: 'assistant',
    parts: [
      {
        type: 'tool-buildPdf',
        toolCallId: `build_${n}`,
        state: 'output-available',
        input: { action: 'build', code: `= DRAFT${n}` },
        output: wrapToolData({ status: 'succeeded' }),
      },
    ],
  })
  const chat = createChat({ chatKey: TEST_CHAT_KEY, messages: [build(1), build(2)] })
  replies.push('slow_text')
  startTurn(TEST_CHAT_KEY)
  await chat.sendMessage({ text: 'Make it blue' })
  expect(providerRequests[0]).toMatch(/DRAFT1[\s\S]*DRAFT2/)
  expect(providerRequests[0]).not.toContain('replaced by a later build')
})

// AI SDK 7 emits every call when the stream ends; arguments that never arrived parse
// as `{}`, which deleteFields reads as "every field".
describe('a call whose arguments never arrived', () => {
  it.each([
    'argumentless_call_then_eof',
    'argumentless_call_at_output_limit',
    'argumentless_call',
    'argumentless_call_with_stop',
    'argumentless_call_at_content_filter',
  ] satisfies ProviderReply[])('never runs and ends the turn (%s)', async (providerReply) => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push(providerReply, 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Clear the form' })
    await settle(300)
    expect(harness.executed).toEqual([])
    expect(chat.messages.at(-1)?.parts.find((part) => isToolUIPart(part))).toMatchObject({
      state: 'output-error',
      errorText: REPLY_CUT_OFF,
    })
    expect(harness.turns.current()).toBeNull()
    expect(providerRequests).toHaveLength(1)
  })

  it('runs when the model sent empty arguments', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('empty_object_call', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Clear the form' })
    await vi.waitFor(() =>
      expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ text: 'Your PDF is ready.' }),
    )
    expect(harness.executed).toEqual([CALLS.argumentlessToolName])
  })
})

it.each([
  'truncated_build_call_with_tool_calls_finish',
  'truncated_build_call_at_content_filter',
] satisfies ProviderReply[])('ends the turn on a call cut mid-arguments whatever the finish reason (%s)', async (providerReply) => {
  const harness = createHarness()
  const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
  replies.push(providerReply, 'slow_text')
  harness.startTurn(TEST_CHAT_KEY)
  await chat.sendMessage({ text: 'Create an invoice' })
  await settle(300)
  expect(chat.messages.at(-1)?.parts.find((part) => isToolUIPart(part))).toMatchObject({
    state: 'output-error',
    input: {},
    errorText: REPLY_CUT_OFF,
  })
  expect(harness.turns.current()).toBeNull()
  expect(providerRequests).toHaveLength(1)
})

it('returns complete arguments of the wrong shape to the model to correct', async () => {
  const harness = createHarness()
  const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
  replies.push('json_string_call', 'slow_text')
  harness.startTurn(TEST_CHAT_KEY)
  await chat.sendMessage({ text: 'Create an invoice' })
  await vi.waitFor(() =>
    expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ text: 'Your PDF is ready.' }),
  )
  expect(chat.messages.at(-1)?.parts.find((part) => isToolUIPart(part))).toMatchObject({
    state: 'output-error',
    input: 'hello',
  })
  expect(providerRequests).toHaveLength(2)
})
