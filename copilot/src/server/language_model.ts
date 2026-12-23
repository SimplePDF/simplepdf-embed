import { createAnthropic } from '@ai-sdk/anthropic'
import type { LanguageModelV4 } from '@ai-sdk/provider'
import { buildDeepSeekModel } from '../lib/deepseek'
import { DEMO_MODELS, type DemoModel } from '../lib/demo/demo_model'
import type { ChatMode } from './tools'

export const buildLanguageModel = ({
  model,
  apiKey,
  mode,
}: {
  model: DemoModel
  apiKey: string
  mode: ChatMode
}): LanguageModelV4 => {
  const config = DEMO_MODELS[model]
  switch (config.provider) {
    case 'anthropic':
      return createAnthropic({ apiKey })(config.modelId)
    case 'deepseek':
      return buildDeepSeekModel({ apiKey, modelId: config.modelId, mode })
    default:
      config.provider satisfies never
      throw new Error(`Unhandled provider: ${String(config.provider)}`)
  }
}
