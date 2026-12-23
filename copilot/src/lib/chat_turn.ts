import { Chat } from '@ai-sdk/react'
import {
  type ChatTransport,
  type FinishReason,
  isToolUIPart,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from 'ai'
import type { DemoGate } from '../routes/index'
import type { ChatMode } from '../server/tools'
import type { ServerErrorBody } from './api_envelope'
import type { ByokConfig, CredentialKey, ModelTarget } from './byok'
import { credentialKey, isSameCredential } from './byok'
import { runByokStream } from './byok/transport'
import { DEMO_MODELS } from './demo/demo_model'
import { type FormId, getChatMode } from './demo/forms'
import { monitoring } from './monitoring'
import { withoutRejectedCallsOfOtherMode } from './tools/definitions'
import { hasOutstandingToolCalls, settleUnrunnableToolCalls } from './tools/tool_call_state'
import {
  BUILD_BUDGET_SPENT,
  isBuildStart,
  refusedBuilds,
  SUPERSEDED_SOURCE_SENT,
  sendsSupersededSource,
} from './tools/tool_output'
import type { ChatResolution } from './voice/resolve_capability'

// Where a turn's requests go: the provider the visitor configured in this browser,
// or the hosted Copilot server (/api/chat).
export type ChatDestination = { kind: 'byok'; config: ByokConfig } | { kind: 'hosted' }

// The one decision of where a new turn may go, for a visitor message and an
// automatic field hint alike, from resolveChat's capability: nowhere while the
// credential vault is still loading (its provider is not known yet) or when no
// provider serves this deployment.
export const resolveChatDestination = ({
  chat,
  isVaultLoading,
}: {
  chat: ChatResolution
  isVaultLoading: boolean
}): ChatDestination | null => {
  if (isVaultLoading) {
    return null
  }
  switch (chat.kind) {
    case 'byok':
      return { kind: 'byok', config: chat.config }
    case 'demo':
      return { kind: 'hosted' }
    case 'none':
      return null
    default:
      chat satisfies never
      return null
  }
}

// A destination without its credential: what a chat keeps of where its last
// turn went once that turn has ended.
type DestinationIdentity = { kind: 'byok'; credential: CredentialKey } | { kind: 'hosted' }

const identityOf = (destination: ChatDestination): DestinationIdentity => {
  switch (destination.kind) {
    case 'byok':
      return { kind: 'byok', credential: credentialKey(destination.config) }
    case 'hosted':
      return { kind: 'hosted' }
    default:
      destination satisfies never
      return { kind: 'hosted' }
  }
}

const credentialOf = (identity: DestinationIdentity): CredentialKey | null => {
  switch (identity.kind) {
    case 'byok':
      return identity.credential
    case 'hosted':
      return null
    default:
      identity satisfies never
      return null
  }
}

const isSameIdentity = (first: DestinationIdentity, second: DestinationIdentity): boolean =>
  first.kind === second.kind && credentialOf(first) === credentialOf(second)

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

// How many conversations the browser keeps, with what each one may reuse.
export const MAX_TRACKED_CONVERSATIONS = 50

// Map iteration order is insertion order, so delete-then-set moves the key to
// the end, a poor-man's LRU: the oldest conversation goes past the cap.
export const rememberConversation = <TValue>(
  conversations: Map<string, TValue>,
  { chatKey, value }: { chatKey: string; value: TValue },
): void => {
  conversations.delete(chatKey)
  conversations.set(chatKey, value)
  if (conversations.size > MAX_TRACKED_CONVERSATIONS) {
    const oldest = conversations.keys().next().value
    if (oldest !== undefined) {
      conversations.delete(oldest)
    }
  }
}

// One visitor message and every request and tool call it leads to, in one chat
// (one editor and conversation) about one document: a bundled form or a ?url=
// document is the same document on every visit, a file the visitor uploads only
// for the editor that opened it. The turn is the only owner of automatic
// continuation: once it ends (Stop, an editor or conversation switch, unmount, a
// change of its credential), nothing it started runs, reports back or sends
// again, and a later turn never inherits its destination.
export type ChatTurn = {
  destination: ChatDestination
  form: FormId
  chatKey: string
  documentId: string
}

type LastTurn = { destination: DestinationIdentity; documentId: string }

export type TurnController = {
  start: (turn: ChatTurn) => ChatTurn
  end: () => void
  current: () => ChatTurn | null
  // A reply cut off before its calls were complete: its other calls still run
  // and report, but the turn sends nothing more on its own.
  stopContinuing: () => void
  continues: () => boolean
  // Where the last turn of a chat went and for which document, live or ended.
  lastTurn: (chatKey: string) => LastTurn | null
  // No chat's last turn stands for this credential any more.
  revoke: (credential: CredentialKey) => void
}

export const createTurnController = (): TurnController => {
  const state: { live: { turn: ChatTurn; continues: boolean } | null } = { live: null }
  const lastTurns = new Map<string, LastTurn>()
  return {
    start: (turn) => {
      const started: ChatTurn = { ...turn }
      state.live = { turn: started, continues: true }
      rememberConversation(lastTurns, {
        chatKey: started.chatKey,
        value: { destination: identityOf(started.destination), documentId: started.documentId },
      })
      return started
    },
    end: () => {
      state.live = null
    },
    current: () => state.live?.turn ?? null,
    stopContinuing: () => {
      if (state.live !== null) state.live = { ...state.live, continues: false }
    },
    continues: () => state.live?.continues ?? false,
    lastTurn: (chatKey) => lastTurns.get(chatKey) ?? null,
    revoke: (credential) => {
      for (const [chatKey, lastTurn] of lastTurns) {
        if (credentialOf(lastTurn.destination) === credential) {
          lastTurns.delete(chatKey)
        }
      }
    },
  }
}

export const REPLY_TIMEOUT = 'Not run: the reply timed out before the call was complete.'
export const REPLY_CUT_OFF =
  'Not run: the reply reached its output limit before this call was complete. Do the work in smaller steps.'
export const REPLY_INTERRUPTED =
  'Not run: the reply ended before this call was complete. Do the work in smaller steps.'
export const REPLY_STREAM_FAILED = 'Not run: the stream failed before the call was complete.'
const MALFORMED_ARGUMENTS =
  'Not run: the arguments were not a complete JSON object. Send the complete call again.'

// How a reply ended: the provider's own normal end, an end it did not explain
// (some providers never send a finish reason), or a cut-off.
type ReplyEnd = 'finished' | 'unexplained' | 'stream_failed' | 'timed_out' | 'output_limit' | 'interrupted'

// When a reply that ended this way is reported as cut off: always (a limit can
// leave no call or visible text at all, and a provider stopping a reply on
// purpose leaves it unfinished), once it holds a call (a failed stream already
// has its error banner; only a PDF it left unfinished needs the notice), or only
// when one of its calls is left unfinished.
type CutOffReport = 'always' | 'with_calls' | 'when_unfinished'

// What each end means for the calls it left: the reason an unfinished call gets,
// when the reply is reported as cut off and the diagnostic it emits, whether a
// call the provider closed with partial arguments is unfinished too (after a
// normal end the model gets it back to correct it), and whether the turn stops
// sending on its own even when no call is unfinished.
const END_POLICIES = {
  finished: {
    reason: REPLY_INTERRUPTED,
    report: 'when_unfinished',
    event: 'chat.reply_interrupted',
    partialArgumentsUnfinished: false,
    endsTurn: false,
  },
  unexplained: {
    reason: REPLY_INTERRUPTED,
    report: 'when_unfinished',
    event: 'chat.reply_interrupted',
    partialArgumentsUnfinished: true,
    endsTurn: false,
  },
  interrupted: {
    reason: REPLY_INTERRUPTED,
    report: 'always',
    event: 'chat.reply_interrupted',
    partialArgumentsUnfinished: true,
    endsTurn: true,
  },
  output_limit: {
    reason: REPLY_CUT_OFF,
    report: 'always',
    event: 'chat.reply_cut_off',
    partialArgumentsUnfinished: true,
    endsTurn: true,
  },
  stream_failed: {
    reason: REPLY_STREAM_FAILED,
    report: 'with_calls',
    event: 'chat.reply_interrupted',
    partialArgumentsUnfinished: true,
    endsTurn: true,
  },
  timed_out: {
    reason: REPLY_TIMEOUT,
    report: 'always',
    event: 'chat.reply_cut_off',
    partialArgumentsUnfinished: true,
    endsTurn: true,
  },
} as const satisfies Record<
  ReplyEnd,
  {
    reason: string
    report: CutOffReport
    event: 'chat.reply_cut_off' | 'chat.reply_interrupted'
    partialArgumentsUnfinished: boolean
    endsTurn: boolean
  }
>

const reportsCutOff = (
  report: CutOffReport,
  { hasCalls, hasUnfinishedCalls }: { hasCalls: boolean; hasUnfinishedCalls: boolean },
): boolean => {
  switch (report) {
    case 'always':
      return true
    case 'with_calls':
      return hasCalls
    case 'when_unfinished':
      return hasUnfinishedCalls
    default:
      report satisfies never
      return hasUnfinishedCalls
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
// the reply as the next request carries it: a call the SDK rejected for invalid
// arguments goes back to the model with its error like any result, while a
// rejected call of the other mode's tools is dropped from it, so a step made only
// of those would resend the same history and get the same answer. A reply cut
// off before a call was complete waits for the visitor, whenever its other calls
// report back.
export const continueWithinLiveTurn =
  ({ turns, chatKey }: { turns: TurnController; chatKey: string }) =>
  ({ messages }: { messages: UIMessage[] }): boolean => {
    const turn = turns.current()
    if (turn === null || turn.chatKey !== chatKey || !turns.continues()) {
      return false
    }
    const reply = withoutRejectedCallsOfOtherMode(messages.slice(-1), { mode: getChatMode(turn.form) })
    return lastAssistantMessageIsCompleteWithToolCalls({ messages: reply.map(withFinishedText) })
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

// Only the provider's own length finish is its output limit. Any other end
// before a call was complete is reported without naming a cause.
const replyEnd = ({
  isError,
  timedOut,
  finishReason,
}: {
  isError: boolean
  timedOut: boolean
  finishReason: FinishReason | undefined
}): ReplyEnd => {
  if (isError) {
    return 'stream_failed'
  }
  if (timedOut) {
    return 'timed_out'
  }
  switch (finishReason) {
    case 'length':
      return 'output_limit'
    case 'stop':
    case 'tool-calls':
      return 'finished'
    case 'content-filter':
    case 'error':
      return 'interrupted'
    case 'interrupted':
    case 'other':
    case undefined:
      return 'unexplained'
    default:
      finishReason satisfies never
      return 'interrupted'
  }
}

// Create shows how its reply ended beside the PDF; Fill's trace shows the
// unfinished call itself.
const showsReplyNotice = (mode: ChatMode): boolean => {
  switch (mode) {
    case 'create':
      return true
    case 'fill':
      return false
    default:
      mode satisfies never
      return false
  }
}

// The hosted stream ends with an abort chunk on its deadline (both modes have
// one), which the browser reports as a clean end without a finish reason,
// distinct from Stop.
const reportsTimeoutAsCleanEnd = (destination: ChatDestination): boolean => {
  switch (destination.kind) {
    case 'hosted':
      return true
    case 'byok':
      return false
    default:
      destination satisfies never
      return false
  }
}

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
    // Runs before the SDK decides whether to continue: how the reply ended (the
    // output limit, an interruption, a stream failure, a timeout) decides whether
    // the turn stops; it ends outright unless the editor still runs a complete
    // call of it.
    onFinish: ({ message, messages: finishedMessages, isAbort, isError, finishReason }) => {
      if (isAbort) {
        return
      }
      const turn = turns.current()
      const timedOut =
        !isError && finishReason === undefined && turn !== null && reportsTimeoutAsCleanEnd(turn.destination)
      const policy = END_POLICIES[replyEnd({ isError, timedOut, finishReason })]
      const settled = settleUnrunnableToolCalls(finishedMessages, {
        truncatedReason: policy.reason,
        malformedReason: policy.partialArgumentsUnfinished ? policy.reason : MALFORMED_ARGUMENTS,
      })
      const unfinishedToolNames = policy.partialArgumentsUnfinished
        ? [...settled.truncatedToolNames, ...settled.malformedToolNames]
        : settled.truncatedToolNames
      const hasUnfinishedCalls = unfinishedToolNames.length > 0
      if (!policy.endsTurn && !hasUnfinishedCalls) {
        if (settled.messages !== finishedMessages) {
          chat.messages = settled.messages
        }
        return
      }
      const showsNotice = reportsCutOff(policy.report, {
        hasCalls: message.parts.some(isToolUIPart),
        hasUnfinishedCalls,
      })
      if (showsNotice) {
        switch (policy.event) {
          case 'chat.reply_cut_off':
            monitoring.warn('chat.reply_cut_off', { tool_names: unfinishedToolNames })
            break
          case 'chat.reply_interrupted':
            monitoring.warn('chat.reply_interrupted', {
              tool_names: unfinishedToolNames,
              finish_reason: finishReason ?? null,
            })
            break
          default:
            policy satisfies never
        }
      }
      if (turn?.chatKey === chatKey) {
        if (hasOutstandingToolCalls(settled.messages)) {
          turns.stopContinuing()
        } else {
          turns.end()
        }
        // A thinking model can exhaust its entire reply on reasoning, with
        // no tool error or visible text. Keep this out of the model's text.
        const last = settled.messages.at(-1)
        if (showsNotice && showsReplyNotice(getChatMode(turn.form))) {
          // The SDK omits empty replies from history but still supplies the response here.
          chat.messages =
            last?.role === 'assistant'
              ? [...settled.messages.slice(0, -1), { ...last, metadata: policy.reason }]
              : [...settled.messages, { ...message, metadata: policy.reason }]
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
              break
            case 'error':
              await chat.addToolOutput({
                tool: toolName,
                toolCallId,
                state: 'output-error',
                errorText: result.errorText,
              })
              break
            default:
              result satisfies never
          }
          const endsCutOffTurn =
            !turns.continues() && isStillLive() && !hasOutstandingToolCalls(chat.messages)
          if (endsCutOffTurn) {
            turns.end()
          }
        },
      })
    },
  })
  return chat
}

