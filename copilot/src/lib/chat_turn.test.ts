import { createServer, type Server, type ServerResponse } from 'node:http'
import { Chat } from '@ai-sdk/react'
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ByokConfig } from './byok'
import {
  continueWithinLiveTurn,
  createTurnController,
  fetchForLiveTurn,
  type TurnController,
} from './chat_turn'
import { settleAbandonedToolCalls } from './tools/tool_call_state'

// The real AI SDK Chat and transport against a local OpenAI-compatible provider:
// which requests leave the browser across Stop, abandonment and credential
// changes is only observable at the provider.
type ProviderReply = 'tool_call' | 'slow_text' | 'streaming_arguments'

const providerRequests: string[] = []
const fetchAttempts: string[] = []
const replies: ProviderReply[] = []
const arrivals: Array<() => void> = []

const chunk = (delta: unknown, finishReason: string | null = null): string =>
  `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'local', choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`

const toolCallChunk = (argumentsText: string): string =>
  chunk({
    role: 'assistant',
    tool_calls: [
      { index: 0, id: 'call_1', type: 'function', function: { name: 'buildPdf', arguments: argumentsText } },
    ],
  })

const reply = (kind: ProviderReply, response: ServerResponse): void => {
  switch (kind) {
    case 'tool_call':
      response.end(
        `${toolCallChunk('{"action":"build","code":"= Hi"}')}${chunk({}, 'tool_calls')}data: [DONE]\n\n`,
      )
      return
    case 'slow_text':
      response.write(chunk({ role: 'assistant', content: 'Your ' }))
      setTimeout(() => response.end(`${chunk({ content: 'PDF is ready.' }, 'stop')}data: [DONE]\n\n`), 300)
      return
    case 'streaming_arguments':
      response.write(toolCallChunk('{"action":"build","code":"= Inv'))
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
  fetchAttempts.length = 0
  replies.length = 0
  arrivals.length = 0
})

const settle = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const nextArrival = (): Promise<void> => new Promise((resolve) => arrivals.push(resolve))

const createChat = ({
  turns,
  sendAutomaticallyWhen,
  onBuild,
  hostedRequests,
}: {
  turns: TurnController
  sendAutomaticallyWhen: (options: { messages: UIMessage[] }) => boolean
  onBuild: (report: () => void) => void
  hostedRequests: string[]
}): Chat<UIMessage> => {
  const chat: Chat<UIMessage> = new Chat<UIMessage>({
    transport: new DefaultChatTransport({
      api: '/api/chat',
      body: { form: 'create', language_label: 'English' },
      fetch: (input, init) => {
        fetchAttempts.push(String(input))
        return fetchForLiveTurn({
          turns,
          fetchHosted: (hostedInput) => {
            hostedRequests.push(String(hostedInput))
            return Promise.resolve(new Response('{}', { status: 500 }))
          },
        })(input, init)
      },
    }),
    sendAutomaticallyWhen,
    onToolCall: ({ toolCall }) => {
      const turn = turns.current()
      if (turn === null) {
        return
      }
      turn.toolCallIds.add(toolCall.toolCallId)
      onBuild(() => {
        if (turns.current() !== turn) {
          return
        }
        void chat.addToolOutput({
          tool: 'buildPdf',
          toolCallId: toolCall.toolCallId,
          output: { status: 'succeeded' },
        })
      })
    },
  })
  return chat
}

const startTurn = (turns: TurnController): void => {
  turns.start({ destination: { kind: 'byok', config: providerConfig() }, form: 'create' })
}

