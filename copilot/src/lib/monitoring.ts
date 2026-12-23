// Typed monitoring interface. Every log site goes through `monitoring.info /
// warn / error / debug` with a string-literal event name and a payload whose
// shape is validated at compile time against the event dictionary below. The
// `[copilot]` prefix lives here once, not at each call site.
//
// This module is also the single place where log visibility is gated:
// error() always runs so real failures stay visible in production without any
// flag flip; info / warn / debug are gated on VITE_ENABLE_DEVTOOLS so regular
// visitors don't see internal telemetry in their console. Vite substitutes
// the env literal at build time, so the gated branches tree-shake in
// production.
//
// The @simplepdf/embed bridge needs a BridgeLogger it can call
// unconditionally (it doesn't know about the devtools flag). `bridgeLogger`
// below is the adapter: same always-on-error / gated-chatty behaviour as
// `monitoring`, reshaped into the BridgeLogger contract. That keeps the
// gating decision in one file.

import type { BridgeError, BridgeLogger, LogPayload } from '@simplepdf/embed'
import type { FinishReason } from 'ai'
import type { ChatMode } from '../server/tools'
import type { ModelTarget } from './byok'

type RateLimitReason = 'lifetime' | 'system_failure'

// Full event dictionary. Adding a new call site = add a new entry here. The
// key is the event name, the value is the payload shape. Every field is
// serialisable; Errors are normalised to `{ detail: string }` or similar at
// the call site before being passed in.
export type EventPayloads = {
  // demo_config.ts (server)
  'demo_config.invalid': { detail: string }
  'demo_config.transcription_key_missing': Record<string, never>

  // rate_limit.ts (server)
  'rate_limit.check_threw': { ip_hash: string; detail: string }
  'rate_limit.in_memory_mode': Record<string, never>
  'rate_limit.redis_ready': Record<string, never>
  'rate_limit.redis_error': { detail: string }

  // chat.ts (server)
  'chat.aborted': { ip_hash: string; elapsed_ms: number }
  'chat.timed_out': { ip_hash: string; elapsed_ms: number }
  'chat.blocked_system_failure': { ip_hash: string | null; detail: string }
  'chat.rate_limited': { ip_hash: string; reason: RateLimitReason }
  'chat.finished': {
    ip_hash: string
    input_tokens: number | undefined
    output_tokens: number | undefined
    cached_input_tokens: number | undefined
    elapsed_ms: number
  }
  'chat.provider_failed': {
    ip_hash: string
    provider: ModelTarget['provider']
    status: number | null
    detail: string
  }
  'chat.streaming': {
    ip_hash: string
    counted_against_limit: boolean
    remaining_lifetime: number | null
    message_count: number
    language: string
    chat_mode: ChatMode
  }

  // misbehavior.ts (server)
  'misbehavior.flagged': { ip_hash: string; reason: 'non_browser_origin' }

  // transcribe.ts (server)
  'transcribe.missing_key': { ip_hash: string }
  'transcribe.blocked_system_failure': { ip_hash: string | null; detail: string }
  'transcribe.rate_limit_threw': { ip_hash: string; detail: string }
  'transcribe.empty': { ip_hash: string; bytes: number }
  'transcribe.cancelled': { ip_hash: string }
  'transcribe.failed': { ip_hash: string; detail: string }
  'transcribe.done': {
    ip_hash: string
    bytes: number
    elapsed_ms: number
  }

  // chat_pane.tsx (client)
  'chat.error': { detail: string }
  'chat.finalisation_failed': { code: BridgeError['code'] }
  'chat.tool_call': { tool_name: string; input: Record<string, unknown> }
  'chat.tool_done': { tool_name: string; elapsed_ms: number; data: unknown }
  'chat.tool_failed': {
    tool_name: string
    elapsed_ms: number
    input: Record<string, unknown>
    error: { code: string; message: string }
  }
  'chat.queued_tool_execution_failed': { detail: string }
  'chat.preview_reencode_failed': { detail: string }
  'chat.tool_result_discarded': { tool_name: string; elapsed_ms: number }
  'chat.field_hint_dropped': Record<string, never>
  'chat.reply_cut_off': { tool_names: string[] }
  'chat.reply_interrupted': { tool_names: string[]; finish_reason: FinishReason | null }
  'chat.superseded_source_sent': { builds: number }
  'chat.thinking_ran_out': { output_tokens: number | undefined }
  'chat.answer_without_thinking_failed': { status: number | null; detail: string }
  'chat.build_budget_spent': { refusals: number }
  'chat.send_without_destination_dropped': Record<string, never>
  'chat.lint_shortened_for_cap': { excess_bytes: number; kept_findings: number | null }
  'chat.preview_dropped_for_cap': { request_bytes: number }
  'chat.turn_start': Record<string, never>
  'chat.first_token': { elapsed_ms: number }
  'chat.turn_done': { elapsed_ms: number }

  // byok_transport.ts (client)
  'byok.stream_error': { detail: string }
  'byok.system_prompt_built': {
    provider: string
    model: string
    instructions_mode: 'append' | 'replace' | null
    instructions_length: number
    system_prompt_length: number
    max_output_tokens: number | undefined
  }

  // key_vault.ts (client)
  'byok_vault.schema_mismatch': { detail: string }
  'byok_vault.loaded': {
    credential_count: number
    active: string | null
    active_has_custom_instructions: boolean
    active_instructions_mode: 'append' | 'replace' | null
    active_instructions_length: number
  }
  'byok_vault.credential_saved': {
    key: string
    has_custom_instructions: boolean
    instructions_mode: 'append' | 'replace' | null
    instructions_length: number
  }
  'byok_vault.stt_saved': { key: string }
  'byok_vault.load_failed': { detail: string }
  'byok_vault.save_failed': { detail: string }
  'byok_vault.clear_failed': { detail: string }
  'byok_vault.touch_failed': { detail: string }

  // chat_pane.tsx (client) — picker apply checkpoints
  'byok.apply_pending': {
    provider: string
    model: string
    has_custom_instructions: boolean
    instructions_mode: 'append' | 'replace' | null
    instructions_length: number
  }

  // The @simplepdf/embed bridge logs its own iframe.* / editor.* events through
  // `bridgeLogger` below (the BridgeLogger contract, with free-form event names),
  // not through this typed monitoring map.

  // routes/index.tsx (client)
  'base_domain.invalid': { raw: string }
}

