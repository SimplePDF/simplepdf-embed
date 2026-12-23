import { createServer, type Server, type ServerResponse } from 'node:http'
import type { Chat } from '@ai-sdk/react'
import { DefaultChatTransport, isToolUIPart, type UIMessage } from 'ai'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ChatLLMMessage } from '../components/chat/chat_llm_message'
import { replyNotice } from '../components/chat/chat_reply'
import type { DemoGate } from '../routes/index'
import type { ChatMode } from '../server/tools'
import { CHAT_REQUEST_MAX_BYTES } from './api_envelope'
import { type ByokConfig, credentialKey, EMPTY_VAULT } from './byok'
import { CALLS, FIELD_HINT_FORM, TEST_FORM } from './chat_test_fixtures'
import { createChatTransport } from './chat_transport'
import {
  type ChatDestination,
  type ChatTurn,
  type CredentialChange,
  changeCredential,
  continueWithinLiveTurn,
  createSessionChat,
  createTurnController,
  type ExecuteToolCall,
  MAX_TRACKED_CONVERSATIONS,
  REPLY_CUT_OFF,
  REPLY_INTERRUPTED,
  REPLY_STREAM_FAILED,
  REPLY_TIMEOUT,
  resolveChatDestination,
  sendFieldHint,
  sendVisitorMessage,
  type TurnController,
} from './chat_turn'
import { type FormId, getChatMode } from './demo/forms'
import { i18n, i18nReady } from './i18n'
import { monitoring } from './monitoring'
import { hasOutstandingToolCalls, settleAbandonedToolCalls } from './tools/tool_call_state'
import { BUILD_BUDGET, BUILD_BUDGET_SPENT, type BuildLint, wrapToolData } from './tools/tool_output'
import { resolveChat } from './voice/resolve_capability'

