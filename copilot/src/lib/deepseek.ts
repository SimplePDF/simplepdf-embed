import { createDeepSeek, type DeepSeekLanguageModelOptions } from '@ai-sdk/deepseek'
import type { LanguageModelV4, LanguageModelV4StreamPart } from '@ai-sdk/provider'
import { defaultSettingsMiddleware, type LanguageModelMiddleware, wrapLanguageModel } from 'ai'
import type { ChatMode } from '../server/tools'
import { deepSeekThinksInFill, resolveDeepSeekModelId } from './byok/providers'
import { monitoring } from './monitoring'

const WITHOUT_THINKING = { thinking: { type: 'disabled' } } satisfies DeepSeekLanguageModelOptions

// Thinking and the answer share one output limit, so a long plan can use it all before the
// first word of the answer. The same request then goes out once more without thinking, and
// its answer continues the reply.
const answerAfterThinkingRanOut: LanguageModelMiddleware = {
  wrapStream: async ({ doStream, model, params }) => {
    const { stream, ...rest } = await doStream()
    const reply = { hasAnswer: false }
    const answerWithoutThinking = async (): Promise<ReadableStream<LanguageModelV4StreamPart> | null> => {
      try {
        const providerOptions = { ...params.providerOptions, deepseek: WITHOUT_THINKING }
        return (await model.doStream({ ...params, providerOptions })).stream
      } catch {
        return null
      }
    }
    return {
      ...rest,
      stream: stream.pipeThrough(
        new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          transform: async (part, controller) => {
            switch (part.type) {
              case 'text-delta':
              case 'tool-input-start':
              case 'tool-call':
                reply.hasAnswer = true
                controller.enqueue(part)
                return
              case 'finish': {
                const thinkingRanOut = part.finishReason.unified === 'length' && !reply.hasAnswer
                const answer = thinkingRanOut ? await answerWithoutThinking() : null
                if (answer === null) {
                  controller.enqueue(part)
                  return
                }
                monitoring.warn('chat.thinking_ran_out', { output_tokens: part.usage.outputTokens.total })
                await answer.pipeTo(
                  new WritableStream({ write: (answerPart) => controller.enqueue(answerPart) }),
                )
                return
              }
              default:
                controller.enqueue(part)
            }
          },
        }),
      ),
    }
  },
}

export const buildDeepSeekModel = ({
  apiKey,
  modelId,
  mode,
}: {
  apiKey: string
  modelId: string
  mode: ChatMode | undefined
}): LanguageModelV4 => {
  const deepseek = createDeepSeek({ apiKey })
  const model = deepseek(resolveDeepSeekModelId(modelId))
  const options = ((): DeepSeekLanguageModelOptions | null => {
    switch (mode) {
      case 'create':
        return { reasoningEffort: 'high' }
      case 'fill':
      case undefined:
        return deepSeekThinksInFill(modelId) ? null : WITHOUT_THINKING
      default:
        return mode satisfies never
    }
  })()
  if (options === null) return model
  return wrapLanguageModel({
    model,
    middleware: [
      answerAfterThinkingRanOut,
      defaultSettingsMiddleware({ settings: { providerOptions: { deepseek: options } } }),
    ],
  })
}
