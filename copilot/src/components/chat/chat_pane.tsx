import { type Chat, useChat } from '@ai-sdk/react'
import type {
  BridgeError,
  BridgeResult,
  DocumentContentPage,
  DocumentContentResult,
  FieldRecord,
} from '@simplepdf/embed'
import { OVERLAY_TOOL_TYPES } from '@simplepdf/embed/protocol'
import type { EmbedActions } from '@simplepdf/react-embed-pdf'
import type { EmbedTools, SimplePDFToolName } from '@simplepdf/react-embed-pdf/ai-sdk'
import { getRouteApi } from '@tanstack/react-router'
import { generateId, getToolName, isToolUIPart, type UIMessage } from 'ai'
import { ArrowRight, ArrowUp, CircleAlert, FileText, LoaderCircle, Mic, Plus, Square, X } from 'lucide-react'
import {
  type ReactElement,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useStickToBottom } from 'use-stick-to-bottom'
import {
  type ByokConfig,
  type ByokSttConfig,
  type CredentialKey,
  credentialKey,
  dispatchSttUnderFreshCredential,
  EMPTY_VAULT,
  findProvider,
  loadVault,
  removeCredential,
  removeSttCredential,
  STALE_DAYS,
  saveCredential,
  saveSttCredential,
  sttCredentialKey,
  touchLastUsed,
  type Vault,
} from '../../lib/byok'
import { createChatTransport } from '../../lib/chat_transport'
import {
  type ChatDestination,
  changeCredential,
  createSessionChat,
  createTurnController,
  describeDestination,
  type ExecuteToolCall,
  rememberConversation,
  resolveChatDestination,
  sendFieldHint,
  sendVisitorMessage,
  type TurnController,
} from '../../lib/chat_turn'
import { DEMO_MODELS } from '../../lib/demo/demo_model'
import { type FormId, getChatMode, getFormsForLocale } from '../../lib/demo/forms'
import { classifyError } from '../../lib/error-classifier'
import { getLanguageByCode } from '../../lib/languages'
import { IS_DEMO_MODE } from '../../lib/mode'
import { monitoring, normalizeError } from '../../lib/monitoring'
import {
  type Attachment,
  bindImages,
  imageReference,
  type LocalImage,
  loadImage,
  MAX_IMAGES,
  MAX_TOTAL_BYTES,
  pastedImages,
} from '../../lib/tools/build_images'
import {
  FINALISATION_ACTION,
  isCopilotToolName,
  pinCopilotFlags,
  toolResultCapabilities,
} from '../../lib/tools/definitions'
import {
  composeMiddleware,
  type MiddlewareContext,
  type ToolInput,
  type ToolMiddleware,
} from '../../lib/tools/middleware'
import { reencodeBuildPreview } from '../../lib/tools/preview_image'
import { hasOutstandingToolCalls, settleAbandonedToolCalls } from '../../lib/tools/tool_call_state'
import {
  BUILD_PDF_TOOL_NAME,
  isBuildStart,
  omitPreviewImage,
  readPreviewImage,
  toToolErrorText,
  wrapToolData,
} from '../../lib/tools/tool_output'
import type { TranscribeClientErrorCode, TranscribeFnResult } from '../../lib/voice/error_codes'
import { isAcceptedRecordingMime, RECORDING_MAX_BYTES } from '../../lib/voice/recording_format'
import {
  isChatAvailable,
  resolveChat,
  resolveMicAction,
  resolveStt,
  type SttResolution,
  sttDestination,
  type TranscriptionDestination,
} from '../../lib/voice/resolve_capability'
import { transcribeByokStreaming } from '../../lib/voice/transcribe_byok_streaming'
import { transcribeClient } from '../../lib/voice/transcribe_client'
import { voiceErrorTranslationKey } from '../../lib/voice/voice_error_translation_key'
import type { DemoGate, ModelTab } from '../../routes/index'
import { DocumentModal } from '../demo/document_modal'
import { ErrorBanner, RateLimitPanel } from '../error_banner'
import { FormPicker } from '../form_picker'
import type { ChatNotice } from '../layout'
import { isMobileLayout, subscribeToLayout } from '../ui/mobile_layout'
import { ChatLLMMessage } from './chat_llm_message'
import { ChatPaneHeader } from './chat_pane_header'
import { replyNotice } from './chat_reply'
import { ChatUserMessage } from './chat_user_message'
import { useAudioRecorder } from './hooks/use_audio_recorder'
import { type FieldAddedEvent, useDetectUserAddedField } from './hooks/use_detect_user_added_field'
import { useVoiceInputSupport } from './hooks/use_voice_input_support'
import { ModelPicker } from './model_picker'
import { ChatExamples, ModeCards, SuggestedPrompts } from './suggested_prompts'
import { ThinkingIndicator } from './thinking_indicator'
import { type FinalisationState, TOOLBAR_OPTIONS, Toolbar, type ToolbarTool } from './toolbar'
import { VoiceInputBar } from './voice_input_bar'

// Client-side UX cap on recording length. Paid cost is bounded by the
// per-share turn charge, not this timer (see plan D10); on reaching it the
// recorder auto-stops and transcribes exactly as if Stop was pressed.
const VOICE_MAX_DURATION_MS = 120_000

const voiceFailure = (code: TranscribeClientErrorCode): TranscribeFnResult => ({
  success: false,
  error: { code, message: code },
})

// The draft during/after dictation = whatever the user had typed before
// recording (the prefix) + the transcript. Streaming deltas keep replacing the
// transcript part; the prefix is never clobbered.
const joinVoiceDraft = (prefix: string, transcript: string): string =>
  prefix.trim() === '' ? transcript : `${prefix} ${transcript}`

const homeRoute = getRouteApi('/')

type ChatPaneProps = {
  // The agentic tools (for the LLM) + imperative actions (for direct calls), both
  // bound to the live editor by useEmbed. resetKey identifies the editor instance
  // (it changes on a form / locale / url remount) so the field-detection poll knows
  // when the document context changed.
  tools: EmbedTools
  actions: EmbedActions
  resetKey: string
  isReady: boolean
  onViewPdf: () => void
  onNotice: (notice: ChatNotice) => void
  requiresUserUpload: boolean
  language: string
  onLanguageChange: (code: string) => void
  form: FormId
  demoGate: DemoGate
  // True while the user's cursor is over the editor iframe. Used as an
  // additional gate on the FieldAddedHint poll so we stop hitting the
  // iframe the moment the user moves their cursor elsewhere (e.g. into
  // the chat panel). See the `pointerenter` / `pointerleave` hookup in
  // routes/index.tsx for the rationale and the "workaround" comment.
  isCursorOverEditor: boolean
  // Delivers each SUBMISSION_SENT of the current editor as it arrives; returns the
  // unsubscribe.
  subscribeToSubmissions: (listener: () => void) => () => void
}

// In-memory chat store keyed by the conversation key: the editor (a bundled
// form, or a ?url= document) and the language. Survives component remounts but
// intentionally resets on page reload. Switching locale starts a fresh thread
// in the new language and restores the previous one on switch-back; a ?url=
// document and the bundled form of the same slot never share a history. The
// same key names the SDK chat, so what is restored and what is persisted are
// one conversation. It stays local: it can carry a document URL. Capped at
// MAX_TRACKED_CONVERSATIONS with LRU eviction.
//
// Why not the editor's document_id: a SimplePDF document_id is content-derived
// (binary hash of the loaded PDF). When the user merges a new page in via the
// editor's "Add document" button, the document changes and so does its id; the
// chat would reset mid-session on a routine merge. The editor key only changes
// when the visitor picks another form, locale or document.
type ChatHistory = { messages: UIMessage[]; images: (LocalImage & { messageId: string })[] }
const chatHistoryStore = new Map<string, ChatHistory>()

const toToolInput = (value: unknown): ToolInput => {
  if (typeof value !== 'object' || value === null) {
    return {}
  }
  return Object.fromEntries(Object.entries(value))
}

const MAX_CONTENT_CHARS_PER_PAGE = 1200
const MAX_CONTENT_PAGES = 1

type CompactedField = {
  id: string
  type: string
  page: number
  value?: string
  name?: string
  options?: string[]
}

type CompactedDocumentContent = { name: string | null; pages: DocumentContentPage[] }

const isToolbarTool = (value: unknown): value is ToolbarTool =>
  value === null || (typeof value === 'string' && OVERLAY_TOOL_TYPES.some((candidate) => candidate === value))

type PlacementTool = Exclude<ToolbarTool, null>

// "New field added" hint, tagged via UIMessage.metadata so the renderer is
// an O(1) metadata check (no prefix string coupling). The text remains
// human-readable for the LLM's context window; the metadata carries the
// structured payload for the UI.
//
// `tools` is one entry per added field (so length === delta). Same type
// repeated indicates a same-type batch; mixed types indicate a mixed
// batch (TEXT + SIGNATURE in one drop window, for instance). The UI
// dedupes for icon rendering.
type NewFieldHintMetadata = { kind: 'new_field_hint'; tools: PlacementTool[]; delta: number }

// Derived from the package's overlay-tool vocabulary so a new editor overlay type
// flows through without restating the literal set here.
const PLACEMENT_TOOLS: readonly PlacementTool[] = OVERLAY_TOOL_TYPES
const isPlacementTool = (value: unknown): value is PlacementTool =>
  typeof value === 'string' && PLACEMENT_TOOLS.some((candidate) => candidate === value)