describe('a stopped turn never sends again', () => {
  // The SDK evaluates sendAutomaticallyWhen after an aborted BYOK stream that
  // ended cleanly, and a settled call counts as complete.
  it('reproduces the SDK sending again after Stop when its own completeness check gates continuation', async () => {
    const turns = createTurnController()
    const chat = createChat({
      turns,
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
      onBuild: (report) => report(),
      hostedRequests: [],
    })
    replies.push('tool_call', 'slow_text', 'slow_text')
    startTurn(turns)
    const continuation = nextArrival().then(nextArrival)
    void chat.sendMessage({ text: 'Create an invoice' })
    await continuation
    void chat.stop()
    await settle(800)
    expect(providerRequests.length).toBeGreaterThan(2)
  })

  it('sends nothing after Stop during the continuation that follows a build', async () => {
    const turns = createTurnController()
    const chat = createChat({
      turns,
      sendAutomaticallyWhen: continueWithinLiveTurn(turns),
      onBuild: (report) => report(),
      hostedRequests: [],
    })
    replies.push('tool_call', 'slow_text', 'slow_text')
    startTurn(turns)
    const continuation = nextArrival().then(nextArrival)
    void chat.sendMessage({ text: 'Create an invoice' })
    await continuation
    turns.end()
    void chat.stop()
    await settle(800)
    expect(providerRequests).toHaveLength(2)
    expect(fetchAttempts).toHaveLength(2)
  })

  it('drops a call still streaming its arguments when stopped', async () => {
    const turns = createTurnController()
    const chat = createChat({
      turns,
      sendAutomaticallyWhen: continueWithinLiveTurn(turns),
      onBuild: (report) => report(),
      hostedRequests: [],
    })
    replies.push('streaming_arguments')
    startTurn(turns)
    const arrival = nextArrival()
    void chat.sendMessage({ text: 'Create an invoice' })
    await arrival
    await settle(100)
    turns.end()
    await chat.stop()
    await settle(100)
    chat.messages = settleAbandonedToolCalls(chat.messages, { reason: 'Cancelled' })
    const toolParts = chat.messages.flatMap((message) =>
      message.parts.filter((part) => part.type === 'tool-buildPdf'),
    )
    expect(toolParts).toEqual([])
    expect(providerRequests).toHaveLength(1)
    expect(fetchAttempts).toHaveLength(1)
  })

  it('discards a build that finishes after Stop, and does not continue', async () => {
    const turns = createTurnController()
    const pending: Array<() => void> = []
    const chat = createChat({
      turns,
      sendAutomaticallyWhen: continueWithinLiveTurn(turns),
      onBuild: (report) => pending.push(report),
      hostedRequests: [],
    })
    replies.push('tool_call', 'slow_text')
    startTurn(turns)
    void chat.sendMessage({ text: 'Create an invoice' })
    await settle(300)
    turns.end()
    await chat.stop()
    chat.messages = settleAbandonedToolCalls(chat.messages, { reason: 'Cancelled' })
    for (const report of pending) {
      report()
    }
    await settle(500)
    expect(providerRequests).toHaveLength(1)
    expect(fetchAttempts).toHaveLength(1)
    expect(chat.messages.at(-1)?.parts.at(-1)).toMatchObject({
      state: 'output-error',
      errorText: 'Cancelled',
    })
  })
})

describe('a restored or abandoned conversation never sends on its own', () => {
  // A late result of the previous editor's call landing in a restored history
  // used to submit that history, to whatever destination the new turn has.
  it('keeps a restored history still when a call of another turn reports into it', async () => {
    const turns = createTurnController()
    const chat = createChat({
      turns,
      sendAutomaticallyWhen: continueWithinLiveTurn(turns),
      onBuild: (report) => report(),
      hostedRequests: [],
    })
    chat.messages = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Create an invoice' }] },
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          { type: 'step-start' },
          {
            type: 'tool-buildPdf',
            toolCallId: 'call_old',
            state: 'input-available',
            input: { code: '= Hi' },
          },
        ],
      },
    ]
    startTurn(turns)
    await chat.addToolOutput({ tool: 'buildPdf', toolCallId: 'call_old', output: { status: 'succeeded' } })
    await settle(500)
    expect(providerRequests).toHaveLength(0)
    expect(fetchAttempts).toHaveLength(0)
  })
})

describe('credential changes during a pending build', () => {
  it('sends nothing anywhere once the credential change ended the turn (forget)', async () => {
    const turns = createTurnController()
    const pending: Array<() => void> = []
    const hostedRequests: string[] = []
    const chat = createChat({
      turns,
      sendAutomaticallyWhen: continueWithinLiveTurn(turns),
      onBuild: (report) => pending.push(report),
      hostedRequests,
    })
    replies.push('tool_call')
    startTurn(turns)
    void chat.sendMessage({ text: 'Create an invoice' })
    await settle(300)
    turns.end()
    for (const report of pending) {
      report()
    }
    await settle(500)
    expect(hostedRequests).toEqual([])
    expect(providerRequests).toHaveLength(1)
    expect(fetchAttempts).toHaveLength(1)
  })

  it('keeps the continuation on the turn destination, never the hosted server, whatever is configured later', async () => {
    const turns = createTurnController()
    const pending: Array<() => void> = []
    const hostedRequests: string[] = []
    const chat = createChat({
      turns,
      sendAutomaticallyWhen: continueWithinLiveTurn(turns),
      onBuild: (report) => pending.push(report),
      hostedRequests,
    })
    replies.push('tool_call', 'slow_text')
    startTurn(turns)
    void chat.sendMessage({ text: 'Create an invoice' })
    await settle(300)
    for (const report of pending) {
      report()
    }
    await settle(800)
    expect(hostedRequests).toEqual([])
    expect(providerRequests).toHaveLength(2)
    expect(fetchAttempts).toHaveLength(2)
  })
})
