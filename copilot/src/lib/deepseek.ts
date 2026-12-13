import { createDeepSeek, type DeepSeekLanguageModelOptions } from '@ai-sdk/deepseek'
import { defaultSettingsMiddleware, wrapLanguageModel } from 'ai'
import type { ChatMode } from '../server/tools'

export const buildDeepSeekModel = (apiKey: string, modelId: string, mode: ChatMode | undefined) => {
  const deepseek = createDeepSeek({ apiKey })
  if (mode !== 'create') {
    return deepseek(modelId)
  }

  // Both legacy aliases resolve to Flash. Use its current ID so the SDK keeps
  // reasoning_content across tool calls and subsequent revisions.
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
}
