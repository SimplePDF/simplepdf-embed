import { createDeepSeek, type DeepSeekLanguageModelOptions } from '@ai-sdk/deepseek'
import type { LanguageModelV3 } from '@ai-sdk/provider'
import { defaultSettingsMiddleware, wrapLanguageModel } from 'ai'
import type { ChatMode } from '../server/tools'

export const buildDeepSeekModel = ({
  apiKey,
  modelId,
  mode,
}: {
  apiKey: string
  modelId: string
  mode: ChatMode | undefined
}): LanguageModelV3 => {
  const deepseek = createDeepSeek({ apiKey })
  switch (mode) {
    case 'create':
      // The SDK needs the current Flash ID to preserve reasoning_content
      // across tool calls and later revisions.
      return wrapLanguageModel({
        model: deepseek('deepseek-flash'),
        middleware: defaultSettingsMiddleware({
          settings: {
            providerOptions: {
              deepseek: { reasoningEffort: 'high' } satisfies DeepSeekLanguageModelOptions,
            },
          },
        }),
      })
    case 'fill':
    case undefined: // Summaries and key validation run outside chat.
      return deepseek(modelId)
    default:
      mode satisfies never
      throw new Error('Unsupported DeepSeek chat mode')
  }
}
