import { createFileRoute } from '@tanstack/react-router'
import { convertToModelMessages, streamText, type UIMessage, wrapLanguageModel } from 'ai'
import { CHAT_REQUEST_MAX_BYTES, type ServerErrorBody } from '../../lib/api_envelope'
import { DEMO_MODELS } from '../../lib/demo/demo_model'
import { getChatMode } from '../../lib/demo/forms'
import { getUpstreamStatus } from '../../lib/error-classifier'
import { monitoring, normalizeError } from '../../lib/monitoring'
import { buildCopilotToolDefinitions, FINALISATION_ACTION } from '../../lib/tools/definitions'
import { guardToolCalls } from '../../lib/tools/tool_call_guard'
import { applyDemoPreflight } from '../../server/demo/gate'
import { parseJsonBody } from '../../server/http'
import { buildLanguageModel } from '../../server/language_model'
import { type ChatAdmission, rateLimiter } from '../../server/rate_limit'
import { serializeStreamError } from '../../server/stream_error'
import {
  buildLanguageInstruction,
  buildSystemPrompt,
  ChatRequestSchema,
  getChatLimits,
} from '../../server/tools'

const isFreshUserTurn = (messages: UIMessage[]): boolean => {
  const last = messages[messages.length - 1]
  if (last === undefined || last.role !== 'user') {
    return false
  }
  const parts = last.parts
  if (!Array.isArray(parts)) {
    return false
  }
  return parts.some((part) => part.type === 'text')
}

const tagLastMessageForCache = (messages: Awaited<ReturnType<typeof convertToModelMessages>>) =>
  messages.map((message, index) => {
    if (index !== messages.length - 1) {
      return message
    }
    const existingProviderOptions = message.providerOptions ?? {}
    const existingAnthropic = existingProviderOptions.anthropic ?? {}
    return {
      ...message,
      providerOptions: {
        ...existingProviderOptions,
        anthropic: {
          ...existingAnthropic,
          cacheControl: { type: 'ephemeral' },
        },
      },
    }
  })

