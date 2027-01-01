import { findSnakeCaseKey, fromWireData, toWireData } from './case-transform'
import { SINGLE_SPELLING_REQUEST_TYPES } from './generated/bridge-vocabulary'
import { type BridgeLogger, makeSafeLogger, NOOP_LOGGER } from './logger'
import { isBridgeResultLike } from './result'
import type { OutboundEventType, WireType } from './generated/contract'
import type {
  BridgeResult,
  BridgeState,
  EditorEventMap,
  Embed,
  IframeActions,
  PageFocusedPayload,
  SubmissionSentPayload,
} from './types'
import { modelContextCandidates, normalizeWebMCPOptions, type WebMCPOptions } from './webmcp-shared'
import { setWireDispatch, type WireDispatch } from './wire-dispatch'

export type AttachEmbedArgs = {
  // Getter returning the iframe element. Called each time the bridge needs to
  // reach the editor (postMessage send, probe, identity check on incoming
  // messages). Framework-agnostic: React callers pass `() => ref.current`,
  // vanilla callers pass `() => document.getElementById('my-iframe')`.
  getIframe: () => HTMLIFrameElement | null
  // Origin the iframe is served from. Every incoming message is verified against
  // this value, and it is the postMessage target origin.
  editorOrigin: string
  logger?: BridgeLogger
  // Optional teardown hook invoked once on dispose() after the bridge has cleaned
  // up (createEmbed's create path uses it to remove the iframe it created).
  onDispose?: () => void
  // Expose the editor operations as WebMCP tools on the host page (see ./webmcp).
  webMCP?: WebMCPOptions | undefined
}

// One uniform request/response timeout, counted from the call: time held while the
// editor boots is included (except the mount's own LOAD_DOCUMENT, see
// `fromMount`). Requests are posted only once the editor answers (an event or
// the readiness probe), so this is a dead-iframe safety net, deliberately
// generous so a request posted behind a slow FIFO op (auto-detection / OCR) is not
// starved by a per-op budget that starts at enqueue, not at dispatch. Dependent
// calls should be awaited rather than fired concurrently.
const REQUEST_TIMEOUT_MS = 60_000
const EDITOR_READY_PROBE_INTERVAL_MS = 500
const EDITOR_READY_PROBE_WINDOW_MS = 30_000
// Bounds memory while held requests keep the probe running: only the latest probes
// (one request lifetime at the nominal interval) are matched.
const MAX_OUTSTANDING_PROBES = REQUEST_TIMEOUT_MS / EDITOR_READY_PROBE_INTERVAL_MS

type BridgeFailure = Extract<BridgeResult<never>, { success: false }>

// Fresh objects per call: a caller mutating its result must not reach another's.
const bridgeDisposed = (): BridgeFailure => ({
  success: false,
  error: { code: 'unexpected:bridge_disposed', message: 'Editor bridge was disposed' },
})
const iframeNotMounted = (): BridgeFailure => ({
  success: false,
  error: { code: 'unexpected:iframe_not_mounted', message: 'Editor iframe is not mounted' },
})
const timedOut = (wireType: WireType): BridgeFailure => ({
  success: false,
  error: { code: 'unexpected:timeout', message: `Editor request '${wireType}' timed out after ${REQUEST_TIMEOUT_MS}ms` },
})
const editorReloaded = (wireType: WireType): BridgeFailure => ({
  success: false,
  error: {
    code: 'unexpected:editor_reloaded',
    message: `Editor request '${wireType}' got no reply before the editor reloaded (it may or may not have run)`,
  },
})
const abortedBeforePost = (wireType: WireType): BridgeFailure => ({
  success: false,
  error: { code: 'unexpected:unknown', message: `Editor request '${wireType}' was aborted before it was posted` },
})

// One arm per operation on purpose: a new operation must decide whether a caller sending
// it replaces the document createEmbed is loading.
const supersedesInitialDocument = (wireType: WireType): boolean => {
  switch (wireType) {
    case 'LOAD_DOCUMENT':
      return true
    case 'BATCH_SET_FIELD_VALUES':
    case 'BUILD_PDF':
    case 'CREATE_ANNOTATION':
    case 'CREATE_FIELD':
    case 'DELETE_ANNOTATIONS':
    case 'DELETE_FIELDS':
    case 'DELETE_PAGES':
    case 'DETECT_FIELDS':
    case 'DOWNLOAD':
    case 'FIND_TEXT':
    case 'FOCUS_FIELD':
    case 'GET_ANNOTATED_PAGE':
    case 'GET_ANNOTATIONS':
    case 'GET_DOCUMENTATION':
    case 'GET_DOCUMENT_CONTENT':
    case 'GET_FIELDS':
    case 'GO_TO':
    case 'MOVE_PAGE':
    case 'ROTATE_PAGE':
    case 'SELECT_TOOL':
    case 'SET_FIELD_VALUE':
    case 'SUBMIT':
      return false
    default:
      wireType satisfies never
      return false
  }
}

