import {
  type ChatTransport,
  createIdGenerator,
  DefaultChatTransport,
  type FinishReason,
  isToolUIPart,
  type UIMessage,
  type UIMessageChunk,
} from 'ai'
import type { DemoGate } from '../routes/index'
import type { ChatRequestBody } from './api_envelope'
import { describeDestination, fetchForLiveTurn, type TurnController } from './chat_turn'
import { type FormId, getChatMode } from './demo/forms'
import { toolResultCapabilities, withoutRejectedCallsOfOtherMode } from './tools/definitions'
import { prepareBuildHistory } from './tools/tool_output'

export const createChatTransport = ({
  turns,
  getLanguageLabel,
  getForm,
  getDemoGate,
  fetchHosted,
}: {
  turns: TurnController
  getLanguageLabel: () => string
  getForm: () => FormId
  getDemoGate: () => DemoGate
  fetchHosted: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
}): ChatTransport<UIMessage> => {
  const http = new DefaultChatTransport({
    api: '/api/chat',
    prepareSendMessagesRequest: ({ messages, trigger, messageId }) => {
      const turn = turns.current()
      const form = turn?.form ?? getForm()
      const mode = getChatMode(form)
      const history = withoutRejectedCallsOfOtherMode(messages, { mode })
      const envelope = { language_label: getLanguageLabel(), form, trigger, messageId }
      const described = (() => {
        switch (mode) {
          case 'fill':
            return null
          case 'create':
            return turn && describeDestination({ destination: turn.destination, demoGate: getDemoGate() })
          default:
            return mode satisfies never
        }
      })()
      const body: ChatRequestBody = {
        ...envelope,
        messages: prepareBuildHistory(history, {
          ...toolResultCapabilities(described?.target ?? null),
          hostedEnvelope: described && !described.browserDirect ? envelope : undefined,
        }),
      }
      return { body }
    },
    // The hosted route's demo entitlement is config-gated server-side (no
    // `?share=` token rides on the request).
    fetch: fetchForLiveTurn({ turns, fetchHosted }),
  })
  return {
    sendMessages: async (options) =>
      (await http.sendMessages(options)).pipeThrough(normalizeReplyStream({ messages: options.messages })),
    reconnectToStream: (options) => http.reconnectToStream(options),
  }
}

// A stream that ends without a finish reason reads as `interrupted`, after which the SDK
// stops. The calls it carried still need the next step, as after `other`.
const normalizedFinish = (finishReason: FinishReason | undefined): FinishReason | undefined => {
  switch (finishReason) {
    case 'interrupted':
      return 'other'
    case 'error':
    case 'content-filter':
    case 'length':
    case 'stop':
    case 'tool-calls':
    case 'other':
    case undefined:
      return finishReason
    default:
      return finishReason satisfies never
  }
}

// addToolOutput settles the first call with a given id. Some OpenAI-compatible servers
// reuse ids across turns, so a new call with a known id gets a fresh one.
// CF: https://github.com/vllm-project/vllm/issues/50295
const normalizeReplyStream = ({
  messages,
}: {
  messages: UIMessage[]
}): TransformStream<UIMessageChunk, UIMessageChunk> => {
  const usedIds = new Set(
    messages.flatMap((message) =>
      message.parts.flatMap((part) => (isToolUIPart(part) ? [part.toolCallId] : [])),
    ),
  )
  const aliases = new Map<string, string>()
  const generateId = createIdGenerator({ size: 9 })
  const freshId = (): string => {
    const id = generateId()
    return usedIds.has(id) ? freshId() : id
  }
  const aliasOf = (toolCallId: string): string => {
    const known = aliases.get(toolCallId)
    if (known !== undefined) return known
    const alias = usedIds.has(toolCallId) ? freshId() : toolCallId
    usedIds.add(alias)
    aliases.set(toolCallId, alias)
    return alias
  }
  return new TransformStream({
    transform: (chunk, controller) => {
      // Provider bookkeeping that nothing reads: kept in the history, the Mistral adapter refuses it.
      if (chunk.type === 'custom') return
      const aliased = 'toolCallId' in chunk ? { ...chunk, toolCallId: aliasOf(chunk.toolCallId) } : chunk
      controller.enqueue(
        aliased.type === 'finish'
          ? { ...aliased, finishReason: normalizedFinish(aliased.finishReason) }
          : aliased,
      )
    },
  })
}