// The production chat wiring (createSessionChat, createChatTransport) on the real
// AI SDK against a local OpenAI-compatible provider: which requests leave the
// browser across Stop, abandonment and credential changes is only observable at
// the provider.
type ProviderReply =
  | 'tool_call'
  | 'superseded_source_call'
  | 'invalid_call'
  | 'other_mode_tool_call'
  | 'empty_at_output_limit'
  | 'truncated_call'
  | 'rejected_call_at_output_limit'
  | 'valid_and_invalid_calls'
  | 'valid_and_truncated_calls'
  | 'valid_call_at_output_limit'
  | 'valid_call_and_text_at_content_filter'
  | 'valid_call_without_finish_reason'
  | 'text_at_content_filter'
  | 'valid_and_lookup_calls_at_output_limit'
  | 'valid_and_truncated_other_mode_calls'
  | 'slow_text'
  | 'text'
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
    case 'tool_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'superseded_source_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_copied', '{"action":"build","code":"[replaced by a later build]"}')] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'invalid_call':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_bad', CALLS.invalid)] })}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'empty_at_output_limit':
      response.end(`${chunk({ role: 'assistant' })}${chunk({}, 'length')}data: [DONE]\n\n`)
      return
    case 'truncated_call':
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
    case 'valid_and_truncated_calls':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid), toolCall(1, 'call_cut', CALLS.truncated)] })}${chunk({}, 'length')}data: [DONE]\n\n`,
      )
      return
    case 'valid_call_at_output_limit':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid)] })}${chunk({}, 'length')}data: [DONE]\n\n`,
      )
      return
    case 'valid_call_and_text_at_content_filter':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid)] })}${chunk({ content: 'I am still reviewing the layout and' })}${chunk({}, 'content_filter')}data: [DONE]\n\n`,
      )
      return
    case 'text_at_content_filter':
      response.end(
        `${chunk({ role: 'assistant', content: 'Here is what I' }, 'content_filter')}data: [DONE]\n\n`,
      )
      return
    case 'valid_call_without_finish_reason':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid)] })}${chunk({}, null)}data: [DONE]\n\n`,
      )
      return
    case 'valid_and_lookup_calls_at_output_limit':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid), toolCall(1, 'call_lookup', CALLS.lookupArguments, CALLS.lookupToolName)] })}${chunk({}, 'length')}data: [DONE]\n\n`,
      )
      return
    case 'valid_and_truncated_other_mode_calls':
      response.end(
        `${chunk({ role: 'assistant', tool_calls: [toolCall(0, 'call_1', CALLS.valid), toolCall(1, 'call_cut', '{"', CALLS.otherModeToolName)] })}${chunk({}, 'length')}data: [DONE]\n\n`,
      )
      return
    case 'text':
      response.end(`${chunk({ role: 'assistant', content: 'Noted.' }, 'stop')}data: [DONE]\n\n`)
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
afterEach(() => {
  vi.restoreAllMocks()
})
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
  createChat: (options: {
    chatKey: string
    messages?: UIMessage[]
    holdCalls?: boolean
    output?: unknown
  }) => Chat<UIMessage>
  // A turn under TEST_FORM's mode, or the given form's.
  startTurn: (chatKey: string, options?: { form: FormId }) => ChatTurn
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
  const createChat: Harness['createChat'] = ({ chatKey, messages, holdCalls, output }) => {
    const executeToolCall: ExecuteToolCall = ({ toolName, report }) => {
      executed.push(toolName)
      const succeed = (): Promise<void> =>
        report({ kind: 'output', output: output ?? wrapToolData({ status: 'succeeded' }) })
      if (holdCalls === true) {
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
  const startTurn: Harness['startTurn'] = (chatKey, options) =>
    turns.start({
      destination: { kind: 'byok', config: providerConfig() },
      form: options?.form ?? TEST_FORM,
      chatKey,
      documentId: chatKey,
    })
  return { turns, hostedRequests, pendingReports, executed, createChat, startTurn }
}

const applyCredentialChange = ({
  turns,
  change,
}: {
  turns: TurnController
  change: CredentialChange
}): void => {
  if (changeCredential({ turns, change }).endsLiveTurn) {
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
  it('sends nothing after Stop during the continuation that follows a tool call', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('tool_call', 'slow_text', 'slow_text')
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

  it('discards a tool call that finishes after Stop, and does not continue', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdCalls: true })
    replies.push('tool_call', 'slow_text')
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
    replies.push('invalid_call', 'slow_text')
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
  // The timeout notice asserted here is Create's; Fill's trace shows the unfinished call.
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
    turns.start({
      destination: { kind: 'hosted' },
      form: TEST_FORM,
      chatKey: TEST_CHAT_KEY,
      documentId: TEST_CHAT_KEY,
    })
    await chat.sendMessage({ text: 'Create a calendar' })
    if (end === 'abort') {
      expect(chat.messages.at(-1)?.metadata).toBe(REPLY_TIMEOUT)
    } else {
      expect(chat.error?.message).toContain('Connection lost')
      expect(chat.messages.at(-1)?.metadata).toBe(REPLY_STREAM_FAILED)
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
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdCalls: true })
    replies.push('truncated_call', 'slow_text')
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
  it('keeps the previous chat still when its tool call finishes after a switch', async () => {
    const harness = createHarness()
    const previous = harness.createChat({ chatKey: PREVIOUS_CHAT_KEY, holdCalls: true })
    replies.push('tool_call')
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

describe('credential changes during a pending tool call', () => {
  it('sends nothing anywhere after its credential is forgotten', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdCalls: true })
    replies.push('tool_call')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    applyCredentialChange({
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
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdCalls: true })
    replies.push('tool_call')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    applyCredentialChange({
      turns: harness.turns,
      change: {
        kind: 'apply',
        config: { ...providerConfig(), model: 'another-model' },
        replaces: providerConfig(),
      },
    })
    await Promise.all(harness.pendingReports.map((report) => report()))
    await settle(300)
    expect(harness.hostedRequests).toEqual([])
    expect(providerRequests).toHaveLength(1)
  })

  it('keeps the turn on its provider when another saved credential is forgotten', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdCalls: true })
    replies.push('tool_call', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    applyCredentialChange({ turns: harness.turns, change: { kind: 'forget', key: 'openai:gpt-5' } })
    await Promise.all(harness.pendingReports.map((report) => report()))
    await vi.waitFor(() => expect(providerRequests).toHaveLength(2))
    expect(harness.hostedRequests).toEqual([])
  })
})

// A provider that closes a call mid-arguments, as the hosted route streams it:
// the SDK rejects the call and keeps its partial text.
describe('a call the provider closed before its arguments were complete', () => {
  const event = (part: unknown): string => `data: ${JSON.stringify(part)}\n\n`
  const uiStream = (parts: unknown[]): Response =>
    new Response([...parts.map(event), 'data: [DONE]\n\n'].join(''), {
      headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
    })
  const closedMidArguments = (finishReason: 'length' | 'content-filter' | 'tool-calls'): unknown[] => [
    { type: 'start' },
    { type: 'start-step' },
    { type: 'tool-input-start', toolCallId: 'call_cut', toolName: CALLS.toolName },
    { type: 'tool-input-delta', toolCallId: 'call_cut', inputTextDelta: CALLS.truncated },
    {
      type: 'tool-input-error',
      toolCallId: 'call_cut',
      toolName: CALLS.toolName,
      input: CALLS.truncated,
      errorText: `JSON parsing failed: Text: ${CALLS.truncated}`,
    },
    { type: 'finish-step' },
    { type: 'finish', finishReason },
  ]
  const textReply = [
    { type: 'start' },
    { type: 'start-step' },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Done.' },
    { type: 'text-end', id: 't' },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ]

  const runHosted = async (finishReason: 'length' | 'content-filter' | 'tool-calls') => {
    const turns = createTurnController()
    const bodies: string[] = []
    const responses = [closedMidArguments(finishReason), textReply]
    const chat = createSessionChat({
      chatKey: TEST_CHAT_KEY,
      messages: [],
      transport: createChatTransport({
        turns,
        getLanguageLabel: () => 'English',
        getForm: () => TEST_FORM,
        getDemoGate: () => ({ kind: 'demo', model: 'anthropic_haiku_4_5' }),
        fetchHosted: (_input, init) => {
          bodies.push(typeof init?.body === 'string' ? init.body : '')
          return Promise.resolve(uiStream(responses.shift() ?? textReply))
        },
      }),
      turns,
      executeToolCall: () => {
        throw new Error('A call closed mid-arguments never runs')
      },
      onError: () => {},
    })
    const start = (): ChatTurn =>
      turns.start({
        destination: { kind: 'hosted' },
        form: TEST_FORM,
        chatKey: TEST_CHAT_KEY,
        documentId: TEST_CHAT_KEY,
      })
    start()
    await chat.sendMessage({ text: 'Create an invoice' })
    const cutCall = chat.messages.at(-1)?.parts.find(isToolUIPart)
    const turnAfterReply = turns.current()
    start()
    await chat.sendMessage({ text: 'Try again' })
    const nextRequest: unknown = JSON.parse(bodies[1] ?? '{}')
    return { cutCall, turnAfterReply, nextRequest, requestCount: bodies.length }
  }

  it('sends none of the partial arguments again after a Stop before the reply finished', async () => {
    const turns = createTurnController()
    const bodies: string[] = []
    const held = closedMidArguments('length').slice(0, -2)
    const chat = createSessionChat({
      chatKey: TEST_CHAT_KEY,
      messages: [],
      transport: createChatTransport({
        turns,
        getLanguageLabel: () => 'English',
        getForm: () => TEST_FORM,
        getDemoGate: () => ({ kind: 'demo', model: 'anthropic_haiku_4_5' }),
        fetchHosted: (_input, init) => {
          bodies.push(typeof init?.body === 'string' ? init.body : '')
          if (bodies.length > 1) {
            return Promise.resolve(uiStream(textReply))
          }
          const stream = new ReadableStream({
            start: (controller) => {
              controller.enqueue(new TextEncoder().encode(held.map(event).join('')))
              init?.signal?.addEventListener('abort', () =>
                controller.error(new DOMException('Aborted', 'AbortError')),
              )
            },
          })
          return Promise.resolve(
            new Response(stream, {
              headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
            }),
          )
        },
      }),
      turns,
      executeToolCall: () => {},
      onError: () => {},
    })
    const start = (): ChatTurn =>
      turns.start({
        destination: { kind: 'hosted' },
        form: TEST_FORM,
        chatKey: TEST_CHAT_KEY,
        documentId: TEST_CHAT_KEY,
      })
    start()
    void chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() =>
      expect(chat.messages.at(-1)?.parts.find(isToolUIPart)).toMatchObject({ state: 'output-error' }),
    )
    turns.end()
    await chat.stop()
    await vi.waitFor(() => expect(chat.status).toBe('ready'))
    chat.messages = settleAbandonedToolCalls(chat.messages, {
      reason: 'Cancelled: the user stopped this turn.',
    })
    start()
    await chat.sendMessage({ text: 'Try again' })
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).not.toContain(CALLS.truncated.slice(-6))
    expect(bodies[1]).not.toContain('JSON parsing failed')
  })

  it.each([
    ['length', REPLY_CUT_OFF, 'chat.reply_cut_off', { tool_names: [CALLS.toolName] }],
    [
      'content-filter',
      REPLY_INTERRUPTED,
      'chat.reply_interrupted',
      { tool_names: [CALLS.toolName], finish_reason: 'content-filter' },
    ],
  ] as const)('settles a call closed at finish reason %s and sends none of its partial arguments again', async (finishReason, reason, event, payload) => {
    const warn = vi.spyOn(monitoring, 'warn')
    const { cutCall, turnAfterReply, nextRequest, requestCount } = await runHosted(finishReason)
    expect(cutCall).toEqual({
      type: `tool-${CALLS.toolName}`,
      toolCallId: 'call_cut',
      state: 'output-error',
      input: {},
      errorText: reason,
    })
    expect(turnAfterReply).toBeNull()
    expect(requestCount).toBe(2)
    expect(JSON.stringify(nextRequest)).not.toContain(CALLS.truncated.slice(-6))
    expect(JSON.stringify(nextRequest)).not.toContain('JSON parsing failed')
    expect(warn).toHaveBeenCalledWith(event, payload)
  })

  // A provider that reports a normal end closed a complete call whose JSON the
  // model broke: the model gets the call back to correct it, without the text.
  it('sends a malformed call back to the model on a normal finish, quoting none of its arguments', async () => {
    const warn = vi.spyOn(monitoring, 'warn')
    const { cutCall, nextRequest } = await runHosted('tool-calls')
    expect(cutCall).toMatchObject({ state: 'output-error', input: {} })
    expect(JSON.stringify(cutCall)).not.toContain(CALLS.truncated.slice(-6))
    expect(JSON.stringify(nextRequest)).not.toContain('Try again')
    expect(JSON.stringify(nextRequest)).not.toContain(CALLS.truncated.slice(-6))
    expect(JSON.stringify(nextRequest)).not.toContain('JSON parsing failed')
    expect(warn).not.toHaveBeenCalledWith('chat.reply_interrupted', expect.anything())
  })
})

// A complete call of a reply the output limit cut off still runs and reports;
// the reply then waits for the visitor, whenever the editor finishes.
describe('a cut-off reply with a complete call', () => {
  it.each([
    ['a cut-off sibling', 'valid_and_truncated_calls'],
    ['a cut-off sibling of the other mode', 'valid_and_truncated_other_mode_calls'],
    ['no other call', 'valid_call_at_output_limit'],
  ] as const)('with %s, reports the complete call and sends nothing more, whichever finishes first', async (_case, providerReply) => {
    for (const holdCalls of [false, true]) {
      providerRequests.length = 0
      replies.length = 0
      const harness = createHarness()
      const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdCalls })
      replies.push(providerReply)
      harness.startTurn(TEST_CHAT_KEY)
      await chat.sendMessage({ text: 'Create an invoice' })
      await i18nReady
      if (holdCalls) {
        await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
        const running = chat.messages.at(-1)
        if (running === undefined) throw new Error('Missing reply')
        const whileRunning = renderToStaticMarkup(
          createElement(ChatLLMMessage, { message: running, active: true }),
        )
        expect(whileRunning).not.toContain(i18n.t('toolInvocation.build.limit'))
      }
      await Promise.all(harness.pendingReports.map((report) => report()))
      await vi.waitFor(() => expect(harness.turns.current()).toBeNull())
      expect(chat.status).toBe('ready')
      expect(providerRequests).toHaveLength(1)
      expect(chat.error).toBeUndefined()
      const reply = chat.messages.at(-1)
      expect(reply?.parts.filter(isToolUIPart).at(0)?.state).toBe('output-available')
      if (reply === undefined) throw new Error('Missing reply')
      const html = renderToStaticMarkup(createElement(ChatLLMMessage, { message: reply, active: false }))
      const mode = getChatMode(TEST_FORM)
      switch (mode) {
        case 'create':
          expect(html).toContain(i18n.t('toolInvocation.build.draft'))
          expect(html).toContain(i18n.t('toolInvocation.build.limit'))
          expect(html).not.toContain(i18n.t('toolInvocation.build.failed'))
          break
        case 'fill':
          expect(html).not.toContain(i18n.t('toolInvocation.build.limit'))
          break
        default:
          mode satisfies never
      }
    }
  })
})

// A provider that stops a reply on purpose after a complete call, or the hosted
// deadline that ends one without a finish reason: the call still runs and
// reports, and the reply waits for the visitor, whichever finishes first.
describe('a reply interrupted after a complete call', () => {
  it.each([
    ['before', false],
    ['after', true],
  ])('reports a content filter as a cut-off and sends nothing more when the editor finishes %s the reply ends', async (_order, holdCalls) => {
    const warn = vi.spyOn(monitoring, 'warn')
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdCalls })
    replies.push('valid_call_and_text_at_content_filter')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    if (holdCalls) {
      await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(1))
    }
    await Promise.all(harness.pendingReports.map((report) => report()))
    await vi.waitFor(() => expect(harness.turns.current()).toBeNull())
    await settle(100)
    expect(providerRequests).toHaveLength(1)
    expect(chat.messages.at(-1)?.parts.filter(isToolUIPart).at(0)?.state).toBe('output-available')
    expect(warn).toHaveBeenCalledWith('chat.reply_interrupted', {
      tool_names: [],
      finish_reason: 'content-filter',
    })
    const reply = chat.messages.at(-1)
    if (reply === undefined) throw new Error('Missing reply')
    await i18nReady
    const html = renderToStaticMarkup(createElement(ChatLLMMessage, { message: reply, active: false }))
    const mode = getChatMode(TEST_FORM)
    switch (mode) {
      case 'create':
        expect(html).toContain(i18n.t('toolInvocation.build.draft'))
        expect(html).toContain(i18n.t('toolInvocation.build.interrupted'))
        expect(html).not.toContain(i18n.t('toolInvocation.build.succeeded'))
        expect(replyNotice(reply)).toBe('error')
        break
      case 'fill':
        expect(html).not.toContain(i18n.t('toolInvocation.build.interrupted'))
        break
      default:
        mode satisfies never
    }
  })

  // A provider stopping a reply on purpose leaves it unfinished, with or without a call.
  it('reports a content filter on a reply with no call as stopped early', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('text_at_content_filter')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(harness.turns.current()).toBeNull())
    const reply = chat.messages.at(-1)
    if (reply === undefined) throw new Error('Missing reply')
    await i18nReady
    const html = renderToStaticMarkup(createElement(ChatLLMMessage, { message: reply, active: false }))
    const mode = getChatMode(TEST_FORM)
    switch (mode) {
      case 'create':
        expect(html).toContain(i18n.t('toolInvocation.build.interrupted'))
        break
      case 'fill':
        expect(html).not.toContain(i18n.t('toolInvocation.build.interrupted'))
        break
      default:
        mode satisfies never
    }
    expect(providerRequests).toHaveLength(1)
  })

  // Some providers never send a finish reason: their complete calls go back to
  // the model as after a normal end.
  it('continues after a complete call when the provider sends no finish reason', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('valid_call_without_finish_reason', 'text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(providerRequests).toHaveLength(2))
    await vi.waitFor(() => expect(chat.status).toBe('ready'))
    expect(chat.messages.at(-1)?.parts.filter(isToolUIPart).at(0)?.state).toBe('output-available')
  })

  it.each([
    ['before', false],
    ['after', true],
  ])('sends nothing more after the hosted deadline of a Fill reply when the editor finishes %s', async (_order, holdCalls) => {
    const turns = createTurnController()
    const bodies: string[] = []
    const pendingReports: Array<() => Promise<void>> = []
    const deadline = [
      { type: 'start' },
      { type: 'start-step' },
      { type: 'tool-input-start', toolCallId: 'call_fill', toolName: 'setFieldValue' },
      {
        type: 'tool-input-available',
        toolCallId: 'call_fill',
        toolName: 'setFieldValue',
        input: { fieldId: 'name', value: 'Ada' },
      },
      { type: 'abort' },
    ]
    const chat = createSessionChat({
      chatKey: TEST_CHAT_KEY,
      messages: [],
      transport: createChatTransport({
        turns,
        getLanguageLabel: () => 'English',
        getForm: () => FIELD_HINT_FORM,
        getDemoGate: () => ({ kind: 'demo', model: 'anthropic_haiku_4_5' }),
        fetchHosted: (_input, init) => {
          bodies.push(typeof init?.body === 'string' ? init.body : '')
          return Promise.resolve(
            new Response(deadline.map((part) => `data: ${JSON.stringify(part)}\n\n`).join(''), {
              headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
            }),
          )
        },
      }),
      turns,
      executeToolCall: ({ report }) => {
        const succeed = (): Promise<void> =>
          report({ kind: 'output', output: wrapToolData({ written: true }) })
        if (holdCalls) {
          pendingReports.push(succeed)
          return
        }
        void succeed()
      },
      onError: () => {},
    })
    turns.start({
      destination: { kind: 'hosted' },
      form: FIELD_HINT_FORM,
      chatKey: TEST_CHAT_KEY,
      documentId: TEST_CHAT_KEY,
    })
    await chat.sendMessage({ text: 'My name is Ada' })
    if (holdCalls) {
      await vi.waitFor(() => expect(pendingReports).toHaveLength(1))
    }
    await Promise.all(pendingReports.map((report) => report()))
    await vi.waitFor(() => expect(turns.current()).toBeNull())
    await settle(100)
    expect(bodies).toHaveLength(1)
    expect(chat.messages.at(-1)?.parts.filter(isToolUIPart).at(0)?.state).toBe('output-available')
  })
})

// A build that returned a running editor job needs a status poll the cut-off
// turn will never send: the reply's notice must still explain why it stopped.
describe('a cut-off reply whose complete call reported a running job', () => {
  it.each([
    { order: 'before', holdCalls: false, reply: 'valid_call_at_output_limit', calls: 1, notice: 'limit' },
    { order: 'after', holdCalls: true, reply: 'valid_call_at_output_limit', calls: 1, notice: 'limit' },
    {
      order: 'after, a lookup following it,',
      holdCalls: true,
      reply: 'valid_and_lookup_calls_at_output_limit',
      calls: 2,
      notice: 'limit',
    },
    {
      order: 'after a content filter,',
      holdCalls: true,
      reply: 'valid_call_and_text_at_content_filter',
      calls: 1,
      notice: 'interrupted',
    },
  ] as const)('explains the cut-off once when the call reports $order the reply ends', async ({
    holdCalls,
    reply: providerReply,
    calls,
    notice,
  }) => {
    const harness = createHarness()
    const chat = harness.createChat({
      chatKey: TEST_CHAT_KEY,
      holdCalls,
      output: wrapToolData({ status: 'running', jobId: 'job_1' }),
    })
    replies.push(providerReply)
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    if (holdCalls) {
      await vi.waitFor(() => expect(harness.pendingReports).toHaveLength(calls))
    }
    await Promise.all(harness.pendingReports.map((report) => report()))
    await vi.waitFor(() => expect(harness.turns.current()).toBeNull())
    const reply = chat.messages.at(-1)
    if (reply === undefined) throw new Error('Missing reply')
    await i18nReady
    const html = renderToStaticMarkup(createElement(ChatLLMMessage, { message: reply, active: false }))
    const mode = getChatMode(TEST_FORM)
    switch (mode) {
      case 'create':
        expect(html.split(i18n.t(`toolInvocation.build.${notice}`))).toHaveLength(2)
        expect(html).not.toContain(i18n.t('toolInvocation.build.unknown'))
        expect(replyNotice(reply)).toBe('error')
        break
      case 'fill':
        expect(html).not.toContain(i18n.t('toolInvocation.build.limit'))
        break
      default:
        mode satisfies never
    }
  })
})

// A stream that fails after a complete call: the call still runs and reports, and
// the turn sends nothing more on its own, whichever finishes first.
describe('a reply whose stream fails after a complete call', () => {
  const event = (part: unknown): string => `data: ${JSON.stringify(part)}\n\n`
  const failedAfterCall = [
    { type: 'start' },
    { type: 'start-step' },
    { type: 'tool-input-start', toolCallId: 'call_1', toolName: CALLS.toolName },
    { type: 'tool-input-delta', toolCallId: 'call_1', inputTextDelta: CALLS.valid },
    {
      type: 'tool-input-available',
      toolCallId: 'call_1',
      toolName: CALLS.toolName,
      input: JSON.parse(CALLS.valid),
    },
    { type: 'text-start', id: 'progress' },
    { type: 'text-delta', id: 'progress', delta: 'I am still reviewing the layout and' },
    { type: 'text-end', id: 'progress' },
    { type: 'error', errorText: 'Connection lost' },
  ]
  const failedText = [
    { type: 'start' },
    { type: 'start-step' },
    { type: 'text-start', id: 'reply' },
    { type: 'text-delta', id: 'reply', delta: 'Here is what I' },
    { type: 'text-end', id: 'reply' },
    { type: 'error', errorText: 'Connection lost' },
  ]
  const hostedChat = ({ stream, holdCalls }: { stream: unknown[]; holdCalls: boolean }) => {
    const turns = createTurnController()
    const bodies: string[] = []
    const pendingReports: Array<() => Promise<void>> = []
    const chat = createSessionChat({
      chatKey: TEST_CHAT_KEY,
      messages: [],
      transport: createChatTransport({
        turns,
        getLanguageLabel: () => 'English',
        getForm: () => TEST_FORM,
        getDemoGate: () => ({ kind: 'demo', model: 'anthropic_haiku_4_5' }),
        fetchHosted: (_input, init) => {
          bodies.push(typeof init?.body === 'string' ? init.body : '')
          return Promise.resolve(
            new Response([...stream.map(event), 'data: [DONE]\n\n'].join(''), {
              headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
            }),
          )
        },
      }),
      turns,
      executeToolCall: ({ report }) => {
        const succeed = (): Promise<void> =>
          report({ kind: 'output', output: wrapToolData({ status: 'succeeded' }) })
        if (holdCalls) {
          pendingReports.push(succeed)
          return
        }
        void succeed()
      },
      onError: () => {},
    })
    turns.start({
      destination: { kind: 'hosted' },
      form: TEST_FORM,
      chatKey: TEST_CHAT_KEY,
      documentId: TEST_CHAT_KEY,
    })
    return { turns, bodies, pendingReports, chat }
  }
  const rendered = async (chat: Chat<UIMessage>): Promise<{ html: string; reply: UIMessage }> => {
    const reply = chat.messages.at(-1)
    if (reply === undefined) throw new Error('Missing reply')
    await i18nReady
    return {
      html: renderToStaticMarkup(createElement(ChatLLMMessage, { message: reply, active: false })),
      reply,
    }
  }

  it.each([
    ['before', false],
    ['after', true],
  ])('sends nothing more and leaves the PDF a draft when the call finishes %s the stream fails', async (_order, holdCalls) => {
    const { turns, bodies, pendingReports, chat } = hostedChat({ stream: failedAfterCall, holdCalls })
    await chat.sendMessage({ text: 'Create an invoice' })
    if (holdCalls) {
      await vi.waitFor(() => expect(pendingReports).toHaveLength(1))
    }
    await Promise.all(pendingReports.map((report) => report()))
    await vi.waitFor(() => expect(turns.current()).toBeNull())
    expect(chat.messages.at(-1)?.parts.find(isToolUIPart)?.state).toBe('output-available')
    expect(bodies).toHaveLength(1)
    expect(chat.error?.message).toContain('Connection lost')
    const { html, reply } = await rendered(chat)
    const mode = getChatMode(TEST_FORM)
    switch (mode) {
      case 'create':
        expect(html).toContain(i18n.t('toolInvocation.build.draft'))
        expect(html).toContain(i18n.t('toolInvocation.build.interrupted'))
        expect(html).not.toContain(i18n.t('toolInvocation.build.succeeded'))
        expect(replyNotice(reply)).toBe('error')
        break
      case 'fill':
        expect(html).not.toContain(i18n.t('toolInvocation.build.interrupted'))
        break
      default:
        mode satisfies never
    }
  })

  // A failed stream with no call already has its error banner: no second notice.
  it('adds no notice to a reply with no call', async () => {
    const { turns, chat } = hostedChat({ stream: failedText, holdCalls: false })
    await chat.sendMessage({ text: 'Create an invoice' })
    await vi.waitFor(() => expect(turns.current()).toBeNull())
    expect(chat.error?.message).toContain('Connection lost')
    const { html } = await rendered(chat)
    expect(html).not.toContain(i18n.t('toolInvocation.build.interrupted'))
  })
})

// A field the visitor adds sends a hint through the production chat wiring: the
// only requests observable are the provider's and the hosted server's.
describe(sendFieldHint.name, () => {
  const hint = { text: 'A new TEXT field was just added to the document.', metadata: null }
  const demoGate = { kind: 'demo', model: 'anthropic_haiku_4_5' } as const satisfies DemoGate

  // A visitor message and its whole reply, as the provider receives it.
  const sendMessage = async ({
    harness,
    chat,
    chatKey,
    documentId,
    text,
    destination,
  }: {
    harness: Harness
    chat: Chat<UIMessage>
    chatKey: string
    documentId: string
    text: string
    destination?: ChatDestination | null
  }): Promise<void> => {
    replies.push('text')
    const arrival = nextArrival()
    sendVisitorMessage({
      turns: harness.turns,
      chat,
      chatKey,
      documentId,
      form: FIELD_HINT_FORM,
      destination: destination === undefined ? { kind: 'byok', config: providerConfig() } : destination,
      message: { text },
    })
    await arrival
    await vi.waitFor(() => expect(chat.status).toBe('ready'))
  }

  const sendHint = ({
    harness,
    chat,
    chatKey,
    documentId,
    destination,
  }: {
    harness: Harness
    chat: Chat<UIMessage>
    chatKey: string
    documentId: string
    destination?: ChatDestination | null
  }): 'sent' | 'dropped' =>
    sendFieldHint({
      turns: harness.turns,
      chat,
      chatKey,
      documentId,
      form: FIELD_HINT_FORM,
      destination: destination === undefined ? { kind: 'byok', config: providerConfig() } : destination,
      message: hint,
    })

  it('sends nothing to the hosted server while the vault loads, and the visitor message then goes to the saved provider', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    const whileLoading = resolveChatDestination({
      chat: resolveChat({ vault: EMPTY_VAULT, demoGate }),
      isVaultLoading: true,
    })
    expect(
      sendHint({
        harness,
        chat,
        chatKey: TEST_CHAT_KEY,
        documentId: TEST_CHAT_KEY,
        destination: whileLoading,
      }),
    ).toBe('dropped')
    const config = providerConfig()
    const vault = {
      ...EMPTY_VAULT,
      active: credentialKey(config),
      credentials: { [credentialKey(config)]: config },
    }
    const resolved = resolveChatDestination({ chat: resolveChat({ vault, demoGate }), isVaultLoading: false })
    expect(resolved).toEqual({ kind: 'byok', config })
    await sendMessage({
      harness,
      chat,
      chatKey: TEST_CHAT_KEY,
      documentId: TEST_CHAT_KEY,
      text: 'My name is Ada',
      destination: resolved,
    })
    expect(providerRequests).toHaveLength(1)
    expect(providerRequests[0]).not.toContain(hint.text)
    expect(harness.hostedRequests).toEqual([])
  })

  it('starts a turn for a conversation without history at the resolved destination', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('text')
    const arrival = nextArrival()
    expect(sendHint({ harness, chat, chatKey: TEST_CHAT_KEY, documentId: TEST_CHAT_KEY })).toBe('sent')
    await arrival
    expect(providerRequests[0]).toContain(hint.text)
  })

  it('reaches the provider for a restored form conversation whose last turn went there, and is dropped once the destination changed', async () => {
    const harness = createHarness()
    const first = harness.createChat({ chatKey: TEST_CHAT_KEY })
    await sendMessage({
      harness,
      chat: first,
      chatKey: TEST_CHAT_KEY,
      documentId: TEST_CHAT_KEY,
      text: 'My name is Ada',
    })
    harness.turns.end()
    const restored = harness.createChat({ chatKey: TEST_CHAT_KEY, messages: first.messages })
    expect(
      sendHint({
        harness,
        chat: restored,
        chatKey: TEST_CHAT_KEY,
        documentId: TEST_CHAT_KEY,
        destination: { kind: 'hosted' },
      }),
    ).toBe('dropped')
    replies.push('text')
    const arrival = nextArrival()
    expect(sendHint({ harness, chat: restored, chatKey: TEST_CHAT_KEY, documentId: TEST_CHAT_KEY })).toBe(
      'sent',
    )
    await arrival
    expect(providerRequests).toHaveLength(2)
    expect(providerRequests[1]).toContain('My name is Ada')
    expect(harness.hostedRequests).toEqual([])
  })

  it('rides the live turn of the same chat, whatever is configured now', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    harness.startTurn(TEST_CHAT_KEY, { form: FIELD_HINT_FORM })
    replies.push('text')
    const arrival = nextArrival()
    expect(
      sendHint({
        harness,
        chat,
        chatKey: TEST_CHAT_KEY,
        documentId: TEST_CHAT_KEY,
        destination: { kind: 'hosted' },
      }),
    ).toBe('sent')
    await arrival
    expect(providerRequests).toHaveLength(1)
    expect(harness.hostedRequests).toEqual([])
  })

  it('is dropped while no destination resolves, even during a live turn', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    harness.startTurn(TEST_CHAT_KEY, { form: FIELD_HINT_FORM })
    expect(
      sendHint({ harness, chat, chatKey: TEST_CHAT_KEY, documentId: TEST_CHAT_KEY, destination: null }),
    ).toBe('dropped')
    expect(chat.status).toBe('ready')
  })

  it('keeps no key of an ended turn, and no forgotten credential sends a restored conversation', async () => {
    const harness = createHarness()
    const config: ByokConfig = { ...providerConfig(), apiKey: 'sk-local-secret' }
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    await sendMessage({
      harness,
      chat,
      chatKey: TEST_CHAT_KEY,
      documentId: TEST_CHAT_KEY,
      text: 'My name is Ada',
      destination: { kind: 'byok', config },
    })
    harness.turns.end()
    expect(JSON.stringify(harness.turns.lastTurn(TEST_CHAT_KEY))).not.toContain(config.apiKey)
    applyCredentialChange({ turns: harness.turns, change: { kind: 'forget', key: credentialKey(config) } })
    expect(harness.turns.current()).toBeNull()
    expect(harness.turns.lastTurn(TEST_CHAT_KEY)).toBeNull()
    expect(
      sendHint({
        harness,
        chat,
        chatKey: TEST_CHAT_KEY,
        documentId: TEST_CHAT_KEY,
        destination: { kind: 'byok', config },
      }),
    ).toBe('dropped')
    expect(chat.status).toBe('ready')
  })

  it.each([
    { change: 'a rotated key', edit: { apiKey: 'sk-rotated' }, outcome: 'dropped' },
    { change: 'another endpoint', edit: { baseUrl: 'http://127.0.0.1:1/v1' }, outcome: 'dropped' },
    { change: 'the same configuration', edit: {}, outcome: 'sent' },
  ] as const)('after applying $change, a restored conversation hint is $outcome', async ({
    edit,
    outcome,
  }) => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    await sendMessage({
      harness,
      chat,
      chatKey: TEST_CHAT_KEY,
      documentId: TEST_CHAT_KEY,
      text: 'My name is Ada',
    })
    harness.turns.end()
    const applied: ByokConfig = { ...providerConfig(), ...edit }
    applyCredentialChange({
      turns: harness.turns,
      change: { kind: 'apply', config: applied, replaces: providerConfig() },
    })
    replies.push('text')
    const arrival = nextArrival()
    expect(sendHint({ harness, chat, chatKey: TEST_CHAT_KEY, documentId: TEST_CHAT_KEY })).toBe(outcome)
    switch (outcome) {
      case 'sent':
        await arrival
        expect(providerRequests).toHaveLength(2)
        await vi.waitFor(() => expect(chat.status).toBe('ready'))
        break
      case 'dropped':
        expect(chat.status).toBe('ready')
        break
      default:
        outcome satisfies never
    }
  })
})

describe(createTurnController.name, () => {
  it('remembers no more conversations than the history store keeps', () => {
    const turns = createTurnController()
    const chatKeys = Array.from({ length: MAX_TRACKED_CONVERSATIONS + 10 }, (_, index) => `form-${index}|en`)
    for (const chatKey of chatKeys) {
      turns.start({ destination: { kind: 'hosted' }, form: TEST_FORM, chatKey, documentId: chatKey })
    }
    expect(turns.lastTurn(chatKeys[0] ?? '')).toBeNull()
    expect(turns.lastTurn(chatKeys.at(-1) ?? '')).not.toBeNull()
  })
})

describe(resolveChatDestination.name, () => {
  it('resolves nowhere on a BYOK-only server without a configured provider', () => {
    expect(
      resolveChatDestination({
        chat: resolveChat({ vault: EMPTY_VAULT, demoGate: { kind: 'byok' } }),
        isVaultLoading: false,
      }),
    ).toBeNull()
  })
})

// Claude's stream can end inside the text after a complete call, which leaves that text
// marked as streaming for good.
it('continues past text the provider never closed once its call reported', () => {
  const turns = createTurnController()
  turns.start({ destination: { kind: 'hosted' }, form: TEST_FORM, chatKey: TEST_CHAT_KEY, documentId: 'a' })
  const reply: UIMessage = {
    id: 'reply',
    role: 'assistant',
    parts: [
      { type: 'step-start' },
      {
        type: `tool-${CALLS.toolName}`,
        toolCallId: 'call_1',
        state: 'output-available',
        input: JSON.parse(CALLS.valid),
        output: {},
      },
      { type: 'text', text: 'Your PDF', state: 'streaming' },
    ],
  }
  expect(continueWithinLiveTurn({ turns, chatKey: TEST_CHAT_KEY })({ messages: [reply] })).toBe(true)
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

  it('runs a complete call and waits for the visitor when the connection drops during the text after it', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY, holdCalls: true })
    replies.push('build_call_then_dropped_text', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    expect(chat.error).toBeDefined()
    expect(harness.executed).toEqual([CALLS.toolName])
    await harness.pendingReports[0]?.()
    await settle(300)
    expect(harness.turns.current()).toBeNull()
    expect(providerRequests).toHaveLength(1)
  })

  it('settles a call cut mid-arguments as interrupted and ends the turn', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push('truncated_build_call_then_eof', 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Create an invoice' })
    const cutCall = chat.messages.at(-1)?.parts.find((part) => isToolUIPart(part))
    expect(cutCall).toMatchObject({ state: 'output-error', input: {}, errorText: REPLY_INTERRUPTED })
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
    replies.push('tool_call', 'slow_text')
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
    turns.start({
      destination: { kind: 'byok', config },
      form: TEST_FORM,
      chatKey: TEST_CHAT_KEY,
      documentId: TEST_CHAT_KEY,
    })
    await chat.sendMessage({ text: 'Create an invoice' })
  }
  expect(chat.error).toBeUndefined()
  expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({ type: 'text', text: 'Done.' })
})

describe.runIf(creating)('the build budget of a reply', () => {
  it('refuses the build past the budget and lets the model close the reply', async () => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push(...Array.from({ length: BUILD_BUDGET + 1 }, (): ProviderReply => 'tool_call'), 'slow_text')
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
      ...Array.from({ length: BUILD_BUDGET + 1 }, (): ProviderReply => 'tool_call'),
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
  replies.push('superseded_source_call', 'tool_call', 'slow_text')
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
    ['argumentless_call_then_eof', REPLY_INTERRUPTED],
    ['argumentless_call_at_output_limit', REPLY_CUT_OFF],
    ['argumentless_call', REPLY_INTERRUPTED],
    ['argumentless_call_with_stop', REPLY_INTERRUPTED],
    ['argumentless_call_at_content_filter', REPLY_INTERRUPTED],
  ] satisfies [
    ProviderReply,
    string,
  ][])('never runs and ends the turn (%s)', async (providerReply, errorText) => {
    const harness = createHarness()
    const chat = harness.createChat({ chatKey: TEST_CHAT_KEY })
    replies.push(providerReply, 'slow_text')
    harness.startTurn(TEST_CHAT_KEY)
    await chat.sendMessage({ text: 'Clear the form' })
    await settle(300)
    expect(harness.executed).toEqual([])
    expect(chat.messages.at(-1)?.parts.find((part) => isToolUIPart(part))).toMatchObject({
      state: 'output-error',
      errorText,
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
    errorText: REPLY_INTERRUPTED,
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
    input: {},
  })
  expect(providerRequests).toHaveLength(2)
})