const buildNewFieldMessage = ({
  tools,
}: {
  tools: PlacementTool[]
}): { text: string; metadata: NewFieldHintMetadata } => {
  const delta = tools.length
  const uniqueTools = Array.from(new Set(tools))
  const text = ((): string => {
    if (delta === 1) {
      return `A new ${tools[0]} field was just added to the document. Please continue helping me with it.`
    }
    if (uniqueTools.length === 1) {
      return `${delta} new ${uniqueTools[0]} fields were just added to the document. Please continue helping me with them.`
    }
    const breakdown = uniqueTools
      .map((tool) => `${tools.filter((t) => t === tool).length} ${tool}`)
      .join(', ')
    return `${delta} new fields were just added to the document (${breakdown}). Please continue helping me with them.`
  })()
  return { text, metadata: { kind: 'new_field_hint', tools, delta } }
}

const readFieldHintMetadata = (message: UIMessage): { tools: PlacementTool[]; delta: number } | null => {
  const meta = message.metadata
  if (typeof meta !== 'object' || meta === null) {
    return null
  }
  if (!('kind' in meta) || meta.kind !== 'new_field_hint') {
    return null
  }
  if (!('tools' in meta) || !Array.isArray(meta.tools)) {
    return null
  }
  const tools = meta.tools.filter(isPlacementTool)
  if (tools.length === 0) {
    return null
  }
  return { tools, delta: tools.length }
}

// --- Middleware factories for the tool executor -------------------------
// Each layer is host policy (demo-specific); none of them live inside the
// @simplepdf/embed package. Adding / removing / replacing them is a one-line
// change to the `composeMiddleware` call below.

// Compresses get_fields output to drop noise (redundant name == field_id,
// empty values), truncates get_document_content to stay inside the
// shared-key token budget, and re-encodes the build preview image, or leaves it
// out for a provider that cannot read it. On BYOK the document-content path is
// unbounded.
const createCompactionMiddleware = ({
  turns,
  onBuildPreview,
  demoGate,
}: {
  turns: TurnController
  onBuildPreview: (image: string | undefined) => void
  demoGate: () => DemoGate
}): ToolMiddleware => {
  const compactFields = (fields: FieldRecord[]): CompactedField[] =>
    fields.map((field) => {
      const base: CompactedField = { id: field.fieldId, type: field.type, page: field.page }
      if (field.value !== null && field.value !== '') {
        base.value = field.value
      }
      if (field.name !== null && field.name !== '' && field.name !== field.fieldId) {
        base.name = field.name
      }
      if (field.options !== null) {
        base.options = field.options
      }
      return base
    })
  const truncatePages = (pages: DocumentContentPage[]): DocumentContentPage[] => {
    const kept: DocumentContentPage[] = pages.slice(0, MAX_CONTENT_PAGES).map((page) => ({
      page: page.page,
      content:
        page.content.length > MAX_CONTENT_CHARS_PER_PAGE
          ? `${page.content.slice(0, MAX_CONTENT_CHARS_PER_PAGE)}… [truncated]`
          : page.content,
    }))
    if (pages.length > MAX_CONTENT_PAGES) {
      kept.push({
        page: -1,
        content: `[${pages.length - MAX_CONTENT_PAGES} more page(s) omitted to stay within token budget]`,
      })
    }
    return kept
  }
  return async ({ toolName }, next) => {
    const turn = turns.current()
    const result = await next()
    if (!result.success) {
      return result
    }
    switch (toolName) {
      case 'getFields':
        if (!hasFieldsShape(result.data)) {
          return result
        }
        return { success: true, data: { fields: compactFields(result.data.fields) } }
      case 'getDocumentContent': {
        if (!hasDocumentContentShape(result.data)) {
          return result
        }
        const name = result.data.name === '' ? null : result.data.name
        const destination = turn?.destination ?? null
        const isBrowserDirect =
          destination !== null && describeDestination({ destination, demoGate: demoGate() }).browserDirect
        const pages = isBrowserDirect ? result.data.pages : truncatePages(result.data.pages)
        const compacted: CompactedDocumentContent = { name, pages }
        return { success: true, data: compacted }
      }
      case BUILD_PDF_TOOL_NAME: {
        // Keep the latest page locally even when the provider cannot take images.
        if (
          turn !== null &&
          turns.current() === turn &&
          typeof result.data === 'object' &&
          result.data !== null &&
          'preview' in result.data
        ) {
          const preview = readPreviewImage(result.data)
          onBuildPreview(preview?.image ? preview.imageDataUrl : undefined)
        }
        const destination = turn?.destination ?? null
        const target =
          destination === null ? null : describeDestination({ destination, demoGate: demoGate() }).target
        if (!toolResultCapabilities(target).withPreviewImage) {
          return { success: true, data: omitPreviewImage(result.data) }
        }
        return { success: true, data: await reencodeBuildPreview(result.data) }
      }
      case 'batchSetFieldValues':
      case 'createField':
      case 'deleteFields':
      case 'deletePages':
      case 'detectFields':
      case 'download':
      case 'focusField':
      case 'getAnnotatedPage':
      case 'getDocumentation':
      case 'goTo':
      case 'movePage':
      case 'rotatePage':
      case 'selectTool':
      case 'setFieldValue':
      case 'submit':
        return result
      default:
        toolName satisfies never
        return result
    }
  }
}

// Runtime narrowing over BridgeResult payloads. The executor returns
// `BridgeResult<unknown>` by design (the bridge itself doesn't validate
// per-tool shapes. that's the tools-router / middleware concern), so the
// compaction middleware verifies the expected shape before touching the
// data. A future middleware that rewrites the payload simply bypasses
// compaction instead of crashing on undefined .fields / .pages.
const hasFieldsShape = (data: unknown): data is { fields: FieldRecord[] } => {
  if (typeof data !== 'object' || data === null || !('fields' in data)) {
    return false
  }
  return Array.isArray(data.fields)
}

const hasDocumentContentShape = (data: unknown): data is DocumentContentResult => {
  if (typeof data !== 'object' || data === null) {
    return false
  }
  if (!('name' in data) || !('pages' in data)) {
    return false
  }
  return typeof data.name === 'string' && Array.isArray(data.pages)
}

// Sync the host app's toolbar UI whenever the LLM picks a tool.
const createToolbarSyncMiddleware =
  ({ onChange }: { onChange: (tool: ToolbarTool) => void }): ToolMiddleware =>
  async ({ toolName, input }, next) => {
    const result = await next()
    if (toolName === 'selectTool' && result.success) {
      const nextTool = isToolbarTool(input.tool) ? input.tool : null
      onChange(nextTool)
    }
    return result
  }

// Model-facing results of tool calls the visitor abandoned before they finished.
const SWITCHED_EDITOR_REASON = 'Cancelled: the user moved to another document before this finished.'
const STOPPED_REASON = 'Cancelled: the user stopped this turn.'
const PROVIDER_CHANGED_REASON = 'Cancelled: the user changed the AI provider before this finished.'

// What a failed finalisation shows: the fields it still needs, nothing when there
// was no editor or document to finalise (the model still gets the error), an
// unconfirmed outcome when the editor never answered, else a retry message.
const FAILED_FINALISATION = {
  'bad_request:batch_validation_failed': 'failed',
  'bad_request:download_blocked': 'failed',
  'bad_request:editor_not_ready': 'idle',
  'bad_request:event_not_allowed': 'failed',
  'bad_request:failed_to_load_document': 'failed',
  'bad_request:field_not_found': 'failed',
  'bad_request:invalid_dimensions': 'failed',
  'bad_request:invalid_event_type': 'failed',
  'bad_request:invalid_field_ids': 'failed',
  'bad_request:invalid_field_type': 'failed',
  'bad_request:invalid_input': 'failed',
  'bad_request:invalid_page': 'failed',
  'bad_request:invalid_signature_url': 'failed',
  'bad_request:invalid_tool': 'failed',
  'bad_request:invalid_value': 'failed',
  'bad_request:missing_required_fields': 'required',
  'bad_request:no_document_loaded': 'idle',
  'bad_request:page_not_found': 'failed',
  'bad_request:page_out_of_range': 'failed',
  'bad_request:plan_upgrade_required': 'failed',
  'bad_request:read_only': 'failed',
  'bad_request:signup_required': 'failed',
  'conflict:editor_modified': 'failed',
  'conflict:inspection_state_changed': 'failed',
  'conflict:unmanaged_document': 'failed',
  'forbidden:editing_not_allowed': 'failed',
  'forbidden:origin_not_whitelisted': 'failed',
  'forbidden:recipient_link_used': 'failed',
  'forbidden:whitelist_required': 'failed',
  'not_found:job': 'failed',
  'not_found:job_expired': 'failed',
  'resource:session_limit': 'failed',
  'unexpected:bridge_disposed': 'idle',
  'unexpected:editor_reloaded': 'unconfirmed',
  'unexpected:iframe_not_mounted': 'idle',
  'unexpected:internal_error': 'failed',
  'unexpected:malformed_result': 'failed',
  'unexpected:timeout': 'unconfirmed',
  'unexpected:unknown': 'failed',
} satisfies Record<BridgeError['code'], Exclude<FinalisationState, 'pending'>>

// The toolbar state a finalisation settles in. The bridge also passes newer
// codes of known categories through.
const finalisationOutcome = (result: BridgeResult): Exclude<FinalisationState, 'pending'> =>
  result.success ? 'idle' : (FAILED_FINALISATION[result.error.code] ?? 'failed')

// A confirmation of a submission that timed out clears its message; a newer
// request on screen keeps its own state.
const clearUnconfirmed = (state: FinalisationState): FinalisationState => {
  switch (state) {
    case 'unconfirmed':
      return 'idle'
    case 'idle':
    case 'pending':
    case 'failed':
    case 'required':
      return state
    default:
      state satisfies never
      return state
  }
}

