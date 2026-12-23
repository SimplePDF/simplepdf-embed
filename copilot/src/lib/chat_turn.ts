import { Chat } from '@ai-sdk/react'
import {
  type ChatTransport,
  type FinishReason,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from 'ai'
import type { DemoGate } from '../routes/index'
import type { ChatMode } from '../server/tools'
import type { ServerErrorBody } from './api_envelope'
import type { ByokConfig, CredentialKey, ModelTarget } from './byok'
import { credentialKey } from './byok'
import { runByokStream } from './byok/transport'
import { DEMO_MODELS } from './demo/demo_model'
import { type FormId, getChatMode } from './demo/forms'
import { monitoring } from './monitoring'
import { withoutRejectedCallsOfOtherMode } from './tools/definitions'
import { hasOutstandingToolCalls, settleTruncatedToolCalls } from './tools/tool_call_state'
import {
  BUILD_BUDGET_SPENT,
  isBuildStart,
  refusedBuilds,
  SUPERSEDED_SOURCE_SENT,
  sendsSupersededSource,
} from './tools/tool_output'

// Where a turn's requests go: the provider the visitor configured in this browser,
// or the hosted Copilot server (/api/chat).
export type ChatDestination = { kind: 'byok'; config: ByokConfig } | { kind: 'hosted' }

// The one decision of where a new turn may go, for a visitor message and an
// automatic field hint alike: nowhere while the credential vault is still
// loading (its provider is not known yet) or when the deployment serves only
// visitors who bring their own provider.
export const resolveChatDestination = ({
  isVaultLoading,
  byokConfig,
  demoGate,
}: {
  isVaultLoading: boolean
  byokConfig: ByokConfig | null
  demoGate: DemoGate
}): ChatDestination | null => {
  if (isVaultLoading) {
    return null
  }
  if (byokConfig !== null) {
    return { kind: 'byok', config: byokConfig }
  }
  switch (demoGate.kind) {
    case 'demo':
      return { kind: 'hosted' }
    case 'byok':
      return null
    default:
      demoGate satisfies never
      return null
  }
}

const isSameDestination = (first: ChatDestination, second: ChatDestination): boolean => {
  switch (first.kind) {
    case 'byok':
      return second.kind === 'byok' && JSON.stringify(first.config) === JSON.stringify(second.config)
    case 'hosted':
      return second.kind === 'hosted'
    default:
      first satisfies never
      return false
  }
}

// What a destination means for the requests sent to it, decided in one place.
export const describeDestination = ({
  destination,
  demoGate,
}: {
  destination: ChatDestination
  demoGate: DemoGate
}): { target: ModelTarget | null; browserDirect: boolean } => {
  switch (destination.kind) {
    case 'byok':
      return {
        target: { provider: destination.config.provider, model: destination.config.model },
        browserDirect: true,
      }
    case 'hosted':
      switch (demoGate.kind) {
        case 'demo': {
          const { provider, modelId } = DEMO_MODELS[demoGate.model]
          return { target: { provider, model: modelId }, browserDirect: false }
        }
        case 'byok':
          return { target: null, browserDirect: false }
        default:
          demoGate satisfies never
          return { target: null, browserDirect: false }
      }
    default:
      destination satisfies never
      return { target: null, browserDirect: false }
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
  // Where the last turn of a chat went, live or ended.
  lastDestination: (chatKey: string) => ChatDestination | null
}

export const createTurnController = (): TurnController => {
  const state: { live: ChatTurn | null } = { live: null }
  const lastDestinations = new Map<string, ChatDestination>()
  return {
    start: (turn) => {
      const started: ChatTurn = { ...turn }
      state.live = started
      lastDestinations.set(started.chatKey, started.destination)
      return started
    },
    end: () => {
      state.live = null
    },
    current: () => state.live,
    lastDestination: (chatKey) => lastDestinations.get(chatKey) ?? null,
  }
}

// The SDK never continues past text still marked as streaming, which a dropped
// connection leaves behind for good.
const withFinishedText = (message: UIMessage): UIMessage => ({
  ...message,
  parts: message.parts.map((part) => (part.type === 'text' ? { ...part, state: 'done' } : part)),
})

// The sendAutomaticallyWhen of the chat identified by chatKey: it sends the next
// step only while a turn of that very chat is live, so a stopped turn, another
// chat's late completion or a restored history never sends on its own. It judges
// the history the next request carries: a call the SDK rejected for invalid
// arguments goes back to the model with its error like any result, while a
// rejected call of the other mode's tools is dropped from it, so a step made only
// of those would resend the same history and get the same answer.
export const continueWithinLiveTurn =
  ({ turns, chatKey }: { turns: TurnController; chatKey: string }) =>
  ({ messages }: { messages: UIMessage[] }): boolean => {
    const turn = turns.current()
    if (turn === null || turn.chatKey !== chatKey) {
      return false
    }
    const nextRequestMessages = withoutRejectedCallsOfOtherMode(messages, { mode: getChatMode(turn.form) })
    return lastAssistantMessageIsCompleteWithToolCalls({
      messages: nextRequestMessages.slice(-1).map(withFinishedText),
    })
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
const reachedOutputLimit = (finishReason: FinishReason | undefined): boolean => {
  switch (finishReason) {
    case 'length':
      return true
    case 'stop':
    case 'content-filter':
    case 'tool-calls':
    case 'error':
    case 'interrupted':
    case 'other':
    case undefined:
      return false
    default:
      finishReason satisfies never
      return false
  }
}

export const REPLY_TIMEOUT = 'Not run: the reply timed out before the call was complete.'
export const REPLY_CUT_OFF =
  'Not run: the reply reached its output limit before this call was complete. Do the work in smaller steps.'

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
  const buildsByTurn = new WeakMap<ChatTurn, number>()
  const chat: Chat<UIMessage> = new Chat<UIMessage>({
    id: chatKey,
    messages,
    transport,
    // A model that builds again after its refusal gets no further request; the calls
    // already in its reply still settle.
    sendAutomaticallyWhen: (options) => {
      const turn = turns.current()
      const refusedTwice = turn !== null && refusedBuilds(buildsByTurn.get(turn) ?? 0) > 1
      return !refusedTwice && continueWithinLiveTurn({ turns, chatKey })(options)
    },
    onError,
    // Runs before the SDK decides whether to continue: a reply the output limit
    // cut off ends the turn unless the editor still runs a complete call of it.
    onFinish: ({ message, messages: finishedMessages, isAbort, isError, finishReason }) => {
      if (isAbort) {
        return
      }
      const turn = turns.current()
      // The hosted SDK stream ends with an abort chunk on timeout. The browser
      // reports a clean end without a finish reason, distinct from a local Stop.
      const timedOut =
        !isError &&
        finishReason === undefined &&
        turn?.destination.kind === 'hosted' &&
        getChatMode(turn.form) === 'create'
      const cutAtOutputLimit = reachedOutputLimit(finishReason)
      const settled = settleTruncatedToolCalls(finishedMessages, {
        reason: isError
          ? 'Not run: the stream failed before the call was complete.'
          : timedOut
            ? REPLY_TIMEOUT
            : REPLY_CUT_OFF,
      })
      const wasCutOff = timedOut || cutAtOutputLimit || settled.truncatedToolNames.length > 0
      if (!wasCutOff) {
        return
      }
      monitoring.warn('chat.reply_cut_off', { tool_names: settled.truncatedToolNames })
      if (turn?.chatKey === chatKey && !hasOutstandingToolCalls(settled.messages)) {
        turns.end()
        // A thinking model can exhaust its entire reply on reasoning, with
        // no tool error or visible text. Keep this out of the model's text.
        const last = settled.messages.at(-1)
        if (!isError && getChatMode(turn.form) === 'create') {
          // The SDK omits empty replies from history but still supplies the response here.
          const metadata = timedOut ? REPLY_TIMEOUT : REPLY_CUT_OFF
          chat.messages =
            last?.role === 'assistant'
              ? [...settled.messages.slice(0, -1), { ...last, metadata }]
              : [...settled.messages, { ...message, metadata }]
          return
        }
      }
      if (settled.messages !== finishedMessages) {
        chat.messages = settled.messages
      }
    },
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
      const isBuild = isBuildStart({ toolName, input: toolCall.input })
      const builds = (buildsByTurn.get(turn) ?? 0) + (isBuild ? 1 : 0)
      buildsByTurn.set(turn, builds)
      const refusals = refusedBuilds(builds)
      if (isBuild && refusals > 0) {
        monitoring.warn('chat.build_budget_spent', { refusals })
        void chat.addToolOutput({
          tool: toolName,
          toolCallId,
          state: 'output-error',
          errorText: BUILD_BUDGET_SPENT,
        })
        return
      }
      if (isBuild && sendsSupersededSource(toolCall.input)) {
        monitoring.warn('chat.superseded_source_sent', { builds })
        void chat.addToolOutput({
          tool: toolName,
          toolCallId,
          state: 'output-error',
          errorText: SUPERSEDED_SOURCE_SENT,
        })
        return
      }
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

// A field the visitor added gets a hint message within the live turn of the same
// chat, or starts a turn where the visitor's own messages could go right now: a
// conversation without history, or one whose last turn went to this very
// destination. An automatic message never carries existing history to a
// destination the visitor did not send it to (after a credential change it is
// dropped), and never leaves while no destination can be resolved.
type FieldHintRoute =
  | { kind: 'ride_live_turn' }
  | { kind: 'start_turn'; destination: ChatDestination }
  | { kind: 'drop' }

const routeFieldHint = ({
  turns,
  chatKey,
  destination,
  hasHistory,
}: {
  turns: TurnController
  chatKey: string
  destination: ChatDestination | null
  hasHistory: boolean
}): FieldHintRoute => {
  if (turns.current()?.chatKey === chatKey) {
    return { kind: 'ride_live_turn' }
  }
  if (destination === null) {
    return { kind: 'drop' }
  }
  if (!hasHistory) {
    return { kind: 'start_turn', destination }
  }
  const lastDestination = turns.lastDestination(chatKey)
  const isVisitorsDestination = lastDestination !== null && isSameDestination(lastDestination, destination)
  return isVisitorsDestination ? { kind: 'start_turn', destination } : { kind: 'drop' }
}

// Sends the hint message of a field the visitor added, along routeFieldHint.
export const sendFieldHint = ({
  turns,
  chat,
  chatKey,
  form,
  destination,
  message,
}: {
  turns: TurnController
  chat: Chat<UIMessage>
  chatKey: string
  form: FormId
  destination: ChatDestination | null
  message: { text: string; metadata: unknown }
}): 'sent' | 'dropped' => {
  const route = routeFieldHint({ turns, chatKey, destination, hasHistory: chat.messages.length > 0 })
  switch (route.kind) {
    case 'ride_live_turn':
      break
    case 'start_turn':
      turns.start({ destination: route.destination, form, chatKey })
      break
    case 'drop':
      return 'dropped'
    default:
      route satisfies never
      return 'dropped'
  }
  void chat.sendMessage(message)
  return 'sent'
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
  switch (change.kind) {
    case 'apply':
      return !isSameDestination(destination, { kind: 'byok', config: change.config })
    case 'forget':
      switch (destination.kind) {
        case 'byok':
          return change.key === credentialKey(destination.config)
        case 'hosted':
          return false
        default:
          destination satisfies never
          return true
      }
    default:
      change satisfies never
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
