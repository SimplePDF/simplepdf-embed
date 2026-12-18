import {
  type ChatTransport,
  createIdGenerator,
  DefaultChatTransport,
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

// What the tool calls of a reply look like when its stream ends.
type CallsSeen = 'none' | 'complete' | 'unparsable'

const finishOfInterruptedReply = (calls: CallsSeen): 'length' | 'other' | null => {
  switch (calls) {
    case 'none':
      return null
    case 'complete':
      return 'other'
    case 'unparsable':
      return 'length'
    default:
      return calls satisfies never
  }
}

// AI SDK 7 changed two behaviors the chat relies on, both restored here, before the
// SDK reads the reply:
// - A stream that ends without a finish reason is `interrupted`, after which the SDK
//   never continues, even once a complete call has its result. A complete call reads
//   as an ordinary finish again, and a call cut mid-arguments as the output limit.
// - addToolOutput settles the first call with a given id. Some OpenAI-compatible
//   servers reuse ids across turns, so a new call with a known id gets a fresh one.
// UIMessageChunk includes `data-${string}`, which no switch case can list.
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
  const seen: { calls: CallsSeen } = { calls: 'none' }
  return new TransformStream({
    transform: (chunk, controller) => {
      if (chunk.type === 'tool-input-error' && typeof chunk.input === 'string') {
        seen.calls = 'unparsable'
      } else if (
        (chunk.type === 'tool-input-available' || chunk.type === 'tool-input-error') &&
        seen.calls === 'none'
      ) {
        seen.calls = 'complete'
      }
      if (chunk.type === 'finish' && chunk.finishReason === 'interrupted') {
        const finishReason = finishOfInterruptedReply(seen.calls)
        controller.enqueue(finishReason === null ? chunk : { ...chunk, finishReason })
        return
      }
      controller.enqueue('toolCallId' in chunk ? { ...chunk, toolCallId: aliasOf(chunk.toolCallId) } : chunk)
    },
  })
}
