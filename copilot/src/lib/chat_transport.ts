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

// What the tool calls of a reply look like when its stream ends.
type CallsSeen = 'none' | 'complete' | 'unparsable'

const normalizedFinish = ({
  finishReason,
  calls,
}: {
  finishReason: FinishReason | undefined
  calls: CallsSeen
}): FinishReason | undefined => {
  switch (finishReason) {
    case 'error':
    case 'content-filter':
    case 'length':
      return finishReason
    case 'stop':
    case 'tool-calls':
    case 'other':
    case undefined:
      return calls === 'unparsable' ? 'length' : finishReason
    case 'interrupted':
      switch (calls) {
        case 'none':
          return finishReason
        case 'complete':
          return 'other'
        case 'unparsable':
          return 'length'
        default:
          return calls satisfies never
      }
    default:
      return finishReason satisfies never
  }
}

const endedEarly = (finishReason: FinishReason | undefined): boolean => {
  switch (finishReason) {
    case 'length':
    case 'interrupted':
    case undefined:
      return true
    case 'error':
    case 'content-filter':
    case 'stop':
    case 'tool-calls':
    case 'other':
      return false
    default:
      return finishReason satisfies never
  }
}

// AI SDK 7 changed how a reply's calls end, restored here to SDK 6's behavior before
// the SDK reads the reply:
// - Calls are emitted when the stream ends, whatever their arguments. A call whose
//   arguments never arrived parses as `{}`, which for some tools means "all" (every
//   field deleted), so it waits for the finish and is rejected if the reply ended
//   early. A call with unparsable arguments ends the reply as the output limit would.
// - A stream that ends without a finish reason is `interrupted`, after which the SDK
//   never continues. A reply with complete calls reads as an ordinary finish again.
// - addToolOutput settles the first call with a given id. Some OpenAI-compatible
//   servers reuse ids across turns, so a new call with a known id gets a fresh one.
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
  const argumentText = new Map<string, string>()
  const held: UIMessageChunk[] = []
  const seen: { calls: CallsSeen } = { calls: 'none' }
  const arrivedWithoutArguments = (chunk: UIMessageChunk): boolean =>
    chunk.type === 'tool-input-available' && (argumentText.get(chunk.toolCallId) ?? '').trim() === ''
  const forward = (
    chunk: UIMessageChunk,
    controller: TransformStreamDefaultController<UIMessageChunk>,
  ): void => {
    if (chunk.type === 'tool-input-error' && typeof chunk.input === 'string') {
      seen.calls = 'unparsable'
    } else if (
      (chunk.type === 'tool-input-available' || chunk.type === 'tool-input-error') &&
      seen.calls === 'none'
    ) {
      seen.calls = 'complete'
    }
    controller.enqueue('toolCallId' in chunk ? { ...chunk, toolCallId: aliasOf(chunk.toolCallId) } : chunk)
  }
  const release = (
    { rejectArgumentless }: { rejectArgumentless: boolean },
    controller: TransformStreamDefaultController<UIMessageChunk>,
  ): void => {
    for (const chunk of held.splice(0)) {
      const rejected =
        rejectArgumentless && chunk.type === 'tool-input-available' && arrivedWithoutArguments(chunk)
          ? ({
              type: 'tool-input-error',
              toolCallId: chunk.toolCallId,
              toolName: chunk.toolName,
              input: '',
              errorText: 'The reply ended before the call had arguments.',
            } satisfies UIMessageChunk)
          : chunk
      forward(rejected, controller)
    }
  }
  return new TransformStream({
    transform: (chunk, controller) => {
      if (chunk.type === 'tool-input-delta') {
        argumentText.set(
          chunk.toolCallId,
          `${argumentText.get(chunk.toolCallId) ?? ''}${chunk.inputTextDelta}`,
        )
      }
      if (chunk.type === 'finish') {
        release({ rejectArgumentless: endedEarly(chunk.finishReason) }, controller)
        forward(
          {
            ...chunk,
            finishReason: normalizedFinish({ finishReason: chunk.finishReason, calls: seen.calls }),
          },
          controller,
        )
        return
      }
      if (held.length > 0 || arrivedWithoutArguments(chunk)) {
        held.push(chunk)
        return
      }
      forward(chunk, controller)
    },
    flush: (controller) => release({ rejectArgumentless: true }, controller),
  })
}
