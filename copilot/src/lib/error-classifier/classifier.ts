// Error classification for the chat-level error banner. Works off HTTP status
// codes (recovered from the error object or from a JSON envelope we inject on
// the server side when the SDK rebuilds stream errors without a status code).

import { APICallError } from 'ai'
import type { ServerErrorBody } from '../api_envelope'

// Maps every server-side error kind (the discriminator on the shared
// ServerErrorBody) to the HTTP status the route returned. `satisfies
// Record<ServerErrorBody['error'], number>` enforces coverage at compile
// time — adding a new kind to ServerErrorBody fails the build until this
// map gains the matching entry.
const SERVER_ERROR_TO_STATUS = {
  forbidden_blocked: 403,
  forbidden_origin: 403,
  rate_limited: 429,
  service_unavailable: 503,
  bad_request: 400,
  payload_too_large: 413,
  unsupported_media_type: 415,
} as const satisfies Record<ServerErrorBody['error'], number>

const isServerErrorKey = (value: string): value is ServerErrorBody['error'] =>
  Object.hasOwn(SERVER_ERROR_TO_STATUS, value)

export type KnownErrorKind =
  | 'authentication'
  | 'server'
  | 'demo_rate_limited'
  | 'service_unavailable'
  | 'unreadable_reply'

// Detects upstream / infra error pages (DO App Platform 503, generic load
// balancer HTML, etc.) where `error.message` is the raw HTML response body.
// These payloads have no useful content for the user and must NEVER be
// rendered as-is — show a clean "service unavailable" panel instead.
export const isUpstreamHtmlError = (message: string): boolean => {
  const trimmed = message.trim().toLowerCase()
  if (trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html')) {
    return true
  }
  // DO App Platform's "failed to forward" 503 page — the canonical case
  // when the App container is unreachable (Valkey timeout cascade,
  // health-check failure, deploy in progress, etc.).
  return trimmed.includes('via_upstream') || trimmed.includes('app platform failed to forward')
}

export type StreamErrorEnvelope = { statusCode: number; message: string }

export const getUpstreamStatus = (value: unknown): number | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  if ('statusCode' in value && typeof value.statusCode === 'number') {
    return value.statusCode
  }
  if ('status' in value && typeof value.status === 'number') {
    return value.status
  }
  if ('cause' in value) {
    return getUpstreamStatus(value.cause)
  }
  return null
}

const LOGGED_REFUSAL_CHARS = 200

// What a log may hold of a failed model request. Only a provider's own refusal keeps its
// message: other errors quote the reply they could not read, or the key they could not send.
export const describeProviderError = (error: unknown): { status: number | null; detail: string } => {
  const status = getUpstreamStatus(error)
  const isRefusal = APICallError.isInstance(error) && status !== null && status >= 400
  if (isRefusal) {
    return { status, detail: `${error.name}: ${error.message.slice(0, LOGGED_REFUSAL_CHARS)}` }
  }
  return { status, detail: error instanceof Error ? error.name : typeof error }
}

export const parseStreamErrorMessage = (message: string): StreamErrorEnvelope | null => {
  try {
    const parsed: unknown = JSON.parse(message)
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }
    if (
      'statusCode' in parsed &&
      typeof parsed.statusCode === 'number' &&
      'message' in parsed &&
      typeof parsed.message === 'string'
    ) {
      return { statusCode: parsed.statusCode, message: parsed.message }
    }
    // /api/chat 4xx bodies use { error, message } with the status on the HTTP
    // response itself; the AI SDK sometimes serializes only the body into the
    // thrown Error. Recognise the known error tokens so classifyError can pick
    // up the right kind even when statusCode is missing from the envelope.
    if ('error' in parsed && typeof parsed.error === 'string' && isServerErrorKey(parsed.error)) {
      const messageField = 'message' in parsed && typeof parsed.message === 'string' ? parsed.message : ''
      return { statusCode: SERVER_ERROR_TO_STATUS[parsed.error], message: messageField }
    }
    return null
  } catch {
    return null
  }
}

export const getErrorDisplayMessage = (error: Error): string => {
  const envelope = parseStreamErrorMessage(error.message)
  if (envelope) return envelope.message.trim() || `HTTP ${envelope.statusCode}`
  return error.message.trim()
}

export const isUnreadableReplyStatus = (status: number): boolean => status >= 200 && status < 300

export const classifyError = (error: Error): KnownErrorKind | null => {
  // Upstream HTML check first — these are infra errors where the App
  // container itself is unreachable, so neither the JSON envelope nor the
  // direct status path applies. Routing to `service_unavailable` keeps the
  // raw HTML out of the UI entirely.
  if (isUpstreamHtmlError(error.message)) {
    return 'service_unavailable'
  }
  // Both hosted and browser-direct streams can wrap an SDK error. A 2xx
  // here means the response arrived but the SDK could not read the reply.
  const envelope = parseStreamErrorMessage(error.message)
  if (envelope !== null) {
    if (isUnreadableReplyStatus(envelope.statusCode)) {
      return 'unreadable_reply'
    }
    if (envelope.statusCode === 429) {
      return 'demo_rate_limited'
    }
    if (envelope.statusCode === 401) {
      return 'authentication'
    }
    if (envelope.statusCode >= 500 && envelope.statusCode < 600) {
      return 'server'
    }
    return null
  }
  // Fall-through: the status came directly off an AI SDK APICallError.
  // That's the BYOK path (stream runs browser-to-provider). 401 = user's
  // own key was rejected -> auth panel. 5xx = infra. A raw 429 here means
  // the user's own provider is throttling their key, not that the demo is
  // capped -- let it drop to the generic panel so the raw provider message
  // is shown. We never blame the demo for a BYOK user's rate limit.
  const status = getUpstreamStatus(error)
  if (status === null) {
    // The AI SDK may forward only the provider-utils message through the stream.
    return error.message === 'Failed to process successful response' ? 'unreadable_reply' : null
  }
  if (isUnreadableReplyStatus(status)) return 'unreadable_reply'
  if (status === 401) {
    return 'authentication'
  }
  if (status >= 500 && status < 600) {
    return 'server'
  }
  return null
}

// Used by the hosted and BYOK transports to serialize a stream-level error
// with its upstream HTTP status so the client can still recover the status
// after the AI SDK rebuilds the error as a plain Error.
export const formatStreamError = (error: unknown): string => {
  const status = getUpstreamStatus(error)
  const message = error instanceof Error ? error.message : String(error)
  if (status !== null) {
    return JSON.stringify({ statusCode: status, message })
  }
  return message
}
