import { createDeepSeek, type DeepSeekLanguageModelOptions } from '@ai-sdk/deepseek'
import type { LanguageModelV4 } from '@ai-sdk/provider'
import { defaultSettingsMiddleware, wrapLanguageModel } from 'ai'
import type { ChatMode } from '../server/tools'
import { deepSeekThinksInFill, resolveDeepSeekModelId } from './byok/providers'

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
        return deepSeekThinksInFill(modelId) ? null : { thinking: { type: 'disabled' } }
      default:
        return mode satisfies never
    }
  })()
  if (options === null) return model
  return wrapLanguageModel({
    model,
    middleware: defaultSettingsMiddleware({ settings: { providerOptions: { deepseek: options } } }),
  })
}
