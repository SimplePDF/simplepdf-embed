import { convertToModelMessages, streamText, wrapLanguageModel } from 'ai'
import {
  buildLanguageInstruction,
  buildSystemPrompt,
  ChatRequestSchema,
  getChatLimits,
} from '../../server/tools'
import { getChatMode } from '../demo/forms'
import { formatStreamError } from '../error-classifier'
import { monitoring, normalizeError } from '../monitoring'
import { completeToolCallsOnly } from '../tools/complete_tool_calls'
import { buildCopilotToolDefinitions, FINALISATION_ACTION } from '../tools/definitions'
import { buildBrowserModel, getRequestTuning } from './model'
import type { ByokConfig } from './providers'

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

  const tools = buildCopilotToolDefinitions({
    target: { provider: config.provider, model: config.model },
    mode,
  })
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
  const model = wrapLanguageModel({
    model: buildBrowserModel(config, mode),
    middleware: completeToolCallsOnly,
  })
  const tuning = getRequestTuning(config)
  const { maxOutputTokens } = getChatLimits({ provider: config.provider, mode, destination: 'byok' })
  monitoring.info('byok.system_prompt_built', {
    provider: config.provider,
    model: model.modelId,
    instructions_mode: config.customInstructions?.mode ?? null,
    instructions_length: config.customInstructions?.text.length ?? 0,
    system_prompt_length: systemContent.length,
    max_output_tokens: maxOutputTokens,
  })
  const result = streamText({
    model,
    instructions: [
      { role: 'system', content: systemContent, providerOptions: cacheControl },
      { role: 'system', content: buildLanguageInstruction(languageLabel) },
    ],
    messages: modelMessages,
    // useChat.stop() aborts the signal on `init`. forwarding it to
    // streamText is what makes the Stop button actually kill the inflight
    // provider request on the BYOK path. `RequestInit.signal` is typed as
    // `AbortSignal | null`; streamText wants `AbortSignal | undefined`, so
    // coalesce the null to undefined.
    abortSignal: init?.signal ?? undefined,
    maxRetries: 0,
    maxOutputTokens,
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