const keepPendingFinalisation = (state: FinalisationState): FinalisationState => {
  switch (state) {
    case 'pending':
      return 'pending'
    case 'idle':
    case 'failed':
    case 'required':
    case 'unconfirmed':
      return 'idle'
    default:
      state satisfies never
      return 'idle'
  }
}

// The deployment's finalisation: the demo downloads, a customer's fork submits,
// and only a submission is confirmed by the editor's SUBMISSION_SENT.
const FINALISATION = ((): {
  request: (actions: EmbedActions) => Promise<BridgeResult>
  confirmedBySubmissionSent: boolean
} => {
  switch (FINALISATION_ACTION.toolName) {
    case 'download':
      return { request: (actions) => actions.download(), confirmedBySubmissionSent: false }
    case 'submit':
      return {
        request: (actions) => actions.submit({ downloadCopy: false }),
        confirmedBySubmissionSent: true,
      }
    default:
      FINALISATION_ACTION.toolName satisfies never
      return { request: (actions) => actions.download(), confirmedBySubmissionSent: false }
  }
})()

// A submission the editor sent, or may have sent (it never answered), still has
// its SUBMISSION_SENT to come; a failed one and a download have none.
type OwedConfirmation = 'sent' | 'unconfirmed'

const owedConfirmation = (result: BridgeResult): OwedConfirmation | null => {
  if (!FINALISATION.confirmedBySubmissionSent) return null
  if (result.success) return 'sent'
  const outcome = finalisationOutcome(result)
  switch (outcome) {
    case 'unconfirmed':
      return 'unconfirmed'
    case 'idle':
    case 'failed':
    case 'required':
      return null
    default:
      outcome satisfies never
      return null
  }
}

// Every caller, the model included, is told an unconfirmed submission may have
// landed instead of being invited to retry.
const toFinalisationResult = (result: BridgeResult): BridgeResult => {
  if (result.success || owedConfirmation(result) !== 'unconfirmed') return result
  return {
    success: false,
    error: {
      ...result.error,
      message:
        'The editor did not confirm the submission in time. It may have gone through: do not resubmit.',
    },
  }
}

const toUnexpectedToolResult = (error: unknown): BridgeResult<null> => {
  const errorMessage = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return {
    success: false,
    error: {
      code: 'unexpected:internal_error',
      message: `Unexpected tool execution failure: ${errorMessage}`,
    },
  }
}

// A browser that cannot open the vault can still use a validated Chat
// provider for this tab. Speech requires a fresh, revocable stored credential.
type ByokState = { kind: 'loading' | 'session' | 'stored'; vault: Vault }

const resolveActiveModelLabel = ({
  byokConfig,
  demoGate,
}: {
  byokConfig: ByokConfig | null
  demoGate: DemoGate
}): string | null => {
  if (byokConfig !== null) {
    const spec = findProvider(byokConfig.provider)
    if (spec.kind !== 'catalog') {
      return byokConfig.model
    }
    return spec.models.find((m) => m.id === byokConfig.model)?.label ?? byokConfig.model
  }
  switch (demoGate.kind) {
    case 'demo':
      return DEMO_MODELS[demoGate.model].label
    case 'byok':
      return null
    default:
      demoGate satisfies never
      return null
  }
}

