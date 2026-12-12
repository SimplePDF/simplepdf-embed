import { convertToModelMessages, streamText } from 'ai'
import { buildSystemPrompt, CHAT_MAX_OUTPUT_TOKENS, ChatRequestSchema } from '../../server/tools'
import { getChatMode } from '../demo/forms'
import { formatStreamError } from '../error-classifier'
import { monitoring, normalizeError } from '../monitoring'
import { buildCopilotToolDefinitions, FINALISATION_ACTION } from '../tools/definitions'
import { buildBrowserModel, getRequestTuning } from './model'
import type { ByokConfig } from './providers'

const buildLanguageInstruction = (languageLabel: string): string =>
  `Language: reply in ${languageLabel}. If the form itself is in a different language, you may quote its original text verbatim but always explain and converse in ${languageLabel}.`

type RunByokStreamArgs = {
  config: ByokConfig
  init: RequestInit | undefined
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export const runByokStream = async ({ config, init }: RunByokStreamArgs): Promise<Response> => {
  const rawBody = typeof init?.body === 'string' ? init.body : ''
  const parsed = ChatRequestSchema.safeParse(parseJson(rawBody))
  if (!parsed.success) {
    return new Response(JSON.stringify({ error: 'bad_request' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }
  const languageLabel = parsed.data.language_label ?? 'English'
  const mode = getChatMode(parsed.data.form)

  const tools = buildCopilotToolDefinitions({ provider: config.provider, mode })
  const modelMessages = await convertToModelMessages(parsed.data.messages, { tools })
  const systemContent = buildSystemPrompt({
    action: FINALISATION_ACTION,
    mode,
    customInstructions: config.customInstructions,
  })
  // Default cached for the demo / no-customisation path; a custom prompt
  // changes per BYOK user so caching it would just churn the breakpoint.
  const cacheControl =
    config.customInstructions === null
      ? { anthropic: { cacheControl: { type: 'ephemeral' as const } } }
      : undefined
  const tuning = getRequestTuning(config)
  monitoring.info('byok.system_prompt_built', {
    provider: config.provider,
    model: config.model,
    instructions_mode: config.customInstructions?.mode ?? null,
    instructions_length: config.customInstructions?.text.length ?? 0,
    system_prompt_length: systemContent.length,
    max_output_tokens: CHAT_MAX_OUTPUT_TOKENS,
  })
  const result = streamText({
    model: buildBrowserModel(config),
    messages: [
      { role: 'system', content: systemContent, providerOptions: cacheControl },
      { role: 'system', content: buildLanguageInstruction(languageLabel) },
      ...modelMessages,
    ],
    // useChat.stop() aborts the signal on `init`. forwarding it to
    // streamText is what makes the Stop button actually kill the inflight
    // provider request on the BYOK path. `RequestInit.signal` is typed as
    // `AbortSignal | null`; streamText wants `AbortSignal | undefined`, so
    // coalesce the null to undefined.
    abortSignal: init?.signal ?? undefined,
    maxRetries: 0,
    maxOutputTokens: CHAT_MAX_OUTPUT_TOKENS,
    providerOptions: tuning.providerOptions,
    tools,
    onError: ({ error }) => {
      monitoring.error('byok.stream_error', { detail: normalizeError(error) })
    },
  })
  return result.toUIMessageStreamResponse({
    onError: formatStreamError,
  })
}