export const chatPostHandler = async ({ request }: { request: Request }): Promise<Response> => {
  const preflight = await applyDemoPreflight(request)
  switch (preflight.kind) {
    case 'response':
      return preflight.response
    case 'allowed':
      break
    default:
      preflight satisfies never
      return Response.json(
        { error: 'service_unavailable', reason: 'preflight_unknown' } satisfies ServerErrorBody,
        { status: 503 },
      )
  }
  const { ipHash, resolution, visitorSignal } = preflight

  const body = await parseJsonBody({
    request,
    maxBytes: CHAT_REQUEST_MAX_BYTES,
    schema: ChatRequestSchema,
    schemaErrorMessage:
      'Body does not match { messages: UIMessage[], language_label?: string, form: FormId }',
  })
  if (!body.success) {
    return Response.json(body.body satisfies ServerErrorBody, { status: body.status })
  }
  const messages = body.data.messages
  const languageLabel = body.data.language_label ?? 'English'
  const chatMode = getChatMode(body.data.form)
  const systemPrompt = buildSystemPrompt({ action: FINALISATION_ACTION, mode: chatMode })

  // Fail-closed guard: any time the limiter itself is not operational,
  // block the stream — regardless of whether this particular turn would
  // be charged. Covers synthetic continuations + auto tool-result POSTs
  // which normally bypass the check().
  if (!rateLimiter.isReady()) {
    monitoring.error('chat.blocked_system_failure', {
      ip_hash: null,
      detail: rateLimiter.statusDetail(),
    })
    return Response.json(
      { error: 'service_unavailable', reason: 'rate_limit_unavailable' } satisfies ServerErrorBody,
      { status: 503 },
    )
  }
  // Fail-closed: any throw from the limiter surfaces as 503 so we never
  // serve the LLM when the cost control is unreliable.
  const admission = await (async (): Promise<ChatAdmission> => {
    try {
      return await rateLimiter.admitChatRequest({
        bucket: resolution.bucket,
        ipHash,
        lifetime: resolution.lifetime,
        freshUserTurn: isFreshUserTurn(messages),
      })
    } catch (error) {
      const detail = normalizeError(error)
      monitoring.error('rate_limit.check_threw', { ip_hash: ipHash, detail })
      return {
        charged: true,
        decision: { allowed: false, reason: 'system_failure', detail: `threw:${detail}` },
      }
    }
  })()
  const charged = admission.charged
  const decision = admission.charged ? admission.decision : null
  if (decision !== null && !decision.allowed) {
    switch (decision.reason) {
      case 'system_failure':
        monitoring.error('chat.blocked_system_failure', {
          ip_hash: ipHash,
          detail: decision.detail,
        })
        return Response.json(
          { error: 'service_unavailable', reason: 'rate_limit_unavailable' } satisfies ServerErrorBody,
          { status: 503 },
        )
      case 'lifetime':
        monitoring.info('chat.rate_limited', { ip_hash: ipHash, reason: decision.reason })
        return Response.json(
          {
            error: 'rate_limited',
            reason: decision.reason,
          } satisfies ServerErrorBody,
          { status: 429 },
        )
      default:
        decision satisfies never
        return Response.json(
          { error: 'service_unavailable', reason: 'rate_limit_unavailable' } satisfies ServerErrorBody,
          { status: 503 },
        )
    }
  }

  // Anthropic supports prompt caching via providerOptions; DeepSeek
  // does not. Skip the cache tags on non-Anthropic models so the
  // provider doesn't reject the request.
  const { provider: modelProvider, modelId } = DEMO_MODELS[resolution.model]
  const { maxOutputTokens, hostedTimeoutMs } = getChatLimits({
    provider: modelProvider,
    mode: chatMode,
    destination: 'hosted',
  })
  const useAnthropicCache = ((): boolean => {
    switch (modelProvider) {
      case 'anthropic':
        return true
      case 'deepseek':
        return false
      default:
        modelProvider satisfies never
        return false
    }
  })()
  // Belt-and-suspenders: only user/assistant turns reach the model.
  // ChatRequestSchema already rejects other roles (a `role:'system'` body
  // message would be promoted to a system message and merged into the
  // system prompt), but filtering at the spread keeps the route safe even
  // if the schema is later loosened.
  const userMessages = messages.filter((message) => message.role === 'user' || message.role === 'assistant')
  const tools = buildCopilotToolDefinitions({
    target: { provider: modelProvider, model: modelId },
    mode: chatMode,
  })
  const convertedMessages = await convertToModelMessages(userMessages, { tools })
  const modelMessages = useAnthropicCache ? tagLastMessageForCache(convertedMessages) : convertedMessages
  const languageInstruction = buildLanguageInstruction(languageLabel)

  const streamStartedAt = Date.now()

  const result = streamText({
    model: wrapLanguageModel({
      model: buildLanguageModel({ model: resolution.model, apiKey: resolution.apiKey, mode: chatMode }),
      middleware: guardToolCalls(modelProvider),
    }),
    // The ONLY system messages are these two, both server-controlled: the prompt
    // of the validated form id's mode + a `languageInstruction` whose only variable
    // is whitelisted by LanguageLabelSchema. The AI SDK rejects a system message
    // in `messages`, where the user-supplied `modelMessages` go. The prompt's own
    // Anthropic `cacheControl` breakpoint caches it as its OWN prefix, shared
    // across every demo conversation.
    instructions: [
      useAnthropicCache
        ? {
            role: 'system',
            content: systemPrompt,
            providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
          }
        : { role: 'system', content: systemPrompt },
      { role: 'system', content: languageInstruction },
    ],
    messages: modelMessages,
    maxRetries: 0,
    maxOutputTokens,
    tools,
    abortSignal: AbortSignal.any([visitorSignal, AbortSignal.timeout(hostedTimeoutMs)]),
    onAbort: () => {
      const cut = { ip_hash: ipHash, elapsed_ms: Date.now() - streamStartedAt }
      // A visitor leaving is routine; a turn cut by its deadline is a degradation nobody reports.
      if (visitorSignal.aborted) {
        monitoring.info('chat.aborted', cut)
      } else {
        monitoring.error('chat.timed_out', cut)
      }
    },
    onError: ({ error }) => {
      monitoring.error('chat.provider_failed', {
        ip_hash: ipHash,
        provider: modelProvider,
        status: getUpstreamStatus(error),
        detail: normalizeError(error),
      })
    },
    onFinish: ({ usage }) => {
      monitoring.info('chat.finished', {
        ip_hash: ipHash,
        input_tokens: usage.inputTokens,
        output_tokens: usage.outputTokens,
        cached_input_tokens: usage.inputTokenDetails.cacheReadTokens,
        elapsed_ms: Date.now() - streamStartedAt,
      })
    },
  })

  const remainingLifetime = ((): number | null => {
    if (decision === null || !decision.allowed) {
      return null
    }
    return decision.remaining
  })()

  monitoring.info('chat.streaming', {
    ip_hash: ipHash,
    counted_against_limit: charged,
    remaining_lifetime: remainingLifetime,
    message_count: messages.length,
    language: languageLabel,
    chat_mode: chatMode,
  })

  return result.toUIMessageStreamResponse({ onError: serializeStreamError })
}

export const Route = createFileRoute('/api/chat')({
  server: {
    handlers: {
      POST: chatPostHandler,
    },
  },
})