// A field the visitor added gets a hint message where the visitor's own messages
// could go right now: within the live turn of the same chat, in a conversation
// without history, or in one whose last turn went to this very destination for
// this very document. An automatic message never carries existing history to a
// destination or a document the visitor did not send it to (an inherited upload
// conversation waits for the visitor's own message), and never leaves while no
// destination can be resolved.
type FieldHintRoute =
  | { kind: 'ride_live_turn' }
  | { kind: 'start_turn'; destination: ChatDestination }
  | { kind: 'drop' }

const routeFieldHint = ({
  turns,
  chatKey,
  documentId,
  destination,
  hasHistory,
}: {
  turns: TurnController
  chatKey: string
  documentId: string
  destination: ChatDestination | null
  hasHistory: boolean
}): FieldHintRoute => {
  if (destination === null) {
    return { kind: 'drop' }
  }
  if (turns.current()?.chatKey === chatKey) {
    return { kind: 'ride_live_turn' }
  }
  if (!hasHistory) {
    return { kind: 'start_turn', destination }
  }
  // Stop ends the turn, not the conversation: hints keep reaching the same provider for the same document.
  const lastTurn = turns.lastTurn(chatKey)
  const continuesLastTurn =
    lastTurn !== null &&
    lastTurn.documentId === documentId &&
    isSameIdentity(lastTurn.destination, identityOf(destination))
  return continuesLastTurn ? { kind: 'start_turn', destination } : { kind: 'drop' }
}