export type EventName = keyof EventPayloads

const PREFIX = '[copilot]'
const BRIDGE_PREFIX = '[copilot:bridge]'

const DEVTOOLS_ENABLED = import.meta.env.VITE_ENABLE_DEVTOOLS === 'true'

// Gated print: swallowed unless VITE_ENABLE_DEVTOOLS is set. Used for info,
// warn, debug. Vite folds DEVTOOLS_ENABLED to a literal at build time so the
// body tree-shakes out in production.
const print = (prefix: string, sink: typeof console.info, event: string, payload: LogPayload): void => {
  if (!DEVTOOLS_ENABLED) {
    return
  }
  sink(`${prefix} ${event}`, payload)
}

// Always-on print: real failures stay visible in production without any
// flag flip.
const printError = (prefix: string, event: string, payload: LogPayload): void => {
  console.error(`${prefix} ${event}`, payload)
}

export const monitoring = {
  info: <E extends EventName>(event: E, payload: EventPayloads[E]): void =>
    print(PREFIX, console.info, event, payload),
  warn: <E extends EventName>(event: E, payload: EventPayloads[E]): void =>
    print(PREFIX, console.warn, event, payload),
  error: <E extends EventName>(event: E, payload: EventPayloads[E]): void =>
    printError(PREFIX, event, payload),
  debug: <E extends EventName>(event: E, payload: EventPayloads[E]): void =>
    print(PREFIX, console.debug, event, payload),
}

export const normalizeError = (error: unknown): string => {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`
  }
  return String(error)
}

// Adapter so the @simplepdf/embed bridge can call a logger unconditionally
// without knowing about the devtools flag. Same gating policy: error always
// prints, info / warn / debug only when VITE_ENABLE_DEVTOOLS is on. The
// `[copilot:bridge]` prefix keeps bridge-sourced logs visually distinct
// from application logs.
export const bridgeLogger: BridgeLogger = {
  debug: (event, payload) => print(BRIDGE_PREFIX, console.debug, event, payload),
  info: (event, payload) => print(BRIDGE_PREFIX, console.info, event, payload),
  warn: (event, payload) => print(BRIDGE_PREFIX, console.warn, event, payload),
  error: (event, payload) => printError(BRIDGE_PREFIX, event, payload),
}