// Compile-time drift guards: the outbound-event literals the bridge matches must
// remain members of the generated vocabulary, or `tsc` fails (an editor rename
// would otherwise silently stop the bridge emitting that event). Type-only, so
// no generated value (the OPERATIONS table) is pulled into the zero-dep root.
const EDITOR_READY_EVENT: Extract<OutboundEventType, 'EDITOR_READY'> = 'EDITOR_READY'
const DOCUMENT_LOADED_EVENT: Extract<OutboundEventType, 'DOCUMENT_LOADED'> = 'DOCUMENT_LOADED'
const SUBMISSION_SENT_EVENT: Extract<OutboundEventType, 'SUBMISSION_SENT'> = 'SUBMISSION_SENT'
const PAGE_FOCUSED_EVENT: Extract<OutboundEventType, 'PAGE_FOCUSED'> = 'PAGE_FOCUSED'
// The reply envelope (manifest `protocol`), not an event: never part of OutboundEventType.
const REQUEST_RESULT_TYPE = 'REQUEST_RESULT'

const generateRequestId = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `req_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`
}

// The single deliberate trust boundary. The editor is contracted to reply with
// `data` matching the operation's output_schema; that shape cannot be re-derived
// at runtime (the zero-dep root carries no validator), so this generic relabels
// the validated envelope. Errors are TData-independent and pass through untouched.
const relabelResult = <TData>(result: BridgeResult<unknown>): BridgeResult<TData> => {
  if (result.success) {
    return { success: true, data: result.data as TData }
  }
  return result
}

// Op results reach SDK callers camelCased; the WebMCP tools hand the agent the wire
// shape (snake_case), the one the manifest's tool descriptions promise.
type PayloadShape = 'sdk' | 'wire'

// A held request's payload is serialized at the call, so a caller mutating its input
// afterwards cannot change what is posted. Settled requests leave `requests`.
type RequestPhase =
  | { kind: 'held'; outbound: string; signal: AbortSignal | null; detachAbort: () => void }
  | { kind: 'posted' }

type Request = {
  resolve: (result: BridgeResult<unknown>) => void
  payloadShape: PayloadShape
  wireType: WireType
  // The mount's own LOAD_DOCUMENT. It gets a fresh 60 s once posted, so a slow boot does
  // not eat its load time (every other request's 60 s run from the call; either way a
  // request still held at 60 s times out unposted), and a caller's LOAD_DOCUMENT
  // supersedes it while it is held.
  fromMount: boolean
  startedAtMs: number
  deadlineMs: number
  timeoutId: ReturnType<typeof setTimeout>
  phase: RequestPhase
}

type RequestEvent =
  | { kind: 'post'; afterHold: boolean }
  | { kind: 'reply'; result: BridgeResult<unknown> }
  | { kind: 'deadline' }
  | { kind: 'abort' }
  | { kind: 'dispose' }
  | { kind: 'reload'; overdue: boolean }

// Validates + returns the editor's outbound event payload VERBATIM (snake_case):
// these are forwarded to onEmbedEvent unchanged, so they keep the wire shape (the
// established EmbedEvent contract). Op method payloads, by contrast, are camelCased.
const asSubmissionSent = (data: Record<string, unknown> | undefined): SubmissionSentPayload | null => {
  const documentId = data?.document_id
  const submissionId = data?.submission_id
  if (typeof documentId === 'string' && typeof submissionId === 'string') {
    return { document_id: documentId, submission_id: submissionId }
  }
  return null
}

const asPageFocused = (data: Record<string, unknown> | undefined): PageFocusedPayload | null => {
  const previousPage = data?.previous_page
  const currentPage = data?.current_page
  const totalPages = data?.total_pages
  const previousIsValid = previousPage === null || typeof previousPage === 'number'
  if (previousIsValid && typeof currentPage === 'number' && typeof totalPages === 'number') {
    return { previous_page: previousPage, current_page: currentPage, total_pages: totalPages }
  }
  return null
}

