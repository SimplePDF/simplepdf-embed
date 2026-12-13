import { z } from 'zod'
import { CLAUDE_HAIKU_5_5, DEEPSEEK_FLASH } from '../byok/providers'

// Friendly handles for the models the demo is willing to run on the operator's
// key. Each handle maps to one provider + one specific model id so the demo
// config stays small (an operator sets `DEMO_CHAT_MODEL=anthropic_haiku_4_5`
// and never has to remember the fully-qualified provider-model-id). The label
// is the string shown above "Switch AI model" in the chat header.
export const DemoModelSchema = z.enum(['anthropic_haiku_4_5', 'anthropic_haiku_5_5', 'deepseek_v4_flash'])
export type DemoModel = z.infer<typeof DemoModelSchema>

type DemoModelConfig = {
  provider: 'anthropic' | 'deepseek'
  modelId: string
  label: string
}

export const DEMO_MODELS: Record<DemoModel, DemoModelConfig> = {
  anthropic_haiku_4_5: {
    provider: 'anthropic',
    modelId: 'claude-haiku-4-5-20251001',
    label: 'Claude Haiku 4.5',
  },
  anthropic_haiku_5_5: { provider: 'anthropic', modelId: CLAUDE_HAIKU_5_5.id, label: CLAUDE_HAIKU_5_5.label },
  deepseek_v4_flash: {
    provider: 'deepseek',
    modelId: DEEPSEEK_FLASH.id,
    label: DEEPSEEK_FLASH.label,
  },
}

export const getDemoModelConfig = (model: DemoModel): DemoModelConfig => DEMO_MODELS[model]
