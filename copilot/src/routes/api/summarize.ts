import { createFileRoute } from '@tanstack/react-router'
import { generateText, RetryError } from 'ai'
import type { ServerErrorBody } from '../../lib/api_envelope'
import { getUpstreamStatus } from '../../lib/error-classifier'
import { monitoring, normalizeError } from '../../lib/monitoring'
import { applyDemoPreflight } from '../../server/demo/gate'
import { parseJsonBody } from '../../server/http'
import { buildLanguageModel } from '../../server/language_model'
import { type RateLimitDecision, rateLimiter } from '../../server/rate_limit'
import { type SummarizePage, SummarizeRequestSchema } from '../../server/tools'

const MAX_INPUT_CHARS = 20_000
const MAX_OUTPUT_TOKENS = 350
const MAX_BODY_BYTES = 128 * 1024
const TIMEOUT_MS = 60_000

const SYSTEM_PROMPT = `You compress a PDF form's extracted text into a dense summary for another LLM that will help a user fill the form.

Rules:
- Output at most ~250 words total.
- Keep information the filling assistant needs: form purpose, sections, what each section asks for, any notable constraints or instructions (language, deadlines, units).
- Omit legal boilerplate, page numbers, headers, footers, URLs.
- Preserve section titles verbatim when the form uses them.
- Plain text; bullet points per section are fine.`

const generateDelimiter = (): string => {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `PAGE_${hex}`
}

const renderPages = ({ pages, delimiter }: { pages: SummarizePage[]; delimiter: string }): string => {
  const joined = pages.map((page) => `--- ${delimiter} ${page.page} ---\n${page.content.trim()}`).join('\n\n')
  if (joined.length <= MAX_INPUT_CHARS) {
    return joined
  }
  return `${joined.slice(0, MAX_INPUT_CHARS)}\n\n[truncated]`
}

// A provider message can quote the submitted page text, so only its class and status are logged.
const describeProviderFailure = (error: unknown): string => {
  const failure = RetryError.isInstance(error) ? error.lastError : error
  const name = failure instanceof Error ? failure.name : 'unknown'
  const status = getUpstreamStatus(failure)
  return status === null ? name : `${name}:${status}`
}

export const summarizePostHandler = async ({ request }: { request: Request }): Promise<Response> => {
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
    maxBytes: MAX_BODY_BYTES,
    schema: SummarizeRequestSchema,
    schemaErrorMessage: 'Body does not match { name?, pages: [{ page, content }], language_label? }',
  })
  if (!body.success) {
    return Response.json(body.body satisfies ServerErrorBody, { status: body.status })
  }

  if (!rateLimiter.isReady()) {
    monitoring.error('summarize.blocked_system_failure', {
      ip_hash: null,
      detail: rateLimiter.statusDetail(),
    })
    return Response.json(
      { error: 'service_unavailable', reason: 'rate_limit_unavailable' } satisfies ServerErrorBody,
      { status: 503 },
    )
  }
  const decision = await (async (): Promise<RateLimitDecision> => {
    try {
      return await rateLimiter.check({
        bucket: resolution.bucket,
        ipHash,
        lifetime: resolution.lifetime,
      })
    } catch (error) {
      const detail = normalizeError(error)
      monitoring.error('summarize.rate_limit_threw', { ip_hash: ipHash, detail })
      return { allowed: false, reason: 'system_failure', detail: `threw:${detail}` }
    }
  })()
  if (!decision.allowed) {
    switch (decision.reason) {
      case 'system_failure':
        monitoring.error('summarize.blocked_system_failure', {
          ip_hash: ipHash,
          detail: decision.detail,
        })
        return Response.json(
          { error: 'service_unavailable', reason: 'rate_limit_unavailable' } satisfies ServerErrorBody,
          { status: 503 },
        )
      case 'lifetime':
        return Response.json({ error: 'rate_limited', reason: decision.reason } satisfies ServerErrorBody, {
          status: 429,
        })
      default:
        decision satisfies never
        return Response.json(
          { error: 'service_unavailable', reason: 'rate_limit_unavailable' } satisfies ServerErrorBody,
          { status: 503 },
        )
    }
  }

  const delimiter = generateDelimiter()
  const docName = body.data.name ?? 'unknown'
  const languageLabel = body.data.language_label ?? 'English'
  const userPrompt = `Document name: ${docName}\nResponse language: ${languageLabel}\nPage delimiter: ${delimiter}\n\n${renderPages({ pages: body.data.pages, delimiter })}`

  const summary = await (async (): Promise<
    { success: true; text: string } | { success: false; detail: string }
  > => {
    try {
      const generated = await generateText({
        model: buildLanguageModel({ model: resolution.model, apiKey: resolution.apiKey }),
        system: SYSTEM_PROMPT,
        prompt: userPrompt,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        maxRetries: 1,
        abortSignal: AbortSignal.any([visitorSignal, AbortSignal.timeout(TIMEOUT_MS)]),
      })
      return { success: true, text: generated.text }
    } catch (error) {
      return { success: false, detail: describeProviderFailure(error) }
    }
  })()
  if (!summary.success) {
    if (visitorSignal.aborted) {
      monitoring.info('summarize.aborted', { ip_hash: ipHash })
    } else {
      monitoring.error('summarize.failed', { ip_hash: ipHash, detail: summary.detail })
    }
    const unavailable = { error: 'service_unavailable', reason: 'upstream_error' } satisfies ServerErrorBody
    return Response.json(unavailable, { status: 503 })
  }

  monitoring.info('summarize.done', {
    ip_hash: ipHash,
    input_chars: userPrompt.length,
    output_chars: summary.text.length,
    language: languageLabel,
  })

  return Response.json({ summary: summary.text })
}

export const Route = createFileRoute('/api/summarize')({
  server: {
    handlers: {
      POST: summarizePostHandler,
    },
  },
})