type ChatMessage = NonNullable<Parameters<Chat<UIMessage>['sendMessage']>[0]>

export const sendFieldHint = ({
  turns,
  chat,
  chatKey,
  documentId,
  form,
  destination,
  message,
}: {
  turns: TurnController
  chat: Chat<UIMessage>
  chatKey: string
  documentId: string
  form: FormId
  destination: ChatDestination | null
  message: { text: string; metadata: unknown }
}): 'sent' | 'dropped' => {
  const route = routeFieldHint({
    turns,
    chatKey,
    documentId,
    destination,
    hasHistory: chat.messages.length > 0,
  })
  switch (route.kind) {
    case 'ride_live_turn':
      break
    case 'start_turn':
      turns.start({ destination: route.destination, form, chatKey, documentId })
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

export const sendVisitorMessage = ({
  turns,
  chat,
  chatKey,
  documentId,
  form,
  destination,
  message,
}: {
  turns: TurnController
  chat: Chat<UIMessage>
  chatKey: string
  documentId: string
  form: FormId
  destination: ChatDestination | null
  message: ChatMessage
}): 'sent' | 'dropped' => {
  if (destination === null) {
    return 'dropped'
  }
  turns.start({ destination, form, chatKey, documentId })
  void chat.sendMessage(message)
  return 'sent'
}

// `replaces` is what was saved under the applied credential's key, if anything.
export type CredentialChange =
  | { kind: 'apply'; config: ByokConfig; replaces: ByokConfig | null }
  | { kind: 'forget'; key: CredentialKey }

// The credential a change takes away: a forgotten one, or one an apply replaced
// with a different key, endpoint or instructions.
const revokedCredential = (change: CredentialChange): CredentialKey | null => {
  switch (change.kind) {
    case 'apply':
      return change.replaces !== null && !isSameCredential(change.replaces, change.config)
        ? credentialKey(change.config)
        : null
    case 'forget':
      return change.key
    default:
      change satisfies never
      return null
  }
}

// A credential change ends the live turn only when it changes where the turn's
// requests would go: replacing or forgetting its own credential, or switching a
// hosted turn to a configured provider. Forgetting another saved credential
// leaves it running.
const credentialChangeEndsTurn = ({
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
          return !isSameCredential(destination.config, change.config)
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

// The caller abandons the live turn when the change ends it.
export const changeCredential = ({
  turns,
  change,
}: {
  turns: TurnController
  change: CredentialChange
}): { endsLiveTurn: boolean } => {
  const revoked = revokedCredential(change)
  if (revoked !== null) {
    turns.revoke(revoked)
  }
  return { endsLiveTurn: credentialChangeEndsTurn({ turn: turns.current(), change }) }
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
