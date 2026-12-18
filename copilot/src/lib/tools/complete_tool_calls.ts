import type { LanguageModelV4StreamPart } from '@ai-sdk/provider'
import type { LanguageModelMiddleware } from 'ai'

const isCompleteJson = (text: string): boolean => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

// AI SDK 7's streaming adapters (OpenAI-compatible, DeepSeek, Mistral) emit every call
// when the stream ends, whatever arrived of its arguments, and the SDK reads a missing
// argument string as `{}`: for deleteFields, every field. A call reaches the SDK only
// once its arguments are complete JSON, as in SDK 6; a dropped call stays streaming and
// settleTruncatedToolCalls ends it as cut off.
// CF: https://github.com/vercel/ai/blob/main/packages/provider-utils/src/streaming-tool-call-tracker.ts
export const completeToolCallsOnly: LanguageModelMiddleware = {
  wrapStream: async ({ doStream }) => {
    const { stream, ...rest } = await doStream()
    return {
      ...rest,
      stream: stream.pipeThrough(
        new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          transform: (part, controller) => {
            const incompleteCall =
              part.type === 'tool-call' && part.providerExecuted !== true && !isCompleteJson(part.input)
            if (!incompleteCall) controller.enqueue(part)
          },
        }),
      ),
    }
  },
}
