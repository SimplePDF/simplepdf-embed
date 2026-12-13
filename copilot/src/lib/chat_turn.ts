import { Chat } from '@ai-sdk/react'
import { type ChatTransport, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai'
import type { DemoGate } from '../server/demo/loader_helpers'
import type { ChatMode } from '../server/tools'
import type { ServerErrorBody } from './api_envelope'
import type { ByokConfig, ByokProviderId, CredentialKey } from './byok'
import { credentialKey } from './byok'
import { runByokStream } from './byok/transport'
import { DEMO_MODELS } from './demo/demo_model'
import { type FormId, getChatMode } from './demo/forms'

// Where a turn's requests go: the provider the visitor configured in this browser,
// or the hosted Copilot server (/api/chat).
export type ChatDestination = { kind: 'byok'; config: ByokConfig } | { kind: 'hosted' }

// What a destination means for the requests sent to it, decided in one place.
export const describeDestination = ({
  destination,
  demoGate,
}: {
  destination: ChatDestination
  demoGate: DemoGate
}): { provider: ByokProviderId | null; browserDirect: boolean } => {
  switch (destination.kind) {
    case 'byok':
      return { provider: destination.config.provider, browserDirect: true }
    case 'hosted':
      switch (demoGate.kind) {
        case 'demo':
          return { provider: DEMO_MODELS[demoGate.model].provider, browserDirect: false }
        case 'byok':
          return { provider: null, browserDirect: false }
        default:
          demoGate satisfies never
          return { provider: null, browserDirect: false }
      }
    default:
      destination satisfies never
      return { provider: null, browserDirect: false }
  }
}

// One visitor message and every request and tool call it leads to, in one chat
// (one editor and conversation). The turn is the only owner of automatic
// continuation: once it ends (Stop, an editor or conversation switch, unmount, a
// change of its credential), nothing it started runs, reports back or sends
// again, and a later turn never inherits its destination.
export type ChatTurn = {
  destination: ChatDestination
  form: FormId
  chatKey: string
}

export type TurnController = {
  start: (turn: ChatTurn) => ChatTurn
  end: () => void
  current: () => ChatTurn | null
}

export const createTurnController = (): TurnController => {
  const state: { live: ChatTurn | null } = { live: null }
  return {
    start: (turn) => {
      const started: ChatTurn = { ...turn }
      state.live = started
      return started
    },
    end: () => {
      state.live = null
    },
    current: () => state.live,
  }
}

// The sendAutomaticallyWhen of the chat identified by chatKey: it sends the next
// step only while a turn of that very chat is live, so a stopped turn, another
// chat's late completion or a restored history never sends on its own. Every
// call of the last step counts, including those the SDK itself rejected (invalid
// arguments): their error goes back to the model like any result.
export const continueWithinLiveTurn =
  ({ turns, chatKey }: { turns: TurnController; chatKey: string }) =>
  ({ messages }: { messages: UIMessage[] }): boolean => {
    const turn = turns.current()
    return (
      turn !== null && turn.chatKey === chatKey && lastAssistantMessageIsCompleteWithToolCalls({ messages })
    )
  }

export type ToolCallReport = { kind: 'output'; output: unknown } | { kind: 'error'; errorText: string }

export type ExecuteToolCall = (call: {
  toolName: string
  toolCallId: string
  input: unknown
  mode: ChatMode
  isStillLive: () => boolean
  report: (result: ToolCallReport) => Promise<void>
}) => void

// The SDK chat of one conversation, wired to the turn controller: a tool call
// runs only for the live turn of this chat and reports back only while that turn
// lives, and automatic continuation follows continueWithinLiveTurn.
export const createSessionChat = ({
  chatKey,
  messages,
  transport,
  turns,
  executeToolCall,
  onError,
}: {
  chatKey: string
  messages: UIMessage[]
  transport: ChatTransport<UIMessage>
  turns: TurnController
  executeToolCall: ExecuteToolCall
  onError: (error: Error) => void
}): Chat<UIMessage> => {
  const chat: Chat<UIMessage> = new Chat<UIMessage>({
    id: chatKey,
    messages,
    transport,
    sendAutomaticallyWhen: continueWithinLiveTurn({ turns, chatKey }),
    onError,
    onToolCall: ({ toolCall }) => {
      if (toolCall.dynamic) {
        return
      }
      const turn = turns.current()
      if (turn === null || turn.chatKey !== chatKey) {
        return
      }
      const isStillLive = (): boolean => turns.current() === turn
      const { toolName, toolCallId } = toolCall
      executeToolCall({
        toolName,
        toolCallId,
        input: toolCall.input,
        mode: getChatMode(turn.form),
        isStillLive,
        report: async (result) => {
          if (!isStillLive()) {
            return
          }
          switch (result.kind) {
            case 'output':
              await chat.addToolOutput({ tool: toolName, toolCallId, output: result.output })
              return
            case 'error':
              await chat.addToolOutput({
                tool: toolName,
                toolCallId,
                state: 'output-error',
                errorText: result.errorText,
              })
              return
            default:
              result satisfies never
          }
        },
      })
    },
  })
  return chat
}

// A field the visitor added gets a hint message only within the live turn of the
// same chat, or to start a conversation that has no history yet: an automatic
// message never carries existing history to a destination the visitor did not
// send it to (after Stop, a switch or a credential change, it is dropped).
export const routeFieldHint = ({
  turn,
  chatKey,
  hasHistory,
}: {
  turn: ChatTurn | null
  chatKey: string
  hasHistory: boolean
}): 'ride_live_turn' | 'start_turn' | 'drop' => {
  if (turn !== null && turn.chatKey === chatKey) {
    return 'ride_live_turn'
  }
  return hasHistory ? 'drop' : 'start_turn'
}

export type CredentialChange = { kind: 'apply'; config: ByokConfig } | { kind: 'forget'; key: CredentialKey }

// A credential change ends the live turn only when it changes where the turn's
// requests would go: replacing or forgetting its own credential, or switching a
// hosted turn to a configured provider. Forgetting another saved credential
// leaves it running.
export const credentialChangeEndsTurn = ({
  turn,
  change,
}: {
  turn: ChatTurn | null
  change: CredentialChange
}): boolean => {
  if (turn === null) {
    return false
  }
  const { destination } = turn
  switch (destination.kind) {
    case 'byok':
      switch (change.kind) {
        case 'apply':
          return JSON.stringify(change.config) !== JSON.stringify(destination.config)
        case 'forget':
          return change.key === credentialKey(destination.config)
        default:
          change satisfies never
          return true
      }
    case 'hosted':
      switch (change.kind) {
        case 'apply':
          return true
        case 'forget':
          return false
        default:
          change satisfies never
          return true
      }
    default:
      destination satisfies never
      return true
  }
}

const refuse = (message: string): Promise<Response> =>
  Promise.resolve(
    Response.json({ error: 'bad_request', message } satisfies ServerErrorBody, {
      status: 400,
    }),
  )

// The transport's fetch: a request goes to the live turn's destination, never to
// whatever is configured by the time it leaves, and without a live turn it is
// refused rather than sent anywhere.
export const fetchForLiveTurn =
  ({
    turns,
    fetchHosted,
  }: {
    turns: TurnController
    fetchHosted: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  }) =>
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const turn = turns.current()
    if (turn === null) {
      return refuse('No live turn')
    }
    const { destination } = turn
    switch (destination.kind) {
      case 'byok':
        return runByokStream({ config: destination.config, init })
      case 'hosted':
        return fetchHosted(input, init)
      default:
        destination satisfies never
        return refuse('Unknown destination')
    }
  }
