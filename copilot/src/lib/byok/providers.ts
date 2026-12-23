import { z } from 'zod'

export type ByokProviderId = 'openai' | 'anthropic' | 'deepseek' | 'google' | 'mistral' | 'custom'
type UnsupportedProviderId = 'azure' | 'bedrock'

export type ByokModel = {
  id: string
  label: string
  recommended: boolean
}

export type CustomInstructions = { mode: 'append' | 'replace'; text: string }

export type ByokConfig =
  | {
      provider: Exclude<ByokProviderId, 'custom'>
      model: string
      apiKey: string
      customInstructions: CustomInstructions | null
    }
  | {
      provider: 'custom'
      model: string
      apiKey: string
      baseUrl: string
      customInstructions: CustomInstructions | null
    }

export type ModelTarget = Pick<ByokConfig, 'provider' | 'model'>

// Cap kept in sync with the textarea cap in the picker UI. Beyond ~8KB the
// Anthropic prompt-cache breakpoint thrashes and the LLM starts getting
// confused; values larger than this would also be a strong signal something
// pasted a whole document into the prompt by accident.
export const CUSTOM_INSTRUCTIONS_MAX_CHARS = 8192

const CustomInstructionsSchema: z.ZodType<CustomInstructions> = z.object({
  mode: z.enum(['append', 'replace']),
  text: z.string().max(CUSTOM_INSTRUCTIONS_MAX_CHARS),
})

// Runtime validation for vault round-trip: a disk-read config is untrusted
// (corrupt blob, tampered profile, version mismatch) until it parses through
// this schema.
export const ByokConfigSchema: z.ZodType<ByokConfig> = z.discriminatedUnion('provider', [
  z.object({
    provider: z.enum(['openai', 'anthropic', 'deepseek', 'google', 'mistral']),
    model: z.string().min(1),
    apiKey: z.string(),
    customInstructions: CustomInstructionsSchema.nullable(),
  }),
  z.object({
    provider: z.literal('custom'),
    model: z.string().min(1),
    apiKey: z.string(),
    baseUrl: z.string().min(1),
    customInstructions: CustomInstructionsSchema.nullable(),
  }),
])

// --- Speech-to-Text (P070-02) -------------------------------------------------
export type SttProviderId = 'custom' | 'openai'

export type ByokSttConfig =
  | { provider: 'openai'; model: string; apiKey: string }
  | { provider: 'custom'; model: string; apiKey: string; baseUrl: string }

export const ByokSttConfigSchema: z.ZodType<ByokSttConfig> = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('openai'), model: z.string().min(1), apiKey: z.string() }),
  z.object({
    provider: z.literal('custom'),
    model: z.string().min(1),
    apiKey: z.string(),
    baseUrl: z.string().min(1),
  }),
])

export const TRANSCRIPTION_MODEL = { id: 'gpt-transcribe', label: 'GPT-Transcribe' } as const

type CatalogProviderSpec = {
  id: Exclude<ByokProviderId, 'custom'>
  kind: 'catalog'
  labelKey: string
  supported: true
  models: ByokModel[]
}

type CustomProviderSpec = {
  id: 'custom'
  kind: 'custom'
  labelKey: string
  supported: true
  defaults: {
    baseUrl: string
    model: string
  }
}

type UnsupportedProviderSpec = {
  id: UnsupportedProviderId
  labelKey: string
  supported: false
}

export type ProviderEntry = CatalogProviderSpec | CustomProviderSpec | UnsupportedProviderSpec
export type SupportedProviderSpec = CatalogProviderSpec | CustomProviderSpec

export const DEEPSEEK_FLASH = {
  id: 'deepseek-flash',
  label: 'DeepSeek V4.1 Flash',
  recommended: true,
} as const

// The retired chat and reasoner aliases both selected Flash. Keep existing
// vault entries usable without moving their credentials to another slot.
const DEEPSEEK_CHAT_ALIAS = 'deepseek-chat'
const DEEPSEEK_REASONER_ALIAS = 'deepseek-reasoner'

export const resolveDeepSeekModelId = (modelId: string): string =>
  modelId === DEEPSEEK_CHAT_ALIAS || modelId === DEEPSEEK_REASONER_ALIAS ? DEEPSEEK_FLASH.id : modelId

// Flash thinks by default; Fill turns it off unless the saved id asked for the reasoner.
export const deepSeekThinksInFill = (modelId: string): boolean =>
  modelId === DEEPSEEK_REASONER_ALIAS || resolveDeepSeekModelId(modelId) !== DEEPSEEK_FLASH.id

export const CLAUDE_HAIKU_5_5 = {
  id: 'claude-haiku-5-5',
  label: 'Claude Haiku 5.5',
  recommended: true,
} as const

export const PROVIDER_ENTRIES: ProviderEntry[] = [
  {
    id: 'openai',
    kind: 'catalog',
    labelKey: 'chat.modelPicker.providerOpenai',
    supported: true,
    models: [
      { id: 'gpt-6-luna', label: 'GPT-6 Luna', recommended: true },
      { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', recommended: false },
    ],
  },
  {
    id: 'anthropic',
    kind: 'catalog',
    labelKey: 'chat.modelPicker.providerAnthropic',
    supported: true,
    models: [
      CLAUDE_HAIKU_5_5,
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', recommended: false },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', recommended: false },
    ],
  },
  {
    id: 'deepseek',
    kind: 'catalog',
    labelKey: 'chat.modelPicker.providerDeepseek',
    supported: true,
    models: [DEEPSEEK_FLASH, { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', recommended: false }],
  },
  {
    id: 'google',
    kind: 'catalog',
    labelKey: 'chat.modelPicker.providerGoogle',
    supported: true,
    models: [
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', recommended: true },
      { id: 'gemini-4-neon', label: 'Gemini 4 Neon', recommended: false },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', recommended: false },
    ],
  },
  {
    id: 'mistral',
    kind: 'catalog',
    labelKey: 'chat.modelPicker.providerMistral',
    supported: true,
    models: [
      { id: 'mistral-5-nano', label: 'Mistral 5 Nano', recommended: true },
      { id: 'mistral-5-flash', label: 'Mistral 5 Flash', recommended: false },
    ],
  },
  {
    id: 'custom',
    kind: 'custom',
    labelKey: 'chat.modelPicker.providerCustom',
    supported: true,
    defaults: {
      // Ollama's OpenAI-compatible port + Qwen 3.6 27B as the baseline
      //. strong tool-use at ~16 GB VRAM, Apache 2.0, easy `ollama pull`.
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen3.6:27b',
    },
  },
  { id: 'azure', labelKey: 'chat.modelPicker.providerAzure', supported: false },
  { id: 'bedrock', labelKey: 'chat.modelPicker.providerBedrock', supported: false },
]

export const findProvider = (id: ByokProviderId): SupportedProviderSpec => {
  const entry = PROVIDER_ENTRIES.find((candidate) => candidate.id === id && candidate.supported === true)
  if (entry === undefined || entry.supported !== true) {
    throw new Error(`Unknown BYOK provider: ${id}`)
  }
  return entry
}