export const ChatPane = ({
  tools,
  actions,
  resetKey,
  isReady,
  onViewPdf,
  onNotice,
  requiresUserUpload,
  language,
  onLanguageChange,
  form,
  demoGate,
  isCursorOverEditor,
  subscribeToSubmissions,
}: ChatPaneProps) => {
  const { t, i18n } = useTranslation()
  const navigate = homeRoute.useNavigate()
  const search = homeRoute.useSearch()
  const ownDocument = search.url !== undefined || (requiresUserUpload && isReady)
  const switchForm = (next: FormId) => {
    if (next === 'custom' && form === next && !search.url) {
      onViewPdf()
      return
    }
    // A linked document wins on initial load. An explicit choice replaces it.
    void navigate({ search: ({ url: _url, show: _show, ...rest }) => ({ ...rest, form: next }) })
  }
  const mobile = useSyncExternalStore(subscribeToLayout, isMobileLayout, () => false)
  const [buildPreview, setBuildPreview] = useState<{ image?: string; dismissedBy?: string }>({})
  const chatMode = getChatMode(form)
  const createDraft = useState('')
  const fillDraft = useState('')
  const [draft, setDraft] = chatMode === 'create' ? createDraft : fillDraft
  const [pictures, setPictures] = useState<{ items: Attachment[]; skipped: boolean }>({
    items: [],
    skipped: false,
  })
  const attachments = chatMode === 'create' ? pictures.items : []
  const fileInput = useRef<HTMLInputElement>(null)
  const [toolbarTool, setToolbarTool] = useState<ToolbarTool>(null)
  const languageRef = useRef(language)
  languageRef.current = language
  const formRef = useRef(form)
  formRef.current = form
  const demoGateRef = useRef(demoGate)
  demoGateRef.current = demoGate
  // Scroll stickiness matches vercel/ai-chatbot: the hook keeps the view
  // pinned to the bottom of the message list while content streams in, and
  // automatically pauses when the user scrolls up. It resumes once the user
  // scrolls back to the bottom. No manual scrollTo juggling in this file.
  const { scrollRef, contentRef } = useStickToBottom()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const voiceInputSupported = useVoiceInputSupport()
  // Recipient of the frozen recording, for the recording-view disclosure (V1 #7).
  const [voiceDestination, setVoiceDestination] = useState<TranscriptionDestination | null>(null)
  // The STT route is resolved ONCE when recording starts and frozen here, so a
  // recording can't silently change destination and the request gate can detect
  // a mid-recording revoke (P070-02 V4/V5). Set by handleVoiceRecord below.
  const frozenSttRef = useRef<SttResolution | null>(null)
  // History navigation can switch composers while dictation is pending.
  const voiceDraftRef = useRef({ draft, setDraft })
  const handleVoiceTranscribe = useCallback(
    async ({
      blob,
      signal,
      onDelta,
    }: {
      blob: Blob
      signal: AbortSignal
      onDelta: (textSoFar: string) => void
    }): Promise<TranscribeFnResult> => {
      const frozen = frozenSttRef.current
      if (frozen === null || frozen.kind === 'none') {
        return voiceFailure('unauthorized')
      }
      if (frozen.kind === 'demo') {
        // The demo server route streams the transcript as SSE deltas (P070-02
        // Phase 5), same as BYOK — `onDelta` fills the draft live. Demo mode is
        // config-gated server-side, so no entitlement token rides along.
        return transcribeClient({ blob, signal, onDelta })
      }
      // BYOK browser-direct streaming: bounded conversion (single
      // recording-format owner), then dispatch through the request gate so a
      // forgotten key is never used. Deltas stream into the draft as produced.
      if (!isAcceptedRecordingMime(blob.type)) {
        return voiceFailure('unsupported_media_type')
      }
      if (blob.size > RECORDING_MAX_BYTES) {
        return voiceFailure('too_large')
      }
      const audioBytes = new Uint8Array(await blob.arrayBuffer())
      const dispatch = await dispatchSttUnderFreshCredential({
        frozen: frozen.config,
        signal,
        run: (config) =>
          transcribeByokStreaming({ audioBytes, mimeType: blob.type, signal, config, onDelta }),
      })
      switch (dispatch.kind) {
        case 'ran':
          return dispatch.result
        case 'revoked':
        case 'unavailable':
          return voiceFailure('service_unavailable')
        case 'cancelled':
          return voiceFailure('cancelled')
        default:
          dispatch satisfies never
          return voiceFailure('service_unavailable')
      }
    },
    [],
  )
  const handleVoiceTranscriptDelta = useCallback((text: string) => {
    const origin = voiceDraftRef.current
    origin.setDraft(joinVoiceDraft(origin.draft, text))
  }, [])
  const handleVoiceTranscript = useCallback(
    (text: string) => {
      handleVoiceTranscriptDelta(text)
      // The input remounts when the recorder returns to idle.
      if (voiceDraftRef.current.setDraft === setDraft) requestAnimationFrame(() => inputRef.current?.focus())
    },
    [handleVoiceTranscriptDelta, setDraft],
  )
  const voice = useAudioRecorder({
    transcribe: handleVoiceTranscribe,
    onTranscript: handleVoiceTranscript,
    onTranscriptDelta: handleVoiceTranscriptDelta,
    maxDurationMs: VOICE_MAX_DURATION_MS,
  })
  const toolExecutionQueueRef = useRef<Promise<void>>(Promise.resolve())
  const [turns] = useState<TurnController>(createTurnController)
  const isBusyRef = useRef(false)
  // Assigned once useChat is in scope: ends the live turn (its calls, its
  // automatic continuation) and settles what it left pending.
  const abandonLiveTurnRef = useRef<(reason: string) => void>(() => {})
  // BYOK state machine. ByokState is hoisted at module scope above; here we
  // derive the consumer-facing reads (current active config, full vault, and
  // where a new turn may go) once. chatDestinationRef mirrors the destination
  // so a visitor message starts its turn with the latest value (the turn then
  // fixes the destination for every request it leads to). The mid-render
  // assignment cannot move into a useEffect: any event handler firing between
  // render commit and effect-flush would read a stale ref.
  const [byokState, setByokState] = useState<ByokState>({ kind: 'loading', vault: EMPTY_VAULT })
  const byokVault = byokState.vault
  const sessionOnly = byokState.kind === 'session'
  const isVaultLoading = ((): boolean => {
    switch (byokState.kind) {
      case 'loading':
        return true
      case 'session':
      case 'stored':
        return false
      default:
        byokState.kind satisfies never
        return true
    }
  })()
  const chatCapability = useMemo(() => resolveChat({ vault: byokVault, demoGate }), [byokVault, demoGate])
  const byokConfig = ((): ByokConfig | null => {
    switch (chatCapability.kind) {
      case 'byok':
        return chatCapability.config
      case 'demo':
      case 'none':
        return null
      default:
        chatCapability satisfies never
        return null
    }
  })()
  const chatDestination = resolveChatDestination({ chat: chatCapability, isVaultLoading })
  const chatDestinationRef = useRef<ChatDestination | null>(chatDestination)
  chatDestinationRef.current = chatDestination
  // The picker snapshots activeConfig at modal-body mount; opening it
  // before the vault read resolves would freeze the body to "no credential"
  // and force a close-and-reopen to pick up the saved one. Hold the open
  // until the vault load completes; the cold path is sub-millisecond on
  // warm IDB.
  const isModelPickerOpen = search.show === 'model' && !isVaultLoading

  // One-shot vault load on mount. The vault is inherently client-side
  // (IndexedDB), so a TanStack route loader does not fit (the SSR pass
  // cannot read IDB and the loader does not re-run on hydration). The
  // useEffect is the right pattern here. React 18 silently ignores
  // setState after unmount, so no `cancelled` guard is required.
  useEffect(() => {
    void (async () => {
      const result = await loadVault()
      setByokState({
        kind: result.kind === 'unavailable' || result.kind === 'error' ? 'session' : 'stored',
        vault: result.kind === 'loaded' ? result.vault : EMPTY_VAULT,
      })
    })()
  }, [])

  const handleApplyByok = useCallback(
    async (next: ByokConfig): Promise<boolean> => {
      const key = credentialKey(next)
      const replaces = byokVault.credentials[key] ?? null
      if (!sessionOnly && (await saveCredential(next)).kind !== 'saved') return false
      if (changeCredential({ turns, change: { kind: 'apply', config: next, replaces } }).endsLiveTurn) {
        abandonLiveTurnRef.current(PROVIDER_CHANGED_REASON)
      }
      setByokState((current) => {
        const baseVault = current.vault
        const vault: Vault = {
          ...baseVault,
          active: key,
          credentials: { ...baseVault.credentials, [key]: next },
        }
        return { ...current, vault }
      })
      return true
    },
    [turns, sessionOnly, byokVault],
  )

  // Removes the credential at the given key (the one currently displayed in
  // the picker). If it was also active, byok flips to absent; otherwise
  // active is preserved. Mirrors the vault-level semantics so UI and storage
  // stay in lockstep.
  const handleForgetByok = useCallback(
    async (key: CredentialKey): Promise<boolean> => {
      if (!sessionOnly && (await removeCredential(key)).kind !== 'removed') return false
      if (changeCredential({ turns, change: { kind: 'forget', key } }).endsLiveTurn) {
        abandonLiveTurnRef.current(PROVIDER_CHANGED_REASON)
      }
      setByokState((current) => {
        const baseVault = current.vault
        if (!(key in baseVault.credentials)) {
          return current
        }
        const remaining = { ...baseVault.credentials }
        delete remaining[key]
        const nextActiveKey = baseVault.active === key ? null : baseVault.active
        return { ...current, vault: { ...baseVault, active: nextActiveKey, credentials: remaining } }
      })
      return true
    },
    [turns, sessionOnly],
  )

  // Speech and Chat have separate vault slots. Update each only after the write commits.
  const handleApplyStt = useCallback(async (config: ByokSttConfig): Promise<boolean> => {
    const key = sttCredentialKey(config)
    if ((await saveSttCredential(config)).kind !== 'saved') return false
    setByokState((current) => {
      if (current.kind === 'loading') {
        return current
      }
      return {
        ...current,
        vault: {
          ...current.vault,
          sttActive: key,
          sttCredentials: { ...current.vault.sttCredentials, [key]: config },
        },
      }
    })
    return true
  }, [])

  const handleForgetStt = useCallback(async (key: CredentialKey): Promise<boolean> => {
    if ((await removeSttCredential(key)).kind !== 'removed') return false
    setByokState((current) => {
      if (current.kind === 'loading') {
        return current
      }
      const remaining = { ...current.vault.sttCredentials }
      delete remaining[key]
      return {
        ...current,
        vault: {
          ...current.vault,
          sttActive: current.vault.sttActive === key ? null : current.vault.sttActive,
          sttCredentials: remaining,
        },
      }
    })
    return true
  }, [])

  const sttActive: ByokSttConfig | null =
    byokVault.sttActive !== null ? (byokVault.sttCredentials[byokVault.sttActive] ?? null) : null
  const modelTab: ModelTab = search.tab ?? 'chat'
  const handleModelTabChange = useCallback(
    (next: ModelTab): void => {
      void navigate({ search: (prev) => ({ ...prev, tab: next }) })
    },
    [navigate],
  )

  // useChat keeps the last turn's error latched until a new turn starts. We
  // need a local dismissed marker so the "You're now using X / Resume" CTA
  // can clear a stale banner without sending a message. We track by error
  // identity: once the user dismisses a specific Error reference, only that
  // one stays hidden; the next turn produces a new reference and surfaces
  // its banner normally.
  const [dismissedError, setDismissedError] = useState<Error | null>(null)

  const openModelPicker = useCallback((): void => {
    void navigate({
      search: (prev) => ({ ...prev, show: 'model' }),
    })
  }, [navigate])

  const closeModal = useCallback((): void => {
    void navigate({
      search: ({ show: _omit, ...rest }) => rest,
    })
  }, [navigate])

  const [finalisationState, setFinalisationState] = useState<FinalisationState>('idle')
  // The request in flight and how a SUBMISSION_SENT settles it.
  const pendingFinalisation = useRef<{ request: Promise<BridgeResult>; confirm: () => void } | null>(null)
  // The current editor's submissions still owed a SUBMISSION_SENT, oldest first:
  // confirmations carry nothing tying them to a request and arrive in submission
  // order, so the oldest owed one takes the next, and a newer request keeps its
  // own reply. One record per editor: a reply that outlives its editor lands on
  // the old record, which nothing reads.
  const editorConfirmations = useRef<{ owed: OwedConfirmation[] }>({ owed: [] })
  // Per document: an unconfirmed submission answers the model's next submit itself
  // until the editor confirms it or the visitor acts (a click on Submit, a
  // message), so a model retrying on its own never sends a second SUBMIT.
  const heldSubmissions = useRef(new Map<string, BridgeResult>())
  // A bundled form or a linked document is the same one in every language; an upload
  // is a new document per editor.
  const heldDocument = search.url ?? (requiresUserUpload ? resetKey : form)
  const confirmSubmission = (): void => {
    if (!FINALISATION.confirmedBySubmissionSent) return
    const [oldest, ...newer] = editorConfirmations.current.owed
    editorConfirmations.current.owed = newer
    switch (oldest) {
      case undefined:
        pendingFinalisation.current?.confirm()
        return
      case 'sent':
        return
      case 'unconfirmed':
        if (newer.includes('unconfirmed')) return
        heldSubmissions.current.delete(heldDocument)
        setFinalisationState(clearUnconfirmed)
        return
      default:
        oldest satisfies never
    }
  }
  const confirmSubmissionRef = useRef(confirmSubmission)
  confirmSubmissionRef.current = confirmSubmission
  useEffect(() => subscribeToSubmissions(() => confirmSubmissionRef.current()), [subscribeToSubmissions])
  // A replaced editor never sends the confirmations it still owed, nor does one that
  // reloaded (see finalise).
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new resetKey is a new editor.
  useLayoutEffect(
    () => () => {
      editorConfirmations.current = { owed: [] }
    },
    [resetKey],
  )
  const releaseHeldSubmission = useCallback((): void => {
    heldSubmissions.current.delete(heldDocument)
  }, [heldDocument])
  // The demo's Download or a customer's Submit, one at a time: a toolbar click
  // and a model call can overlap, and both await the same editor request,
  // answered by the editor's reply or its confirmation, whichever comes first.
  const finalise = useCallback(async (): Promise<BridgeResult> => {
    const pending = pendingFinalisation.current
    if (pending !== null) return pending.request
    setFinalisationState('pending')
    const editor = editorConfirmations.current
    const confirmation: { arrived: boolean; resolve: (result: BridgeResult) => void } = {
      arrived: false,
      resolve: () => {},
    }
    const confirmed = new Promise<BridgeResult>((resolve) => {
      confirmation.resolve = resolve
    })
    const reply = Promise.resolve()
      .then(() => FINALISATION.request(actions))
      .catch(toUnexpectedToolResult)
    const request = Promise.race([reply, confirmed]).then(toFinalisationResult)
    pendingFinalisation.current = {
      request,
      confirm: () => {
        confirmation.arrived = true
        confirmation.resolve({ success: true, data: null })
      },
    }
    const result = await request
    pendingFinalisation.current = null
    const owed = owedConfirmation(result)
    if (owed !== null && !confirmation.arrived) editor.owed = [...editor.owed, owed]
    if (!result.success && result.error.code === 'unexpected:editor_reloaded') editor.owed = []
    if (owed === 'unconfirmed')
      rememberConversation(heldSubmissions.current, { chatKey: heldDocument, value: result })
    if (!result.success) monitoring.warn('chat.finalisation_failed', { code: result.error.code })
    // An overdue request of a replaced editor settles as a timeout, which is not the next editor's.
    setFinalisationState(editor === editorConfirmations.current ? finalisationOutcome(result) : 'idle')
    return result
  }, [actions, heldDocument])
  const finaliseForModel = useCallback(
    (): Promise<BridgeResult> => Promise.resolve(heldSubmissions.current.get(heldDocument) ?? finalise()),
    [finalise, heldDocument],
  )
  const finaliseForVisitor = useCallback((): void => {
    releaseHeldSubmission()
    void finalise()
  }, [finalise, releaseHeldSubmission])

  const openInfoModal = useCallback((): void => {
    void navigate({
      search: (prev) => ({ ...prev, show: 'info' }),
    })
  }, [navigate])

  const transport = useMemo(
    () =>
      createChatTransport({
        turns,
        getLanguageLabel: () => getLanguageByCode(languageRef.current)?.label ?? 'English',
        getForm: () => formRef.current,
        getDemoGate: () => demoGateRef.current,
        fetchHosted: (input, init) => window.fetch(input, init),
      }),
    [turns],
  )

  // One SDK chat per conversation key (see chatHistoryStore): a switch gives the
  // new conversation a fresh chat restored from the store, with no live call, so
  // late output of the previous chat can never land in it.
  const conversationKey = `${resetKey}|${language}`

  const images = useMemo(() => chatHistoryStore.get(conversationKey)?.images ?? [], [conversationKey])
  const readyImages = attachments.flatMap((item) => ('image' in item ? [item.image] : []))
  const totalBytes =
    images.reduce((sum, image) => sum + image.bytes, 0) +
    readyImages.reduce((sum, image) => sum + image.bytes, 0)
  // A language switch keeps the Create draft but changes the sent images that
  // count toward the conversation's budget.
  const overLimit = images.length + attachments.length > MAX_IMAGES || totalBytes > MAX_TOTAL_BYTES
  const attachmentsReady = !overLimit && attachments.length === readyImages.length
  const addImages = (sources: (File | string)[]) => {
    const items = sources.slice(0, MAX_IMAGES).map((source) => ({ id: generateId(), source }))
    setPictures((current) => {
      const room = Math.max(0, MAX_IMAGES - images.length - current.items.length)
      return { items: [...current.items, ...items.slice(0, room)], skipped: sources.length > room }
    })
  }
  const removeImage = (item: Attachment) => {
    setPictures((current) => ({ items: current.items.filter((a) => a !== item), skipped: false }))
  }
  const nextImage = attachments.find((item) => 'source' in item)
  useEffect(() => {
    if (!nextImage) return
    const controller = new AbortController()
    const { id, source } = nextImage
    void loadImage(source, controller.signal).then((image) => {
      if (controller.signal.aborted) return
      setPictures((current) => {
        if (image && totalBytes + image.bytes > MAX_TOTAL_BYTES) {
          return { items: current.items.filter((item) => item !== nextImage), skipped: true }
        }
        const result = image ? { id, image } : { id, failedUrl: typeof source === 'string' ? source : null }
        return { ...current, items: current.items.map((item) => (item === nextImage ? result : item)) }
      })
    })
    return () => controller.abort()
  }, [nextImage, totalBytes])

  const enqueueToolExecution = useCallback((task: () => Promise<void>): Promise<void> => {
    const nextTask = toolExecutionQueueRef.current.catch(() => undefined).then(task)
    toolExecutionQueueRef.current = nextTask.catch(() => undefined)
    return nextTask
  }, [])

  // Fill-only aids: the starter suggestions and the "field just added" hint
  // drive form filling, which the Create entry's tools cannot do. Create also
  // starts on an empty editor, the model building the first document.
  const modeBehaviour = ((): { startsWithoutDocument: boolean; formFillingAids: boolean } => {
    switch (chatMode) {
      case 'create':
        return { startsWithoutDocument: true, formFillingAids: false }
      case 'fill':
        return { startsWithoutDocument: false, formFillingAids: true }
      default:
        chatMode satisfies never
        return { startsWithoutDocument: false, formFillingAids: true }
    }
  })()

  // Refs-not-props for busy + onFieldAdded: both come from useChat, called
  // further down; they are synced once its output is in scope.
  const onFieldAddedRef = useRef<(event: FieldAddedEvent) => void>(() => {})
  const { forgetPendingFields } = useDetectUserAddedField({
    actions,
    resetKey,
    isReady: isReady && modeBehaviour.formFillingAids,
    toolbarTool,
    isCursorOverEditor,
    isBusyRef,
    onFieldAddedRef,
  })

  // The tool executor: copilot middleware wrapped around the agentic tools bound to
  // the live editor by useEmbed. The tools read the current editor through a stable
  // ref. The local image bindings belong to this conversation only.
  const runToolCall = useMemo((): ((context: MiddlewareContext) => Promise<BridgeResult<unknown>>) => {
    const executor = (toolName: SimplePDFToolName, input: ToolInput): Promise<BridgeResult<unknown>> => {
      if (toolName === FINALISATION_ACTION.toolName) return finaliseForModel()
      const tool = tools[toolName]
      if (tool === undefined) {
        return Promise.resolve({
          success: false,
          error: { code: 'bad_request:invalid_input', message: `Unknown tool: ${toolName}` },
        })
      }
      return tool.execute(
        toolName === BUILD_PDF_TOOL_NAME ? bindImages(input, images) : pinCopilotFlags(toolName, input),
      )
    }
    const middleware: ToolMiddleware[] = [
      createToolbarSyncMiddleware({ onChange: setToolbarTool }),
      createCompactionMiddleware({
        turns,
        onBuildPreview: (image) => setBuildPreview({ image }),
        demoGate: () => demoGateRef.current,
      }),
    ]
    return composeMiddleware(middleware, ({ toolName, input }) => executor(toolName, input))
  }, [tools, finaliseForModel, turns, images])

  // Runs a call of the live turn through the editor and reports its result; the
  // turn wiring (who may run, who may report) lives in createSessionChat.
  const executeToolCall: ExecuteToolCall = ({ toolName, input, mode, isStillLive, report }) => {
    void enqueueToolExecution(async () => {
      if (!isStillLive()) {
        return
      }
      if (!isCopilotToolName(toolName, { mode })) {
        await report({ kind: 'error', errorText: `Unknown tool: ${toolName}` })
        return
      }
      const callInput = toToolInput(input)
      // The editor needs animation frames to publish a new PDF. A hidden tab
      // can miss its 10-second deadline. Let the model and status polls run.
      if (isBuildStart({ toolName, input: callInput }) && document.hidden) {
        await new Promise<void>((resolve) => {
          document.addEventListener('visibilitychange', () => resolve(), { once: true })
        })
        if (!isStillLive()) return
      }
      const startedAt = performance.now()
      monitoring.info('chat.tool_call', { tool_name: toolName, input: callInput })
      const result = await (async (): Promise<BridgeResult<unknown>> => {
        try {
          return await runToolCall({ toolName, input: callInput })
        } catch (error) {
          return toUnexpectedToolResult(error)
        }
      })()
      const elapsedMs = Math.round(performance.now() - startedAt)
      if (!isStillLive()) {
        monitoring.info('chat.tool_result_discarded', { tool_name: toolName, elapsed_ms: elapsedMs })
        return
      }
      if (result.success) {
        monitoring.info('chat.tool_done', { tool_name: toolName, elapsed_ms: elapsedMs, data: result.data })
        await report({ kind: 'output', output: wrapToolData(result.data) })
        return
      }
      monitoring.warn('chat.tool_failed', {
        tool_name: toolName,
        elapsed_ms: elapsedMs,
        input: callInput,
        error: result.error,
      })
      // Report bridge failures as tool errors so the model can recover
      // and the chat can show the appropriate failure notice.
      await report({ kind: 'error', errorText: toToolErrorText(result.error) })
    }).catch((toolExecutionError: unknown) => {
      monitoring.error('chat.queued_tool_execution_failed', {
        detail: normalizeError(toolExecutionError),
      })
    })
  }
  // Read by the chats' callbacks, which outlive the render that created them.
  const executeToolCallRef = useRef(executeToolCall)
  executeToolCallRef.current = executeToolCall

  const sessionChatRef = useRef<{ key: string; documentId: string; chat: Chat<UIMessage> } | null>(null)
  if (sessionChatRef.current === null || sessionChatRef.current.key !== conversationKey) {
    if (sessionChatRef.current !== null) {
      setBuildPreview({})
      // A shown failure belongs to the editor that may have been replaced; a
      // pending request keeps its own outcome.
      setFinalisationState(keepPendingFinalisation)
    }
    // A new upload is another document: an earlier upload's hold is not its own.
    if (requiresUserUpload) heldSubmissions.current.delete(heldDocument)
    sessionChatRef.current = {
      key: conversationKey,
      // A file the visitor picks lives only in this editor: another upload
      // under the same key is another document.
      documentId: requiresUserUpload ? generateId() : conversationKey,
      chat: createSessionChat({
        chatKey: conversationKey,
        messages: settleAbandonedToolCalls(chatHistoryStore.get(conversationKey)?.messages ?? [], {
          reason: SWITCHED_EDITOR_REASON,
        }),
        transport,
        turns,
        executeToolCall: (call) => executeToolCallRef.current(call),
        onError: (err) => {
          monitoring.error('chat.error', { detail: normalizeError(err) })
        },
      }),
    }
  }
  const { chat: sessionChat, documentId } = sessionChatRef.current
  const { messages, status, error, stop, setMessages } = useChat({ chat: sessionChat })

  const turnStartAtRef = useRef<number | null>(null)
  const firstTokenLoggedRef = useRef(false)
  useEffect(() => {
    if (status === 'submitted') {
      turnStartAtRef.current = performance.now()
      firstTokenLoggedRef.current = false
      monitoring.info('chat.turn_start', {})
      return
    }
    if (status === 'streaming' && !firstTokenLoggedRef.current && turnStartAtRef.current !== null) {
      const elapsed = Math.round(performance.now() - turnStartAtRef.current)
      monitoring.info('chat.first_token', { elapsed_ms: elapsed })
      firstTokenLoggedRef.current = true
      return
    }
    if (status === 'ready' && turnStartAtRef.current !== null) {
      const elapsed = Math.round(performance.now() - turnStartAtRef.current)
      monitoring.info('chat.turn_done', { elapsed_ms: elapsed })
      turnStartAtRef.current = null
    }
  }, [status])

  const handleToolbarSelect = useCallback(
    (tool: ToolbarTool): void => {
      setToolbarTool(tool)
      void actions.selectTool({ tool })
    },
    [actions],
  )

  const isStreaming = status === 'streaming' || status === 'submitted'
  // The AI SDK reports `ready` while a browser-side tool (a build, a fill) still
  // runs: the chat stays busy until every tool call has its result.
  const isBusy = isStreaming || hasOutstandingToolCalls(messages)
  isBusyRef.current = isBusy
  const building =
    isBusy &&
    chatMode === 'create' &&
    messages.at(-1)?.parts.some((part) => isToolUIPart(part) && getToolName(part) === BUILD_PDF_TOOL_NAME) ===
      true
  // The hook calls this only while the chat is not busy.
  onFieldAddedRef.current = ({ tools }) => {
    // get_fields reports the full FieldType set; the hint only renders the
    // placement-tool subset (the types a user can drop via the toolbar).
    const placementTools = tools.filter(isPlacementTool)
    if (placementTools.length === 0) {
      return
    }
    const sent = sendFieldHint({
      turns,
      chat: sessionChat,
      chatKey: conversationKey,
      documentId,
      form: formRef.current,
      destination: chatDestination,
      message: buildNewFieldMessage({ tools: placementTools }),
    })
    switch (sent) {
      case 'sent':
        return
      case 'dropped':
        monitoring.info('chat.field_hint_dropped', {})
        return
      default:
        sent satisfies never
    }
  }

  // Access is blocked only until the visitor brings their own key. BYOK runs
  // the stream entirely in the browser via runByokStream and never hits /api/chat.
  const serverLocked = !isChatAvailable(chatCapability)
  // Resolved label of the model that will run the next turn. Null means no
  // model in scope (no BYOK, no demo); the header reverts to the brand
  // heading instead of the clickable model affordance and the Welcome
  // banner below owns the CTA. BYOK takes precedence over the demo when
  // both are in play.
  const activeModelLabel = resolveActiveModelLabel({ byokConfig, demoGate })
  const hasActiveModel = activeModelLabel !== null
  // Header subtext: only BYOK surfaces the actual model name (clickable to
  // swap). On the shared-demo path we hide the model and reuse the welcome
  // CTA copy so the same clickable affordance opens the picker without
  // signalling which provider the demo is paying for.
  const headerModelLabel: string | null = ((): string | null => {
    if (byokConfig !== null) {
      return activeModelLabel
    }
    switch (demoGate.kind) {
      case 'demo':
        return t('chat.welcomeCta')
      case 'byok':
        return null
      default:
        demoGate satisfies never
        return null
    }
  })()
  // The send button stays disabled while no destination resolves (the vault
  // read is pending, or the deployment needs the visitor's own provider): a
  // message dispatched during the IDB load window would otherwise go to the
  // demo path instead of the visitor's BYOK + custom-instructions config.
  const hasPreview = isReady && modeBehaviour.startsWithoutDocument
  const isChatReady = isReady || modeBehaviour.startsWithoutDocument
  const canSend = isChatReady && !isBusy && chatDestination !== null
  // Mic is VISIBLE whenever the browser can record; DISABLED (not hidden) while
  // the composer isn't usable. Clicking it resolves Chat-first then STT: open
  // the picker on a missing capability, else freeze the route + destination and
  // record immediately (P070-03 dropped the armed step — getUserMedia prompts on
  // click; the recipient disclosure now shows in the recording view, before ✓).
  const micVisible = voiceInputSupported
  const handleMicClick = useCallback(() => {
    const stt = resolveStt({ vault: byokVault, demoGate })
    const action = resolveMicAction({ chat: chatCapability, stt })
    if (action.kind === 'configure') {
      void navigate({ search: (prev) => ({ ...prev, show: 'model', tab: action.tab }) })
      return
    }
    frozenSttRef.current = stt
    voiceDraftRef.current = { draft, setDraft }
    setVoiceDestination(sttDestination(stt))
    void voice.record()
  }, [chatCapability, byokVault, demoGate, navigate, voice.record, draft, setDraft])
  const hasUserMessage = messages.some((message) => message.role === 'user')
  const chatStatusMessage = useMemo((): string => {
    if (!hasActiveModel) {
      return t('chat.subtitleNoModel')
    }
    if (requiresUserUpload) {
      return t('chat.subtitleNoDocument')
    }
    return t('chat.subtitleWaiting')
  }, [hasActiveModel, requiresUserUpload, t])
  const inputPlaceholder = canSend
    ? t('chat.inputPlaceholderReady')
    : isBusy
      ? t('chat.thinking')
      : chatStatusMessage
  // The composer only behaves as a text target when the textarea is mounted
  // (idle, not recording) and actually editable. Gates both the text cursor
  // and the click-to-focus redirect so neither signals "type here" while the
  // input is disabled or swapped out for the voice bar.
  const isComposerInteractive = canSend && voice.status === 'idle'

  useEffect(() => {
    if (canSend && !isMobileLayout()) {
      inputRef.current?.focus()
    }
  }, [canSend])

  // Auto-resize the chat textarea so it grows upward as the user types past
  // the visible width. Reset height to 'auto' first so scrollHeight reflects
  // the wrapped content, then clamp to MAX. The CSS transition on the element
  // animates the height change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: edits, unlocking, and leaving voice input all change the measured content.
  useLayoutEffect(() => {
    const textarea = inputRef.current
    if (textarea === null) {
      return
    }
    const resize = () => {
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [draft, inputPlaceholder, serverLocked, voice.status])

  // `messages` always belongs to the chat of the current conversation key, the
  // same key it is written under.
  useEffect(() => {
    rememberConversation(chatHistoryStore, { chatKey: conversationKey, value: { messages, images } })
  }, [conversationKey, messages, images])

  // Synchronize the SDK's latest reply with the mobile navigation. A tab
  // switch alone never re-announces a reply the visitor has already read.
  const latest = messages.at(-1)
  const attachmentFailed =
    chatMode === 'create' &&
    (pictures.skipped || overLimit || attachments.some((item) => 'failedUrl' in item))
  useEffect(() => {
    const failed = attachmentFailed || voice.lastError !== null || (error && error !== dismissedError)
    const settled = !isBusy && latest?.role === 'assistant'
    onNotice(
      failed ? 'error' : isBusy && chatMode === 'create' ? 'building' : settled ? replyNotice(latest) : null,
    )
  }, [latest, isBusy, chatMode, error, dismissedError, voice.lastError, attachmentFailed, onNotice])

  // Ends the live turn: nothing it started runs, reports or sends again. The
  // visible conversation keeps a valid shape: a call still streaming its
  // arguments is dropped, one waiting for its result gets an error result.
  const abandonLiveTurn = useCallback(
    (reason: string): void => {
      turns.end()
      forgetPendingFields()
      void stop().then(() => {
        setMessages((current) => settleAbandonedToolCalls(current, { reason }))
      })
    },
    [turns, stop, setMessages, forgetPendingFields],
  )
  abandonLiveTurnRef.current = abandonLiveTurn

  // Leaving a chat (a form, locale or ?url= switch, or unmount) ends the live
  // turn and stops that chat; the next chat was restored from the store with its
  // pending calls settled.
  useLayoutEffect(
    () => () => {
      turns.end()
      void sessionChat.stop()
    },
    [sessionChat, turns],
  )

  const handleStop = useCallback((): void => abandonLiveTurn(STOPPED_REASON), [abandonLiveTurn])

  const sendUserMessage = useCallback(
    (text: string, id = generateId()): void => {
      releaseHeldSubmission()
      const sent = sendVisitorMessage({
        turns,
        chat: sessionChat,
        chatKey: conversationKey,
        documentId,
        form: formRef.current,
        destination: chatDestinationRef.current,
        message: { id, parts: [{ type: 'text', text }] },
      })
      switch (sent) {
        case 'sent':
          if (hasPreview) setBuildPreview((preview) => ({ ...preview, dismissedBy: id }))
          return
        case 'dropped':
          monitoring.info('chat.send_without_destination_dropped', {})
          return
        default:
          sent satisfies never
      }
    },
    [turns, sessionChat, conversationKey, documentId, hasPreview, releaseHeldSubmission],
  )

  const canSubmit = (prompt: string) =>
    canSend && attachmentsReady && (prompt.trim() !== '' || readyImages.length > 0)
  const handleSend = (prompt: string) => {
    if (!canSubmit(prompt) || isBusyRef.current) return
    const messageId = generateId()
    const references = readyImages.map((image) => {
      // Name the image in submission order, including after a chat remount.
      const path = `image-${images.length + 1}.${image.dataUrl.startsWith('data:image/jpeg;') ? 'jpg' : 'png'}`
      const asset = { ...image, path, messageId }
      images.push(asset)
      return imageReference(asset)
    })
    sendUserMessage([prompt.trim(), ...references].join('\n').trim(), messageId)
    // Moving forward clears any stale voice error (incl. the rate-limit
    // panel) so it doesn't linger after the user resumes typing.
    voice.dismissError()
    // Genuine activity: refresh the vault's lastUsed so the 30-day idle
    // expiry only fires for users who actually stop coming back.
    if (!sessionOnly && byokConfig !== null) {
      void touchLastUsed()
    }
    setDraft('')
    if (chatMode === 'create') setPictures({ items: [], skipped: false })
  }

  // Make the whole composer act as one big input target: a mousedown landing
  // on padding / empty space (anything that isn't the textarea or a control)
  // redirects focus to the textarea. preventDefault stops the textarea from
  // blurring first, so there is no focus flicker.
  const handleComposerMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLFormElement>): void => {
      if (!isComposerInteractive) {
        return
      }
      if (!(event.target instanceof Element)) {
        return
      }
      if (event.target.closest('button, textarea') !== null) {
        return
      }
      event.preventDefault()
      inputRef.current?.focus()
    },
    [isComposerInteractive],
  )

  return (
    <div className="flex h-full flex-col" data-recording={voice.status === 'recording'}>
      <ChatPaneHeader
        activeModelLabel={headerModelLabel}
        hasCustomInstructions={byokConfig?.customInstructions != null}
        isReady={isChatReady}
        chatStatusMessage={chatStatusMessage}
        onOpenModelPicker={openModelPicker}
        language={language}
        onLanguageChange={onLanguageChange}
      >
        {isModelPickerOpen ? (
          <ModelPicker
            onClose={closeModal}
            activeConfig={byokConfig}
            sessionOnly={sessionOnly}
            demoGate={demoGate}
            onApply={handleApplyByok}
            onForget={handleForgetByok}
            credentials={byokVault.credentials}
            tab={modelTab}
            onTabChange={handleModelTabChange}
            sttActive={sttActive}
            sttCredentials={byokVault.sttCredentials}
            onApplyStt={handleApplyStt}
            onForgetStt={handleForgetStt}
            chatMode={chatMode}
          >
            <fieldset
              disabled={isBusy || voice.status !== 'idle'}
              className="mb-4 min-w-0 disabled:opacity-60"
              dir={i18n.dir()}
            >
              <ModeCards
                form={form}
                language={language}
                onSwitch={(next) => {
                  if (next !== form) switchForm(next)
                }}
              />
            </fieldset>
          </ModelPicker>
        ) : null}
      </ChatPaneHeader>
      <Toolbar
        selected={toolbarTool}
        onSelect={handleToolbarSelect}
        disabled={!isReady}
        finalisationPrimary={messages.length >= 5}
        onShare={() => void navigate({ search: (prev) => ({ ...prev, show: 'share' }) })}
        finalisationState={finalisationState}
        onDismissError={() => setFinalisationState('idle')}
        onFinalisation={finaliseForVisitor}
      />
      <PiiWarningBanner visible={hasUserMessage && byokConfig === null} />
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        <div ref={contentRef} className="flex min-h-full flex-col">
          {chatMode === 'fill' && (serverLocked || messages.length > 0 || ownDocument) ? (
            <div className="flex justify-center px-4 pt-3 lg:justify-end">
              <FormPicker
                value={search.url ? 'custom' : form}
                options={getFormsForLocale(language)}
                onChange={switchForm}
                disabled={isBusy || voice.status !== 'idle'}
              />
            </div>
          ) : null}
          {((): ReactElement => {
            // A voice rate-limit is the shared demo cap (transcribe charges the
            // same share bucket as chat, P070), so surface the SAME demo-limit +
            // share entry regardless of message count — a fresh visitor whose
            // first action is a mic recording would otherwise hit the cap with
            // zero feedback (the inline composer error excludes `rate_limited`).
            // Suppressed when the chat error already renders a demo-limit panel,
            // so the two can never stack.
            const chatShowsDemoLimit = error !== undefined && classifyError(error) === 'demo_rate_limited'
            const showVoiceRateLimit = voice.lastError === 'rate_limited' && !chatShowsDemoLimit
            const voiceRateLimitPanel = showVoiceRateLimit ? (
              <RateLimitPanel onSwitchModel={openModelPicker} />
            ) : null
            if (serverLocked) {
              return (
                <>
                  <WelcomeBanner onSwitchModel={openModelPicker} onOpenInfo={openInfoModal} />
                  {voiceRateLimitPanel}
                </>
              )
            }
            if (messages.length === 0) {
              return (
                <>
                  <fieldset className="contents" disabled={voice.status !== 'idle'}>
                    {ownDocument ? (
                      <SuggestedPrompts onSelect={handleSend} disabled={!canSend} />
                    ) : (
                      <ChatExamples
                        form={form}
                        language={language}
                        onSwitch={switchForm}
                        onSelect={handleSend}
                        disabled={!canSend || draft !== '' || attachments.length > 0}
                      />
                    )}
                  </fieldset>
                  {voiceRateLimitPanel}
                </>
              )
            }
            // Leave the old preview above the incoming turn as it fades out.
            let previewIndex = messages.length
            const rows = messages.map((message, index) => {
              const hintMetadata = readFieldHintMetadata(message)
              if (hintMetadata !== null) {
                return <FieldAddedHint key={message.id} tools={hintMetadata.tools} />
              }
              switch (message.role) {
                case 'user':
                  if (mobile ? message.id === buildPreview.dismissedBy : isBusy) previewIndex = index
                  return (
                    <ChatUserMessage
                      key={message.id}
                      message={message}
                      images={images.filter((image) => image.messageId === message.id)}
                    />
                  )
                case 'assistant':
                  return (
                    <ChatLLMMessage
                      key={message.id}
                      message={message}
                      active={isBusy && message === messages.at(-1)}
                    />
                  )
                case 'system':
                  // System messages aren't rendered in the chat surface;
                  // they're applied by the SDK at request time.
                  return null
                default:
                  message.role satisfies never
                  return null
              }
            })
            if (hasPreview) {
              rows.splice(
                previewIndex,
                0,
                <div
                  key="pdf-preview"
                  inert={buildPreview.dismissedBy !== undefined}
                  className="pdf-preview lg:hidden"
                >
                  <div className="min-h-0">
                    <button
                      type="button"
                      onClick={onViewPdf}
                      disabled={voice.status === 'recording'}
                      className="block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100 text-sm font-semibold text-sky-700 shadow-sm"
                    >
                      {buildPreview.image ? (
                        <span className="block h-[min(22dvh,12rem)] overflow-hidden">
                          <img src={buildPreview.image} loading="lazy" alt="" className="w-full bg-white" />
                        </span>
                      ) : null}
                      <span className="flex items-center gap-2 p-3">
                        <FileText size={18} aria-hidden="true" />
                        {t('mobile.viewPdf')}
                        <ArrowRight className="ml-auto" size={18} aria-hidden="true" />
                      </span>
                    </button>
                  </div>
                </div>,
              )
            }
            return (
              <div className="space-y-4 p-4">
                {rows}
                {isStreaming && !building ? <ThinkingIndicator /> : null}
                {error !== undefined && error !== dismissedError ? (
                  <ErrorBanner
                    error={error}
                    onSwitchModel={openModelPicker}
                    // Resume vs rate-limit panel: the resume affordance
                    // should fire ONLY when a BYOK credential is wired up.
                    // Passing activeModelLabel here would also surface the
                    // demo model name, flipping a "you've hit the demo cap"
                    // banner into a misleading "you're now using <demo>"
                    // resume CTA. Force null when no BYOK is active.
                    resumeModelLabel={byokConfig !== null ? activeModelLabel : null}
                    onResume={() => {
                      // Dismiss the stale banner and kick off a
                      // "Let's continue" turn so the assistant picks up on
                      // the freshly-wired model. The existing `canSend`
                      // effect re-focuses the input automatically once the
                      // turn finishes. no need to force focus here on a
                      // disabled input.
                      setDismissedError(error)
                      sendUserMessage(t('chat.errorByokActivatedResumeMessage'))
                    }}
                  />
                ) : null}
                {voiceRateLimitPanel}
              </div>
            )
          })()}
        </div>
      </div>
      <div className="p-3 max-lg:pt-2 max-lg:pb-1">
        {/* `rate_limited` is the shared demo cap — shown as the demo-limit +
            share entry in the chat above, not as an inline composer error. */}
        {voice.lastError !== null && voice.lastError !== 'rate_limited' ? (
          <div
            className="mb-2 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700"
            role="alert"
          >
            <span className="flex-1">{t(voiceErrorTranslationKey(voice.lastError))}</span>
            <button
              type="button"
              onClick={voice.dismissError}
              aria-label={t('voice.dismissError')}
              className="flex-none text-rose-400 transition-colors hover:text-rose-600"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ) : null}
        <form
          onSubmit={(event) => {
            event.preventDefault()
            handleSend(draft)
          }}
          onMouseDown={handleComposerMouseDown}
          className={`flex items-end gap-2 ${serverLocked && voice.status === 'idle' ? 'max-lg:hidden' : ''} ${isComposerInteractive ? 'cursor-text' : ''}`}
        >
          {/* Create keeps the image picker below the text. Inline borderWidth
              survives the embed reset. */}
          <div
            className={`flex min-w-0 flex-1 flex-col gap-1 rounded-xl max-lg:rounded-3xl max-lg:p-2 ${chatMode === 'fill' ? 'max-lg:has-[textarea]:flex-row max-lg:has-[textarea]:items-end' : ''} border border-solid border-slate-200 bg-white p-3 transition-colors focus-within:border-sky-600`}
            style={{ borderWidth: '1px' }}
          >
            {voice.status === 'idle' ? (
              <>
                {chatMode === 'create' && (pictures.skipped || overLimit) ? (
                  <p role="alert" className="px-2 text-xs text-rose-700">
                    {t('chat.imageLimit', {
                      countLimit: MAX_IMAGES,
                      sizeLimit: MAX_TOTAL_BYTES / 1024 / 1024,
                    })}
                  </p>
                ) : null}
                {attachments.length ? (
                  <div className="flex gap-3 overflow-x-auto px-2 pt-2 pb-1" aria-live="polite">
                    {attachments.map((item) => (
                      <div key={item.id} className="relative shrink-0">
                        {'image' in item ? (
                          <img
                            src={item.image.dataUrl}
                            alt={t('toolbar.picture')}
                            className="size-16 rounded-xl border border-slate-200 bg-slate-50 object-contain"
                          />
                        ) : 'failedUrl' in item ? (
                          <div
                            role="alert"
                            className="flex min-h-16 w-48 items-center gap-2 rounded-xl bg-rose-50 px-3 text-xs text-rose-700"
                          >
                            <CircleAlert size={16} aria-hidden className="shrink-0" />
                            <div>
                              {t('chat.imageFailed')}
                              {item.failedUrl ? (
                                <button
                                  type="button"
                                  className="block font-medium underline"
                                  onClick={() => {
                                    setDraft((text) => [text, item.failedUrl].filter(Boolean).join('\n'))
                                    removeImage(item)
                                  }}
                                >
                                  {t('chat.imageAsText')}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        ) : (
                          <div
                            role="status"
                            className="grid size-16 place-items-center rounded-xl bg-blue-50 text-sky-600"
                          >
                            <LoaderCircle size={18} className="animate-spin" aria-hidden />
                            <span className="sr-only">{t('chat.checkImage')}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          className="absolute -top-1.5 -right-1.5 grid size-6 place-items-center rounded-full bg-slate-800 text-white ring-2 ring-white after:absolute after:size-10"
                          aria-label={t('chat.removeImage')}
                          onClick={() => removeImage(item)}
                        >
                          <X size={14} aria-hidden />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
                <textarea
                  ref={inputRef}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onPaste={
                    chatMode === 'create'
                      ? (event) => {
                          const files = Array.from(event.clipboardData.files).filter((file) =>
                            file.type.startsWith('image/'),
                          )
                          if (files.length) {
                            event.preventDefault()
                            addImages(files)
                            return
                          }
                          const pasted = pastedImages(
                            event.clipboardData.getData('text/plain') ||
                              event.clipboardData.getData('text/uri-list'),
                          )
                          if (!pasted.urls.length) return
                          event.preventDefault()
                          const input = event.currentTarget
                          input.setRangeText(pasted.draft, input.selectionStart, input.selectionEnd, 'end')
                          setDraft(input.value)
                          addImages(pasted.urls)
                        }
                      : undefined
                  }
                  onKeyDown={(event) => {
                    // Enter sends; Shift+Enter inserts a newline. Mirrors the
                    // pattern users already know from Slack / iMessage / vercel
                    // AI chatbot.
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      handleSend(draft)
                    }
                  }}
                  disabled={!canSend}
                  aria-label={inputPlaceholder}
                  placeholder={inputPlaceholder}
                  rows={1}
                  className="block w-full resize-none overflow-y-auto border-0 bg-transparent text-base max-lg:min-w-0 max-lg:min-h-11 max-lg:py-3 max-lg:pl-2 max-lg:max-h-[25dvh] lg:text-sm leading-5 text-slate-800 placeholder-slate-400 focus:outline-none disabled:text-slate-400"
                  // Height is managed by the auto-resize useLayoutEffect, with a
                  // short transition so growth feels intentional rather than jumpy.
                  style={{ transition: 'height 120ms ease-out' }}
                />
                <div className="flex items-center justify-end gap-1">
                  {chatMode === 'create' ? (
                    <>
                      <input
                        type="file"
                        hidden
                        ref={fileInput}
                        accept="image/*"
                        multiple
                        onChange={(event) => {
                          addImages(Array.from(event.target.files ?? []))
                          event.target.value = ''
                        }}
                      />
                      <button
                        type="button"
                        disabled={!canSend}
                        aria-label={t('chat.addImage')}
                        title={t('chat.addImage')}
                        onClick={() => fileInput.current?.click()}
                        className="mr-auto grid size-11 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:text-slate-300 lg:size-9"
                      >
                        <Plus size={22} aria-hidden />
                      </button>
                    </>
                  ) : null}
                  {micVisible ? (
                    <button
                      type="button"
                      onClick={handleMicClick}
                      disabled={!canSend || !attachmentsReady}
                      aria-label={t('voice.micLabel')}
                      className="flex size-11 lg:size-9 flex-none items-center justify-center rounded-full lg:rounded-xl text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
                    >
                      <Mic size={18} aria-hidden="true" />
                    </button>
                  ) : null}
                  <button
                    type={isBusy ? 'button' : 'submit'}
                    onClick={isBusy ? handleStop : undefined}
                    disabled={!isBusy && !canSubmit(draft)}
                    aria-label={t(isBusy ? 'chat.stop' : 'chat.send')}
                    className="flex size-11 lg:size-9 flex-none items-center justify-center rounded-full lg:rounded-xl bg-sky-600 text-white transition-colors hover:bg-sky-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                  >
                    {isBusy ? (
                      <Square size={16} fill="currentColor" aria-hidden="true" />
                    ) : (
                      <ArrowUp size={18} strokeWidth={3} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </>
            ) : (
              <VoiceInputBar
                status={voice.status}
                level={voice.level}
                elapsedMs={voice.elapsedMs}
                destination={voiceDestination}
                onStop={voice.stop}
                onCancel={voice.cancel}
              />
            )}
          </div>
        </form>
      </div>
      {IS_DEMO_MODE && search.show === 'share' ? (
        <DocumentModal onClose={closeModal} locale={language} />
      ) : null}
    </div>
  )
}

type FieldAddedHintProps = { tools: PlacementTool[] }

const FieldAddedHint = ({ tools }: FieldAddedHintProps) => {
  const { t, i18n } = useTranslation()
  const delta = tools.length
  // Dedupe so each type renders one icon, even if the user dropped two
  // of the same. Order matches first-seen order in the batch.
  const uniqueTools = Array.from(new Set(tools))
  const options = uniqueTools
    .map((tool) => TOOLBAR_OPTIONS.find((entry) => entry.value === tool))
    .filter((option): option is (typeof TOOLBAR_OPTIONS)[number] => option !== undefined)
  if (options.length === 0) {
    return null
  }
  // Single-type batch (the common case): show "N new text fields added".
  // Mixed batch (text + signature in the same drop window): show
  // "N new fields added" without naming a type and let the icon row
  // carry the type information visually.
  const isSingleType = uniqueTools.length === 1
  const message = isSingleType
    ? t('chat.newFieldHint', {
        count: delta,
        field: t(options[0].labelKey).toLocaleLowerCase(i18n.language),
      })
    : t('chat.newFieldsHint', { count: delta })
  return (
    <div className="flex items-center justify-center gap-1.5 py-1 text-[11px] text-slate-400">
      <span className="flex items-center gap-1 text-slate-400">
        {options.map(({ value, icon: Icon }) => (
          <Icon key={value} size={12} />
        ))}
      </span>
      <span>{message}</span>
    </div>
  )
}

type WelcomeBannerProps = {
  onSwitchModel: () => void
  onOpenInfo: () => void
}

const WelcomeBanner = ({ onSwitchModel, onOpenInfo }: WelcomeBannerProps) => {
  const { t } = useTranslation()
  // `flex-1` (not h-full) so the banner grows into the parent's remaining
  // column space. The parent wrapper (`flex min-h-full flex-col`) only
  // declares a min-height, so `h-full` resolves to auto and the banner
  // collapses against its content. leaving the text near the top of the
  // scroll region instead of centered vertically.
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center max-lg:py-4">
      <div className="max-w-sm text-base font-semibold text-slate-900">{t('chat.welcomeTitle')}</div>
      <p className="max-w-sm text-sm leading-relaxed text-slate-600">
        {t('chat.modelPicker.byokSecurityBody', { days: STALE_DAYS })}
      </p>
      <div className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={onSwitchModel}
          className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
        >
          {t('chat.welcomeCta')}
        </button>
        <button
          type="button"
          onClick={onOpenInfo}
          className="text-xs font-medium text-sky-600 hover:text-sky-700 hover:underline"
        >
          {t('chat.welcomeInfoLink')}
        </button>
      </div>
    </div>
  )
}

const PiiWarningBanner = ({ visible }: { visible: boolean }) => {
  const { t } = useTranslation()
  return (
    <div
      aria-hidden={!visible}
      className={`grid transition-[grid-template-rows] duration-300 ease-out ${
        visible ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
      }`}
    >
      <div className="overflow-hidden">
        <div
          role="note"
          className={`flex items-start gap-2.5 border-b border-[#CFE0FF] bg-[#F5F9FF] px-4 py-2.5 text-[11.5px] leading-relaxed text-[#23406E] transition-opacity duration-200 ease-out ${
            visible ? 'opacity-100 delay-100' : 'opacity-0'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
            className="mt-[1px] h-3.5 w-3.5 flex-none text-[#23406E]"
          >
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5" />
            <path d="M12 11v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="12" cy="8" r="0.9" fill="currentColor" />
          </svg>
          <p>{t('chat.piiWarning')}</p>
        </div>
      </div>
    </div>
  )
}
