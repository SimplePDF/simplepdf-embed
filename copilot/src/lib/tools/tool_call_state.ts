import { type DynamicToolUIPart, getToolName, isToolUIPart, type ToolUIPart, type UIMessage } from 'ai'

type MessagePart = UIMessage['parts'][number]
type ToolCallPart = ToolUIPart | DynamicToolUIPart

// Where a tool call stands. Busy detection, abandonment and the build-preview
// helpers all read it from here, so a new SDK state is decided once.
type ToolCallPhase = 'streaming' | 'awaiting_result' | 'settled'

const toolCallPhase = (part: ToolCallPart): ToolCallPhase => {
  switch (part.state) {
    case 'input-streaming':
      return 'streaming'
    case 'input-available':
    case 'approval-requested':
    case 'approval-responded':
      return 'awaiting_result'
    case 'output-available':
    case 'output-error':
    case 'output-denied':
      return 'settled'
    default:
      part satisfies never
      return 'settled'
  }
}

// What each phase means for the chat: a call waiting for its result holds the
// chat busy; any call not settled yet is left unfinished by an abandonment.
const phaseTraits = (phase: ToolCallPhase): { holdsChat: boolean; unsettled: boolean } => {
  switch (phase) {
    case 'streaming':
      return { holdsChat: false, unsettled: true }
    case 'awaiting_result':
      return { holdsChat: true, unsettled: true }
    case 'settled':
      return { holdsChat: false, unsettled: false }
    default:
      phase satisfies never
      return { holdsChat: false, unsettled: true }
  }
}

// The result a tool call reported, when it succeeded.
export const readToolOutput = (part: ToolCallPart): { output: unknown } | null => {
  switch (part.state) {
    case 'output-available':
      return { output: part.output }
    case 'input-streaming':
    case 'input-available':
    case 'approval-requested':
    case 'approval-responded':
    case 'output-error':
    case 'output-denied':
      return null
    default:
      part satisfies never
      return null
  }
}

// The same call with another reported result; any other state is left as is.
export const replaceToolOutput = (part: ToolCallPart, output: unknown): ToolCallPart => {
  switch (part.state) {
    case 'output-available':
      return { ...part, output }
    case 'input-streaming':
    case 'input-available':
    case 'approval-requested':
    case 'approval-responded':
    case 'output-error':
    case 'output-denied':
      return part
    default:
      part satisfies never
      return part
  }
}

// The same call with other arguments and its error, if any, cut to errorChars: an
// error can quote the arguments it rejected.
export const replaceToolInput = (
  part: ToolCallPart,
  { input, errorChars }: { input: unknown; errorChars: number },
): ToolCallPart => {
  switch (part.state) {
    case 'output-error':
      return { ...part, input, errorText: part.errorText.slice(0, errorChars) }
    case 'input-streaming':
    case 'input-available':
    case 'approval-requested':
    case 'approval-responded':
    case 'output-available':
    case 'output-denied':
      return { ...part, input }
    default:
      part satisfies never
      return part
  }
}

// Until every call of the last turn has its result, the conversation cannot take
// another turn: the next request would carry a tool call without a result.
export const hasOutstandingToolCalls = (messages: UIMessage[]): boolean =>
  messages.at(-1)?.parts.some((part) => isToolUIPart(part) && phaseTraits(toolCallPhase(part)).holdsChat) ??
  false

const toErrorResult = (part: ToolCallPart, errorText: string): ToolCallPart => {
  if (part.type === 'dynamic-tool') {
    const { type, toolName, toolCallId, input } = part
    return { type, toolName, toolCallId, state: 'output-error', input, errorText }
  }
  const { type, toolCallId, input } = part
  return { type, toolCallId, state: 'output-error', input, errorText }
}

const isUnsettled = (part: MessagePart): boolean =>
  isToolUIPart(part) && phaseTraits(toolCallPhase(part)).unsettled

// A discarded partial call can otherwise leave progress text looking like a final reply.
export const ABANDONED_REPLY = 'abandoned_reply'

// A conversation abandoned mid-turn (stopped, or left for another editor) stays
// valid to continue: a call still streaming its arguments is dropped, a complete
// one waiting for its result gets an error result.
export const settleAbandonedToolCalls = (
  messages: UIMessage[],
  { reason }: { reason: string },
): UIMessage[] => {
  if (!messages.some((message) => message.parts.some(isUnsettled))) {
    return messages
  }
  return messages.map((message) => ({
    ...message,
    ...(message.parts.some((part) => isToolUIPart(part) && isStreamingArguments(part))
      ? { metadata: ABANDONED_REPLY }
      : {}),
    parts: message.parts.flatMap((part): MessagePart[] => {
      if (!isToolUIPart(part)) {
        return [part]
      }
      const phase = toolCallPhase(part)
      switch (phase) {
        case 'streaming':
          return []
        case 'awaiting_result':
          return [toErrorResult(part, reason)]
        case 'settled':
          return [part]
        default:
          phase satisfies never
          return [part]
      }
    }),
  }))
}

const isStreamingArguments = (part: ToolCallPart): boolean => {
  const phase = toolCallPhase(part)
  switch (phase) {
    case 'streaming':
      return true
    case 'awaiting_result':
    case 'settled':
      return false
    default:
      phase satisfies never
      return false
  }
}

// The SDK keeps arguments it could not parse as their raw text.
const hasUnparsableArguments = (part: ToolCallPart): boolean => {
  switch (part.state) {
    case 'output-error':
      return typeof part.input === 'string'
    case 'input-streaming':
    case 'input-available':
    case 'approval-requested':
    case 'approval-responded':
    case 'output-available':
    case 'output-denied':
      return false
    default:
      part satisfies never
      return false
  }
}

export const lastStepParts = (messages: UIMessage[]): Set<UIMessage['parts'][number]> => {
  const replyParts = messages.filter((message) => message.role === 'assistant').at(-1)?.parts ?? []
  return new Set(replyParts.slice(Math.max(0, replyParts.map((part) => part.type).lastIndexOf('step-start'))))
}

// A call that never got complete arguments can never run: one still streaming when
// the reply ended, or one whose unparsable arguments the SDK rejected in the last
// step of a reply cut off by the output limit. It gets an error result without its
// partial arguments, so it stops showing as running and the model learns why. Calls
// waiting for their editor result are untouched.
export const settleTruncatedToolCalls = (
  messages: UIMessage[],
  { reason, reachedOutputLimit }: { reason: string; reachedOutputLimit: boolean },
): { messages: UIMessage[]; truncatedToolNames: string[] } => {
  const lastStep = lastStepParts(messages)
  const isTruncated = (part: ToolCallPart): boolean =>
    isStreamingArguments(part) || (reachedOutputLimit && lastStep.has(part) && hasUnparsableArguments(part))
  const truncatedToolNames = messages.flatMap((message) =>
    message.parts.flatMap((part) => (isToolUIPart(part) && isTruncated(part) ? [getToolName(part)] : [])),
  )
  if (truncatedToolNames.length === 0) {
    return { messages, truncatedToolNames }
  }
  return {
    truncatedToolNames,
    messages: messages.map((message) => ({
      ...message,
      parts: message.parts.map((part) =>
        isToolUIPart(part) && isTruncated(part) ? toErrorResult({ ...part, input: {} }, reason) : part,
      ),
    })),
  }
}
