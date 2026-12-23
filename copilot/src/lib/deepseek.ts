import { createDeepSeek, type DeepSeekLanguageModelOptions } from '@ai-sdk/deepseek'
import type { LanguageModelV4, LanguageModelV4StreamPart, LanguageModelV4Usage } from '@ai-sdk/provider'
import { defaultSettingsMiddleware, type LanguageModelMiddleware, wrapLanguageModel } from 'ai'
import type { ChatMode } from '../server/tools'
import { deepSeekThinksInFill, resolveDeepSeekModelId } from './byok/providers'
import { describeProviderError } from './error-classifier'
import { monitoring } from './monitoring'

const WITHOUT_THINKING = { thinking: { type: 'disabled' } } satisfies DeepSeekLanguageModelOptions

const addTokens = (first: number | undefined, second: number | undefined): number | undefined =>
  first === undefined && second === undefined ? undefined : (first ?? 0) + (second ?? 0)

const addUsage = (first: LanguageModelV4Usage, second: LanguageModelV4Usage): LanguageModelV4Usage => ({
  inputTokens: {
    total: addTokens(first.inputTokens.total, second.inputTokens.total),
    noCache: addTokens(first.inputTokens.noCache, second.inputTokens.noCache),
    cacheRead: addTokens(first.inputTokens.cacheRead, second.inputTokens.cacheRead),
    cacheWrite: addTokens(first.inputTokens.cacheWrite, second.inputTokens.cacheWrite),
  },
  outputTokens: {
    total: addTokens(first.outputTokens.total, second.outputTokens.total),
    text: addTokens(first.outputTokens.text, second.outputTokens.text),
    reasoning: addTokens(first.outputTokens.reasoning, second.outputTokens.reasoning),
  },
})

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
      } catch (error) {
        // A Stop or the deadline is reported by whoever aborted.
        if (params.abortSignal?.aborted !== true) {
          monitoring.error('chat.answer_without_thinking_failed', describeProviderError(error))
        }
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
                if (part.delta.trim() !== '') reply.hasAnswer = true
                controller.enqueue(part)
                return
              case 'tool-input-start':
              case 'tool-call':
                reply.hasAnswer = true
                controller.enqueue(part)
                return
              case 'finish': {
                const thinkingRanOut = part.finishReason.unified === 'length' && !reply.hasAnswer
                if (!thinkingRanOut) {
                  controller.enqueue(part)
                  return
                }
                monitoring.warn('chat.thinking_ran_out', { output_tokens: part.usage.outputTokens.total })
                const answer = await answerWithoutThinking()
                if (answer === null) {
                  controller.enqueue(part)
                  return
                }
                await answer.pipeTo(
                  new WritableStream<LanguageModelV4StreamPart>({
                    write: (answerPart) =>
                      controller.enqueue(
                        answerPart.type === 'finish'
                          ? { ...answerPart, usage: addUsage(part.usage, answerPart.usage) }
                          : answerPart,
                      ),
                  }),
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
  const withOptions = (options: DeepSeekLanguageModelOptions): LanguageModelMiddleware =>
    defaultSettingsMiddleware({ settings: { providerOptions: { deepseek: options } } })
  switch (mode) {
    case 'create':
      return wrapLanguageModel({
        model,
        middleware: [answerAfterThinkingRanOut, withOptions({ reasoningEffort: 'high' })],
      })
    case 'fill':
    case undefined:
      return deepSeekThinksInFill(modelId)
        ? model
        : wrapLanguageModel({ model, middleware: withOptions(WITHOUT_THINKING) })
    default:
      return mode satisfies never
  }
}
