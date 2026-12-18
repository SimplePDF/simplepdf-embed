import { createDeepSeek, type DeepSeekLanguageModelOptions } from '@ai-sdk/deepseek'
import type { LanguageModelV4 } from '@ai-sdk/provider'
import { defaultSettingsMiddleware, wrapLanguageModel } from 'ai'
import type { ChatMode } from '../server/tools'
import { DEEPSEEK_FLASH, resolveDeepSeekModelId } from './byok/providers'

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
  const flash = DEEPSEEK_FLASH.id
  const model = deepseek(resolveDeepSeekModelId(modelId))
  let options: DeepSeekLanguageModelOptions
  switch (mode) {
    case 'create':
      options = { reasoningEffort: 'high' }
      break
    case 'fill':
    case undefined:
      // Flash thinks by default. Keep fast Fill and the saved reasoner preference.
      if (model.modelId !== flash || modelId === 'deepseek-reasoner') return model
      options = { thinking: { type: 'disabled' } }
      break
    default:
      mode satisfies never
      throw new Error('Unsupported DeepSeek chat mode')
  }
  return wrapLanguageModel({
    model,
    middleware: defaultSettingsMiddleware({ settings: { providerOptions: { deepseek: options } } }),
  })
}