// Serializing (circular / BigInt input) can throw; convert that into a Result. A
// single-spelling operation's snake_case key is rejected before posting (case-transform.ts findSnakeCaseKey).
const serializeRequest = (params: {
  wireType: WireType
  requestId: string
  data: unknown
  payloadShape: PayloadShape
}): BridgeResult<string> => {
  const { wireType, requestId, data, payloadShape } = params
  const isSingleSpelling = SINGLE_SPELLING_REQUEST_TYPES.some((type) => type === wireType)
  try {
    const wireDataResult = ((): BridgeResult<unknown> => {
      switch (payloadShape) {
        case 'sdk': {
          const snakeCaseKey = isSingleSpelling ? findSnakeCaseKey(data) : null
          return snakeCaseKey === null
            ? { success: true, data: toWireData(data) }
            : {
                success: false,
                error: { code: 'bad_request:invalid_value', message: `'${wireType}' takes camelCase keys (received '${snakeCaseKey}')` },
              }
        }
        case 'wire':
          return { success: true, data: isSingleSpelling ? data : toWireData(data) }
        default:
          payloadShape satisfies never
          return { success: true, data }
      }
    })()
    if (!wireDataResult.success) {
      return wireDataResult
    }
    return { success: true, data: JSON.stringify({ type: wireType, request_id: requestId, data: wireDataResult.data }) }
  } catch (error) {
    return {
      success: false,
      error: {
        code: 'unexpected:unknown',
        message: `Failed to post '${wireType}': ${error instanceof Error ? error.message : String(error)}`,
      },
    }
  }
}

