import { isToolUIPart, type UIMessage } from 'ai'

type MessagePart = UIMessage['parts'][number]

// A complete tool call still waiting for its browser-side result. Until it gets
// one, the conversation cannot take another turn: the next request would carry a
// tool call without a result.
const isAwaitingResult = (part: MessagePart): boolean =>
  isToolUIPart(part) && part.state === 'input-available'

export const hasOutstandingToolCalls = (messages: UIMessage[]): boolean =>
  messages.at(-1)?.parts.some(isAwaitingResult) ?? false

// Gives every tool call still waiting for its result an error result, so a
// conversation abandoned mid-call (the user stopped it, or switched to another
// editor) stays valid to continue later.
export const settleOutstandingToolCalls = (
  messages: UIMessage[],
  { reason }: { reason: string },
): UIMessage[] =>
  messages.map((message) => {
    if (!message.parts.some(isAwaitingResult)) {
      return message
    }
    return {
      ...message,
      parts: message.parts.map((part): MessagePart => {
        if (!isToolUIPart(part) || part.state !== 'input-available') {
          return part
        }
        return { ...part, state: 'output-error', errorText: reason }
      }),
    }
  })