export const attachEmbed = ({
  getIframe,
  editorOrigin,
  logger: providedLogger = NOOP_LOGGER,
  onDispose,
  webMCP,
}: AttachEmbedArgs): {
  embed: Embed
  loadDocumentAtMount: IframeActions['loadDocument']
  // Ends createEmbed's initial document load (host fetch, ?open fallback, held
  // LOAD_DOCUMENT) on dispose or when a caller's own load supersedes it.
  initialLoadSignal: AbortSignal
  markEditorReloading: () => void
} => {
  const logger = makeSafeLogger(providedLogger)
  const requests = new Map<string, Request>()
  const initialLoadController = new AbortController()
  // Set once the mount's own LOAD_DOCUMENT leaves the held phase (posted, settled, or
  // refused before it was held): a caller's document then supersedes nothing, and that
  // load's own outcome stands.
  let mountLoadLeftHold = false
  let state: BridgeState = { kind: 'booting' }
  let disposed = false

  // Per-type channels for the editor's outbound events, forwarded verbatim (the
  // established EmbedEvent contract). A throwing listener can't stop the others or break cleanup.
  // The lifecycle state machine below is INTERNAL (readiness probing + holding requests
  // made while booting), not an event: consumers observe readiness via the
  // EDITOR_READY / DOCUMENT_LOADED events.
  type Channel<T> = {
    subscribe: (listener: (payload: T) => void) => () => void
    emit: (payload: T) => void
    clear: () => void
  }
  const reportListenerError = (error: unknown): void =>
    logger.error('iframe.listener_threw', { message: error instanceof Error ? error.message : String(error) })
  const makeChannel = <T>(): Channel<T> => {
    const listeners = new Set<(payload: T) => void>()
    return {
      subscribe: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      emit: (payload) => {
        for (const listener of listeners) {
          try {
            listener(payload)
          } catch (error) {
            reportListenerError(error)
          }
        }
      },
      clear: () => listeners.clear(),
    }
  }
  // One channel per editor event type, so on(type, handler) hands the handler that
  // event's typed payload directly — no cast, no union narrowing.
  const channels: { [TEventType in keyof EditorEventMap]: Channel<EditorEventMap[TEventType]> } = {
    EDITOR_READY: makeChannel(),
    DOCUMENT_LOADED: makeChannel(),
    PAGE_FOCUSED: makeChannel(),
    SUBMISSION_SENT: makeChannel(),
  }
  // Granular, EventEmitter-style subscription. Returns an unsubscribe fn.
  const on = <TEventType extends keyof EditorEventMap>(
    type: TEventType,
    handler: (data: EditorEventMap[TEventType]) => void,
  ): (() => void) => channels[type].subscribe(handler)

  // WebMCP tools are registered at the first transition out of booting (or at the end
  // of the probe window), only when the embedder opted in and the page exposes a model
  // context: the module and the schema table it reads load for no one else. Aborting
  // the signal on dispose unregisters every tool.
  const webMCPController = new AbortController()
  const webMCPOptions = normalizeWebMCPOptions(webMCP)
  // Latched while a registration attempt is in flight or succeeded; released when the
  // module finds no usable context or fails to load, so the next non-booting transition
  // probes again and a runtime that installs its context after a fast EDITOR_READY (or a
  // transient chunk fetch failure) still gets the tools. A transition during the load
  // itself needs no replay: the module probes on arrival.
  let webMCPStarted = false
  const startWebMCP = (): void => {
    // A logger callback can dispose the bridge in the middle of the transition that calls this.
    const skip = disposed || !webMCPOptions.enabled || webMCPStarted
    if (skip) {
      return
    }
    // A runtime's modelContext accessor can throw; that must not reach the readiness
    // transition that calls this.
    const candidates = ((): unknown[] | null => {
      try {
        return modelContextCandidates()
      } catch (error) {
        logger.error('webmcp.discovery_failed', { message: error instanceof Error ? error.message : String(error) })
        return null
      }
    })()
    if (candidates === null) {
      return
    }
    if (candidates.length === 0) {
      logger.info('webmcp.unavailable', { reason: 'no_model_context' })
      return
    }
    webMCPStarted = true
    void import('./webmcp')
      .then(({ registerWebMCPTools }) => {
        const registered = registerWebMCPTools({
          dispatch: dispatchWire,
          exclude: webMCPOptions.exclude,
          signal: webMCPController.signal,
          logger,
        })
        if (!registered) {
          webMCPStarted = false
        }
      })
      .catch((error: unknown) => {
        webMCPStarted = false
        logger.error('webmcp.load_failed', { message: error instanceof Error ? error.message : String(error) })
      })
  }

  const isHeld = (request: Request): boolean => {
    switch (request.phase.kind) {
      case 'held':
        return true
      case 'posted':
        return false
      default:
        request.phase satisfies never
        return false
    }
  }

  const hasHeldRequests = (): boolean => {
    for (const request of requests.values()) {
      if (isHeld(request)) {
        return true
      }
    }
    return false
  }

  const settle = (requestId: string, request: Request, result: BridgeResult<unknown>): void => {
    if (request.fromMount) {
      mountLoadLeftHold = true
    }
    requests.delete(requestId)
    clearTimeout(request.timeoutId)
    switch (request.phase.kind) {
      case 'held':
        request.phase.detachAbort()
        break
      case 'posted':
        break
      default:
        request.phase satisfies never
    }
    request.resolve(result)
  }

  const isOverdueAt = (request: Request, atMs: number): boolean => atMs >= request.deadlineMs

  const logTimedOut = (requestId: string, request: Request, settledAtMs: number): void => {
    logger.error('iframe.request_timed_out', {
      request_id: requestId,
      type: request.wireType,
      elapsed_ms: settledAtMs - request.startedAtMs,
      held: isHeld(request),
    })
  }

  const expire = (requestId: string, request: Request): void => {
    settle(requestId, request, timedOut(request.wireType))
    logTimedOut(requestId, request, Date.now())
  }

  const abort = (requestId: string, request: Request): void => {
    switch (request.phase.kind) {
      case 'held':
        settle(requestId, request, abortedBeforePost(request.wireType))
        logger.info('iframe.request_aborted', { request_id: requestId, type: request.wireType, held_ms: Date.now() - request.startedAtMs })
        return
      case 'posted':
        // Not reached: posting detaches the abort listener.
        return
      default:
        request.phase satisfies never
    }
  }

  const failPost = (requestId: string, request: Request, failure: BridgeFailure): void => {
    settle(requestId, request, failure)
    logger.warn('iframe.request_not_posted', { request_id: requestId, type: request.wireType, code: failure.error.code })
  }

  const post = (requestId: string, request: Request, afterHold: boolean): void => {
    const { phase } = request
    switch (phase.kind) {
      case 'held':
        break
      case 'posted':
        return
      default:
        phase satisfies never
        return
    }
    if (phase.signal?.aborted === true) {
      abort(requestId, request)
      return
    }
    const iframe = getIframe()
    if (iframe === null || iframe.contentWindow === null) {
      failPost(requestId, request, iframeNotMounted())
      return
    }
    // Posting to a dead contentWindow can throw; convert that into a Result rather
    // than rejecting the promise.
    try {
      iframe.contentWindow.postMessage(phase.outbound, editorOrigin)
    } catch (error) {
      failPost(requestId, request, {
        success: false,
        error: {
          code: 'unexpected:unknown',
          message: `Failed to post '${request.wireType}': ${error instanceof Error ? error.message : String(error)}`,
        },
      })
      return
    }
    phase.detachAbort()
    if (request.fromMount) {
      mountLoadLeftHold = true
    }
    const postedAtMs = Date.now()
    if (request.fromMount) {
      clearTimeout(request.timeoutId)
    }
    requests.set(
      requestId,
      request.fromMount
        ? {
            ...request,
            phase: { kind: 'posted' },
            deadlineMs: postedAtMs + REQUEST_TIMEOUT_MS,
            timeoutId: setTimeout(() => advance(requestId, { kind: 'deadline' }), REQUEST_TIMEOUT_MS),
          }
        : { ...request, phase: { kind: 'posted' } },
    )
    if (afterHold) {
      logger.info('iframe.request_released', { request_id: requestId, type: request.wireType, held_ms: postedAtMs - request.startedAtMs })
    }
    logger.debug('iframe.request_posted', { request_id: requestId, type: request.wireType, char_count: phase.outbound.length })
  }

  const reply = (requestId: string, request: Request, result: BridgeResult<unknown>): void => {
    switch (request.phase.kind) {
      case 'posted':
        settle(requestId, request, result)
        logger.info('iframe.request_received', {
          request_id: requestId,
          type: request.wireType,
          elapsed_ms: Date.now() - request.startedAtMs,
          success: result.success,
        })
        return
      case 'held':
        // The editor never received this id, so this cannot be its reply.
        logger.debug('iframe.request_unmatched', { request_id: requestId })
        return
      default:
        request.phase satisfies never
    }
  }

  // A posted request is never re-sent: the previous page may have run it (a SUBMIT must
  // not run twice). Logging is left to markEditorReloading, once every affected request
  // has settled.
  const reload = (requestId: string, request: Request, overdue: boolean): void => {
    switch (request.phase.kind) {
      case 'posted':
        settle(requestId, request, overdue ? timedOut(request.wireType) : editorReloaded(request.wireType))
        return
      case 'held':
        // Not reached: markEditorReloading sends only posted requests; a held one stays held.
        return
      default:
        request.phase satisfies never
    }
  }

  // The single owner of a request's transitions. A settled request ignores every event
  // (a logger callback can dispose the bridge mid-flow). Posting, an abort and a dispose
  // check the deadline first, as they can be handled before an overdue timer runs; a
  // reload carries the check made at the reload time; a reply does not check, since it
  // proves the editor ran the operation.
  const advance = (requestId: string, event: RequestEvent): void => {
    const request = requests.get(requestId)
    if (request === undefined) {
      return
    }
    switch (event.kind) {
      case 'reply':
        reply(requestId, request, event.result)
        return
      case 'deadline':
        expire(requestId, request)
        return
      case 'post':
        if (isOverdueAt(request, Date.now())) {
          expire(requestId, request)
          return
        }
        post(requestId, request, event.afterHold)
        return
      case 'abort':
        if (isOverdueAt(request, Date.now())) {
          expire(requestId, request)
          return
        }
        abort(requestId, request)
        return
      case 'dispose':
        if (isOverdueAt(request, Date.now())) {
          expire(requestId, request)
          return
        }
        settle(requestId, request, bridgeDisposed())
        return
      case 'reload':
        reload(requestId, request, event.overdue)
        return
      default:
        event satisfies never
    }
  }

  const releaseHeldRequests = (): void => {
    for (const [requestId, request] of [...requests]) {
      if (isHeld(request)) {
        advance(requestId, { kind: 'post', afterHold: true })
      }
    }
  }

  const transitionTo = (next: Exclude<BridgeState, { kind: 'booting' }>): void => {
    state = next
    releaseHeldRequests()
    startWebMCP()
  }

  const postRequest = <TData>(params: {
    wireType: WireType
    data: unknown
    payloadShape: PayloadShape
    signal?: AbortSignal | undefined
    fromMount: boolean
  }): Promise<BridgeResult<TData>> => {
    const pendingRequest = new Promise<BridgeResult<TData>>((resolve) => {
      const { wireType, data, payloadShape, signal, fromMount } = params
      if (disposed) {
        resolve(bridgeDisposed())
        return
      }
      // An iframe not in the page yet (no contentWindow) is held while the editor boots;
      // posting checks for a live contentWindow.
      if (getIframe() === null) {
        resolve(iframeNotMounted())
        return
      }

      const startedAtMs = Date.now()
      const deadlineMs = startedAtMs + REQUEST_TIMEOUT_MS
      const requestId = generateRequestId()
      const outbound = serializeRequest({ wireType, requestId, data, payloadShape })
      if (!outbound.success) {
        if (fromMount) {
          mountLoadLeftHold = true
        }
        logger.warn('iframe.request_not_posted', { request_id: requestId, type: wireType, code: outbound.error.code })
        resolve(outbound)
        return
      }
      // Serialization runs the caller's getters, which can dispose the embed or abort.
      if (disposed) {
        resolve(bridgeDisposed())
        return
      }
      if (signal?.aborted === true) {
        resolve(abortedBeforePost(wireType))
        return
      }
      const onAbort = (): void => advance(requestId, { kind: 'abort' })
      // Registered before any logger call, which can dispose the bridge.
      requests.set(requestId, {
        resolve: (result) => resolve(relabelResult<TData>(result)),
        payloadShape,
        wireType,
        fromMount,
        startedAtMs,
        deadlineMs,
        timeoutId: setTimeout(() => advance(requestId, { kind: 'deadline' }), deadlineMs - Date.now()),
        phase: {
          kind: 'held',
          outbound: outbound.data,
          signal: signal ?? null,
          detachAbort: () => signal?.removeEventListener('abort', onAbort),
        },
      })

      signal?.addEventListener('abort', onAbort, { once: true })

      switch (state.kind) {
        case 'booting':
          ensureProbing()
          logger.info('iframe.request_held_until_ready', { request_id: requestId, type: wireType })
          break
        case 'editorReady':
        case 'documentLoaded':
          // Log identifiers + timing only, never the payload body (it can carry the
          // document data URL, field values, signatures, or other PII).
          logger.info('iframe.request_sent', { request_id: requestId, type: wireType, timeout_ms: REQUEST_TIMEOUT_MS })
          advance(requestId, { kind: 'post', afterHold: false })
          break
        default:
          state satisfies never
      }
    })
    // A caller's document supersedes the initial one at the call, whatever became of the
    // call (held, posted, or refused before posting). The abort can run consumer code (the
    // held mount load's abort log), so it runs once the call's own handling is done:
    // anything that code calls queues after it.
    const supersedesMountLoad = !params.fromMount && supersedesInitialDocument(params.wireType) && !mountLoadLeftHold
    if (supersedesMountLoad) {
      initialLoadController.abort()
    }
    return pendingRequest
  }

  const sendRequest = <TData>(wireType: WireType, data: unknown): Promise<BridgeResult<TData>> =>
    postRequest<TData>({ wireType, data, payloadShape: 'sdk', fromMount: false })

  const dispatchWire: WireDispatch = ({ wireType, data, signal }) =>
    postRequest({ wireType, data, payloadShape: 'wire', signal, fromMount: false })

  // --- Editor-readiness probing ---------------------------------------------
  // Fire a GET_FIELDS every 500ms until the editor confirms a document is loaded
  // (success: true), or the probe window has ended and no request is held. A
  // success: false with bad_request:no_document_loaded still proves the postMessage
  // bridge is alive, so we flip to editor_ready on the first response and keep
  // probing for loaded.
  const probeRequestIds = new Set<string>()
  let probeInterval: ReturnType<typeof setInterval> | null = null

  const stopProbing = (): void => {
    if (probeInterval !== null) {
      clearInterval(probeInterval)
      probeInterval = null
    }
    probeRequestIds.clear()
  }

  // `editor_ready_event` = a real EDITOR_READY message (iframe re-mounting for a
  // fresh document cycle). `probe` only proves liveness and must NEVER drop a loaded
  // document back to editorReady.
  type EditorReadySource = 'editor_ready_event' | 'probe'
  const markEditorReady = (source: EditorReadySource): void => {
    switch (state.kind) {
      case 'documentLoaded':
        switch (source) {
          case 'editor_ready_event':
            transitionTo({ kind: 'editorReady' })
            return
          case 'probe':
            return
          default:
            source satisfies never
            return
        }
      case 'booting':
        transitionTo({ kind: 'editorReady' })
        return
      case 'editorReady':
        return
      default:
        state satisfies never
    }
  }

  let readyTimeout: ReturnType<typeof setTimeout> | null = null
  const clearReadyTimeout = (): void => {
    if (readyTimeout !== null) {
      clearTimeout(readyTimeout)
      readyTimeout = null
    }
  }

  const markDocumentLoaded = (loadedDocumentId: string | null): void => {
    switch (state.kind) {
      case 'documentLoaded':
        // A new document re-runs the transition, which retries WebMCP registration for
        // a model context installed since.
        if (loadedDocumentId !== null && loadedDocumentId !== state.documentId) {
          transitionTo({ kind: 'documentLoaded', documentId: loadedDocumentId })
        }
        return
      case 'booting':
      case 'editorReady':
        clearReadyTimeout()
        stopProbing()
        transitionTo({ kind: 'documentLoaded', documentId: loadedDocumentId })
        return
      default:
        state satisfies never
    }
  }

  const sendProbe = (): void => {
    const iframe = getIframe()
    if (iframe === null || iframe.contentWindow === null) {
      return
    }
    const probeId = generateRequestId()
    try {
      iframe.contentWindow.postMessage(
        JSON.stringify({ type: 'GET_FIELDS', request_id: probeId, data: {} }),
        editorOrigin,
      )
      // Track only successfully-posted probes (a failed post leaves no id to match).
      probeRequestIds.add(probeId)
      if (probeRequestIds.size > MAX_OUTSTANDING_PROBES) {
        const [oldestProbeId] = probeRequestIds
        if (oldestProbeId !== undefined) {
          probeRequestIds.delete(oldestProbeId)
        }
      }
    } catch {
      // Best-effort liveness probe; a transient post failure just retries next tick.
    }
  }

  // Probing outlives the window while a request is held: an editor live only later
  // may push no EDITOR_READY, so a probe answer is what releases the request.
  const probeTick = (): void => {
    const probeWindowOpen = readyTimeout !== null
    if (!probeWindowOpen && !hasHeldRequests()) {
      stopProbing()
      return
    }
    sendProbe()
  }
  const ensureProbing = (): void => {
    if (probeInterval !== null) {
      return
    }
    sendProbe()
    probeInterval = setInterval(probeTick, EDITOR_READY_PROBE_INTERVAL_MS)
  }

  // End of the probe window: no state change, so held requests stay unposted. Still
  // booting, it registers the WebMCP tools, whose held calls probe for the editor.
  readyTimeout = setTimeout(() => {
    readyTimeout = null
    switch (state.kind) {
      case 'booting':
        logger.warn('editor.ready_fallback_timeout', { timeout_ms: EDITOR_READY_PROBE_WINDOW_MS })
        startWebMCP()
        break
      case 'editorReady':
      case 'documentLoaded':
        break
      default:
        state satisfies never
    }
    if (!hasHeldRequests()) {
      stopProbing()
    }
  }, EDITOR_READY_PROBE_WINDOW_MS)

  ensureProbing()

  // createEmbed re-navigates the iframe it owns (the ?open fallback). Every affected
  // request settles, against one reload time, before any log line runs consumer code.
  const markEditorReloading = (): void => {
    const atMs = Date.now()
    const lost = [...requests]
      .filter(([, request]) => !isHeld(request))
      .map(([requestId, request]) => ({ requestId, request, overdue: isOverdueAt(request, atMs) }))
    for (const { requestId, overdue } of lost) {
      advance(requestId, { kind: 'reload', overdue })
    }
    for (const { requestId, request, overdue } of lost) {
      if (overdue) {
        logTimedOut(requestId, request, atMs)
      } else {
        logger.warn('iframe.request_lost_to_reload', { request_id: requestId, type: request.wireType })
      }
    }
  }

  const onMessage = (event: MessageEvent<string>): void => {
    if (event.origin !== editorOrigin) {
      return
    }
    const iframe = getIframe()
    // Iframe torn down (ref cleared between dispatch and receive, or a message
    // delivered after dispose): don't transition or resolve on a dead iframe.
    if (iframe === null || event.source !== iframe.contentWindow) {
      return
    }

    const payload = ((): { type?: string; data?: Record<string, unknown>; request_id?: string } | null => {
      if (typeof event.data !== 'string') {
        return null
      }
      try {
        const parsed: unknown = JSON.parse(event.data)
        return typeof parsed === 'object' && parsed !== null ? parsed : null
      } catch {
        return null
      }
    })()

    if (payload === null) {
      return
    }
    // Log the message type + correlation id only — never the body (PII).
    logger.debug('iframe.message_received', { type: payload.type, request_id: payload.request_id })

    if (payload.type === EDITOR_READY_EVENT) {
      markEditorReady('editor_ready_event')
      channels.EDITOR_READY.emit({})
      return
    }

    if (payload.type === DOCUMENT_LOADED_EVENT) {
      const rawDocId = payload.data?.document_id
      const loadedDocumentId = typeof rawDocId === 'string' && rawDocId !== '' ? rawDocId : null
      markDocumentLoaded(loadedDocumentId)
      // State first, then listeners (as for EDITOR_READY), so an action a listener calls
      // is posted at once. Every real DOCUMENT_LOADED is forwarded verbatim (snake wire data).
      if (loadedDocumentId !== null) {
        channels.DOCUMENT_LOADED.emit({ document_id: loadedDocumentId })
      }
      return
    }

    if (payload.type === SUBMISSION_SENT_EVENT) {
      const submission = asSubmissionSent(payload.data)
      if (submission !== null) {
        channels.SUBMISSION_SENT.emit(submission)
      }
      return
    }

    if (payload.type === PAGE_FOCUSED_EVENT) {
      const pageFocused = asPageFocused(payload.data)
      if (pageFocused !== null) {
        channels.PAGE_FOCUSED.emit(pageFocused)
      }
      return
    }

    if (payload.type !== REQUEST_RESULT_TYPE) {
      return
    }

    const requestId = typeof payload.data?.request_id === 'string' ? payload.data.request_id : null
    if (requestId === null) {
      return
    }
    if (probeRequestIds.has(requestId)) {
      probeRequestIds.delete(requestId)
      markEditorReady('probe')
      const probeResult = payload.data?.result
      if (isBridgeResultLike(probeResult) && probeResult.success === true) {
        markDocumentLoaded(null)
      }
      return
    }
    const entry = requests.get(requestId)
    if (entry === undefined) {
      // Not a tracked request: a late/stale reply, or a probe reply received after
      // the probe loop was torn down. Not an error.
      logger.debug('iframe.request_unmatched', { request_id: requestId })
      return
    }
    const rawResult = payload.data?.result
    const result: BridgeResult<unknown> = ((): BridgeResult<unknown> => {
      if (!isBridgeResultLike(rawResult)) {
        return {
          success: false,
          error: { code: 'unexpected:malformed_result', message: 'REQUEST_RESULT payload had no valid result' },
        }
      }
      // Editor void ops emit `{ success: true }` without `data`. Normalize to
      // `{ success: true, data: null }` so consumers never see the missing field.
      if (rawResult.success === true && !('data' in rawResult)) {
        return { success: true, data: null }
      }
      switch (entry.payloadShape) {
        case 'wire':
          return rawResult
        case 'sdk': {
          // wire (snake_case) -> SDK (camelCase) for the data / error.details payloads.
          // The transform preserves the envelope shape, so re-narrowing with the same
          // guard re-types it without a cast.
          const camelCased = fromWireData(rawResult)
          if (!isBridgeResultLike(camelCased)) {
            return {
              success: false,
              error: { code: 'unexpected:malformed_result', message: 'REQUEST_RESULT payload had no valid result' },
            }
          }
          return camelCased
        }
        default:
          entry.payloadShape satisfies never
          return rawResult
      }
    })()
    advance(requestId, { kind: 'reply', result })
  }

  window.addEventListener('message', onMessage)

  // The bridge is a thin interface, not a policy engine: the editor owns FIFO
  // ordering, input validation, and typed errors, and always replies. Each method
  // posts the request and correlates the reply; no client-side validation.
  const methods = {
    batchSetFieldValues: (input) => sendRequest('BATCH_SET_FIELD_VALUES', input),
    buildPdf: (input) => sendRequest('BUILD_PDF', input),
    createAnnotation: (input) => sendRequest('CREATE_ANNOTATION', input),
    createField: (input) => sendRequest('CREATE_FIELD', input),
    deleteAnnotations: (input) => sendRequest('DELETE_ANNOTATIONS', input),
    // All-optional input: deleteFields() with no args clears every field.
    deleteFields: (input) => sendRequest('DELETE_FIELDS', input ?? {}),
    deletePages: (input) => sendRequest('DELETE_PAGES', input),
    detectFields: () => sendRequest('DETECT_FIELDS', {}),
    download: () => sendRequest('DOWNLOAD', {}),
    findText: (input) => sendRequest('FIND_TEXT', input),
    focusField: (input) => sendRequest('FOCUS_FIELD', input),
    getAnnotatedPage: (input) => sendRequest('GET_ANNOTATED_PAGE', input),
    getAnnotations: () => sendRequest('GET_ANNOTATIONS', {}),
    getDocumentation: (input) => sendRequest('GET_DOCUMENTATION', input ?? {}),
    getDocumentContent: (input) => sendRequest('GET_DOCUMENT_CONTENT', input ?? {}),
    getFields: () => sendRequest('GET_FIELDS', {}),
    goTo: (input) => sendRequest('GO_TO', input),
    loadDocument: (input) => sendRequest('LOAD_DOCUMENT', input),
    movePage: (input) => sendRequest('MOVE_PAGE', input),
    rotatePage: (input) => sendRequest('ROTATE_PAGE', input),
    selectTool: (input) => sendRequest('SELECT_TOOL', input),
    setFieldValue: (input) => sendRequest('SET_FIELD_VALUE', input),
    submit: (input) => sendRequest('SUBMIT', input),
  } satisfies IframeActions

  const dispose = (): void => {
    if (disposed) {
      return
    }
    disposed = true
    webMCPController.abort()
    window.removeEventListener('message', onMessage)
    clearReadyTimeout()
    stopProbing()
    for (const requestId of [...requests.keys()]) {
      advance(requestId, { kind: 'dispose' })
    }
    for (const channel of Object.values(channels)) {
      channel.clear()
    }
    initialLoadController.abort()
    onDispose?.()
  }

  const embed: Embed = {
    actions: methods,
    events: { on },
    lifecycle: { dispose },
  }
  setWireDispatch(embed, dispatchWire)
  return {
    embed,
    loadDocumentAtMount: (input) =>
      postRequest({ wireType: 'LOAD_DOCUMENT', data: input, payloadShape: 'sdk', signal: initialLoadController.signal, fromMount: true }),
    initialLoadSignal: initialLoadController.signal,
    markEditorReloading,
  }
}
