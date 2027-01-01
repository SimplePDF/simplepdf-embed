import { attachEmbed } from './bridge'
import { type BridgeLogger, makeSafeLogger, NOOP_LOGGER } from './logger'
import type { Embed, IframeActions } from './types'
import { METHOD_NAMES } from './generated/bridge-vocabulary'
import type { Locale } from './generated/contract'
import type { WebMCPOptions } from './webmcp-shared'

// Construction-time configuration error. createEmbed validates its config
// synchronously and THROWS this on programmer error (bad target/companyIdentifier/document
// URL), surfaced at integration time. Runtime/op failures are BridgeResult and
// never thrown.
export class EmbedConfigError extends Error {
  readonly code: 'invalid_config' | 'invalid_document' | 'invalid_target' | 'invalid_company_identifier'
  constructor(code: 'invalid_config' | 'invalid_document' | 'invalid_target' | 'invalid_company_identifier', message: string) {
    super(message)
    this.name = 'EmbedConfigError'
    this.code = code
  }
}

// DNS-label companyIdentifier validator (lowercase letters, digits, internal
// hyphens; no leading/trailing hyphen). The shared createEmbed accepts reserved
// portal values (e.g. the 'embed' default, the Chrome integration); reserved-portal
// rejection is a WEM-customer-boundary concern, not enforced here.
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

const DEFAULT_BASE_DOMAIN = 'simplepdf.com'
const DOCUMENT_SIZE_CAP_BYTES = 50 * 1024 * 1024
// A data URL is one string, which browsers cap at about 400 MB of file: well under it, and what a tab
// can hold several copies of.
const CLIENT_DOCUMENT_SIZE_CAP_BYTES = 150 * 1024 * 1024
// A host that sends headers or a few bytes and then stalls would otherwise keep the
// loading placeholder up forever: this long without progress ends the host fetch. It
// matches the idle timeout of the CORS proxy behind the editor's ?open loader.
// CF: REQUEST_TIMEOUT_MS in server/src/cors_proxy.ts (simple-pdf)
const HOST_FETCH_STALL_MS = 30_000

// Local dev domains (a *.nil checkout host or localhost) are served over http;
// every real domain is https.
const isLocalDevDomain = (baseDomain: string): boolean =>
  baseDomain.includes('.nil') || baseDomain.includes('localhost')

export const buildEditorDomain = ({
  companyIdentifier,
  baseDomain,
}: {
  companyIdentifier: string
  baseDomain: string
}): string => {
  const protocol = isLocalDevDomain(baseDomain) ? 'http' : 'https'
  return `${protocol}://${companyIdentifier}.${baseDomain}`
}

export const encodeContext = (context: Record<string, unknown> | undefined): string | null => {
  if (context === undefined) {
    return null
  }
  // btoa throws on characters outside Latin-1 (emoji, CJK) and JSON.stringify throws
  // on a circular object. Context is best-effort metadata, so drop it on failure
  // rather than crash createEmbed. Plain base64: searchParams.set percent-encodes it
  // once, and a second encoding corrupts an unpadded value containing '/' or '+'.
  // CF: parseSubmissionContextInput in server/src/company_document_manager/index.ts (simple-pdf)
  try {
    return btoa(JSON.stringify(context))
  } catch {
    return null
  }
}

// A link spells its file name percent-encoded, and an object key's %2F decodes to a folder separator
export const extractDocumentName = (url: string): string => {
  const [encodedName = ''] = url.substring(url.lastIndexOf('/') + 1).split('?')
  const decodedName = ((): string => {
    try {
      return decodeURIComponent(encodedName)
    } catch {
      return encodedName
    }
  })()
  return decodedName.substring(decodedName.lastIndexOf('/') + 1)
}

export type EmbedDocument =
  | { url: string; name?: string | undefined; page?: number | undefined }
  | { dataUrl: string; name?: string | undefined; page?: number | undefined }
  | { file: File | Blob; name?: string | undefined; page?: number | undefined }

export type FetchDocument = (params: { url: string; signal: AbortSignal }) => Promise<Blob | null>

export type CreateEmbedArgs = {
  // Where the editor goes. A container (selector or element) we create the iframe
  // inside, OR an existing <iframe> you rendered (already pointed at the editor)
  // that we bridge to instead.
  target: string | HTMLElement
  // Your companyIdentifier: the `<companyIdentifier>.simplepdf.com` subdomain
  // (`'embed'` is the no-account public editor).
  companyIdentifier: string
  baseDomain?: string | undefined
  document?: EmbedDocument | undefined
  locale?: Locale | undefined
  context?: Record<string, unknown> | undefined
  iframeAttrs?: {
    title?: string | undefined
    allow?: string | undefined
    sandbox?: string | undefined
    className?: string | undefined
    style?: Partial<CSSStyleDeclaration> | undefined
  } | undefined
  logger?: BridgeLogger | undefined
  // Expose the editor operations as WebMCP tools on YOUR page (`document.modelContext`),
  // where an in-browser agent discovers them; tools inside the editor iframe are not.
  // `{ enabled: true }` registers every operation, `exclude` withholds some by method
  // name (e.g. `submit` when only a person may finalize). Off by default.
  webMCP?: WebMCPOptions | undefined
  // Reads a `{ url }` document the page itself cannot (another site's file, without CORS), such as
  // through a browser extension's background. Asked before the page's own fetch for a document on
  // another origin, after it for one on the page's. null, a rejection, an empty file or one over 150 MB
  // moves on to the next reader, the last being the editor's ?open loader. Any other file is opened as is.
  // `signal` aborts when the embed is disposed or another document is loaded in its place.
  fetchDocument?: FetchDocument | undefined
}

const resolveTarget = (target: unknown): HTMLElement => {
  if (target instanceof HTMLElement) {
    return target
  }
  if (typeof target !== 'string') {
    throw new EmbedConfigError(
      'invalid_target',
      `target must be a CSS selector or an HTMLElement (received ${describeValue(target)}).`,
    )
  }
  const element = document.querySelector(target)
  if (element === null || !(element instanceof HTMLElement)) {
    throw new EmbedConfigError('invalid_target', `createEmbed target '${target}' did not match an element`)
  }
  return element
}

const assertValidCompanyIdentifier = (companyIdentifier: unknown): void => {
  // Runtime guard, not just a type: an untyped JS caller passing `undefined`
  // would otherwise coerce to the string 'undefined', which passes DNS_LABEL.
  if (typeof companyIdentifier !== 'string' || companyIdentifier === '') {
    throw new EmbedConfigError(
      'invalid_company_identifier',
      'companyIdentifier is required: the <companyIdentifier>.simplepdf.com subdomain from your SimplePDF account.',
    )
  }
  if (!DNS_LABEL.test(companyIdentifier)) {
    throw new EmbedConfigError(
      'invalid_company_identifier',
      `companyIdentifier '${companyIdentifier}' is not a valid DNS label (lowercase letters, digits, internal hyphens)`,
    )
  }
}

// Describe a runtime value for an actionable error. The document source is the
// most common integration mistake, so every message names the value you passed
// and points to the arm you almost certainly meant.
const describeValue = (value: unknown): string => {
  if (value instanceof File) {
    return 'a File'
  }
  if (value instanceof Blob) {
    return 'a Blob'
  }
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'an array'
  }
  return `a ${typeof value}`
}

const assertValidUrlArm = (url: unknown): void => {
  if (typeof url !== 'string') {
    const hint = url instanceof Blob ? ' To embed a Blob or File, use document: { file } instead.' : ''
    throw new EmbedConfigError('invalid_document', `document.url must be a string (received ${describeValue(url)}).${hint}`)
  }
  const parsed = ((): URL | null => {
    try {
      return new URL(url)
    } catch {
      return null
    }
  })()
  if (parsed === null) {
    throw new EmbedConfigError('invalid_document', `document.url must be a valid absolute URL (received '${url}').`)
  }
  if (parsed.protocol === 'data:') {
    throw new EmbedConfigError('invalid_document', 'document.url is a data URL. Use document: { dataUrl } instead.')
  }
  if (parsed.protocol === 'blob:') {
    throw new EmbedConfigError('invalid_document', 'document.url is a blob: URL. Pass the Blob itself via document: { file } instead.')
  }
  // Beyond http(s) we do NOT gatekeep: credentials (`user:pass@`) are allowed
  // (the host-fetch can't use them per the Fetch spec, so the URL just routes to
  // the editor's ?open loader), and on an https page the browser's mixed-content
  // policy is the real gate on http, not us.
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new EmbedConfigError('invalid_document', `document.url must be an http(s) URL (received '${url}').`)
  }
}

const assertValidDataUrlArm = (dataUrl: unknown): void => {
  if (typeof dataUrl !== 'string') {
    const hint = dataUrl instanceof Blob ? ' To embed a Blob or File, use document: { file } instead.' : ''
    throw new EmbedConfigError(
      'invalid_document',
      `document.dataUrl must be a string (received ${describeValue(dataUrl)}).${hint}`,
    )
  }
  if (/^https?:\/\//i.test(dataUrl)) {
    throw new EmbedConfigError('invalid_document', 'document.dataUrl looks like an http(s) URL. Use document: { url } instead.')
  }
  if (!dataUrl.startsWith('data:')) {
    throw new EmbedConfigError('invalid_document', "document.dataUrl must be a data URL (it should start with 'data:').")
  }
}

const assertValidFileArm = (file: unknown): void => {
  if (!(file instanceof Blob)) {
    const hint = typeof file === 'string' ? ' For a URL or a data URL, use document: { url } or document: { dataUrl }.' : ''
    throw new EmbedConfigError('invalid_document', `document.file must be a Blob or File (received ${describeValue(file)}).${hint}`)
  }
}

const METHOD_NAME_SET: ReadonlySet<string> = new Set(METHOD_NAMES)
const WEBMCP_OPTION_KEYS: ReadonlySet<string> = new Set(
  Object.keys({ enabled: true, exclude: true } satisfies Record<keyof Extract<WebMCPOptions, { enabled: true }>, true>),
)

// `webMCP.exclude` withholds irreversible operations from an agent, so a malformed
// value or a misspelled name from an untyped JS caller must fail loud rather than
// register the operation it meant to withhold.
export const assertValidWebMCPOptions = (webMCP: unknown): void => {
  if (webMCP === undefined) {
    return
  }
  const shapeError = (): EmbedConfigError =>
    new EmbedConfigError(
      'invalid_config',
      `webMCP must be { enabled: false } or { enabled: true, exclude?: MethodName[] } (received ${describeValue(webMCP)}).`,
    )
  const isObject = typeof webMCP === 'object' && webMCP !== null
  if (!isObject || !('enabled' in webMCP) || typeof webMCP.enabled !== 'boolean') {
    throw shapeError()
  }
  // A misspelled `exclude` key would read as "nothing withheld"; only the two known keys pass.
  const unknownKeys = Object.keys(webMCP).filter((key) => !WEBMCP_OPTION_KEYS.has(key))
  if (unknownKeys.length > 0) {
    throw new EmbedConfigError(
      'invalid_config',
      `webMCP has no option ${unknownKeys.join(', ')} (known: ${[...WEBMCP_OPTION_KEYS].join(', ')}).`,
    )
  }
  const exclude = 'exclude' in webMCP ? webMCP.exclude : undefined
  if (exclude === undefined) {
    return
  }
  if (!Array.isArray(exclude)) {
    throw shapeError()
  }
  const entries: unknown[] = exclude
  if (!entries.every((name): name is string => typeof name === 'string')) {
    throw shapeError()
  }
  const unknownNames = entries.filter((name) => !METHOD_NAME_SET.has(name))
  if (unknownNames.length > 0) {
    throw new EmbedConfigError(
      'invalid_config',
      `webMCP.exclude names no tool: ${unknownNames.join(', ')} (known: ${METHOD_NAMES.join(', ')}).`,
    )
  }
}

const assertValidDocument = (document: unknown): void => {
  if (document === undefined) {
    return
  }
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    throw new EmbedConfigError(
      'invalid_document',
      `document must be an object with one of url / dataUrl / file (received ${describeValue(document)}).`,
    )
  }
  const present = [
    'url' in document ? 'url' : null,
    'dataUrl' in document ? 'dataUrl' : null,
    'file' in document ? 'file' : null,
  ].filter((key): key is string => key !== null)
  if (present.length !== 1) {
    const got = present.length === 0 ? 'none' : present.join(' + ')
    throw new EmbedConfigError(
      'invalid_document',
      `document needs exactly one source: { url: string }, { dataUrl: string }, or { file: Blob } (got ${got}).`,
    )
  }
  if ('url' in document) {
    assertValidUrlArm(document.url)
    return
  }
  if ('dataUrl' in document) {
    assertValidDataUrlArm(document.dataUrl)
    return
  }
  if ('file' in document) {
    assertValidFileArm(document.file)
  }
}

// A SimplePDF "documents" URL is a stored document / share route
// (e.g. https://<companyIdentifier>.simplepdf.com/documents/<document_id>?link=<recipient_link_id>),
// not a fetchable PDF. The path is /documents/<id>, optionally locale-prefixed.
const DOCUMENTS_PATH_PATTERN = /^\/(?:[a-z]{2}\/)?documents\/[^/]+\/?$/

// When document.url is a SimplePDF documents URL on the configured base-domain
// family, the iframe navigates straight to it (the editor loads + prefills the
// stored document itself) instead of host-fetching it as a PDF. The bridge then
// targets that URL's OWN origin — intentionally allowing a different tenant
// subdomain than the configured companyIdentifier (e.g. open demo.simplepdf.com's
// shared document from an app configured as `acme`), while still constraining it to
// a single tenant label on the base-domain family over https. Returns the parsed
// URL + origin, or null when it is not a documents URL.
const resolveDocumentsUrl = (
  embedDocument: EmbedDocument | undefined,
  baseDomain: string,
): { url: URL; origin: string } | null => {
  if (embedDocument === undefined || !('url' in embedDocument)) {
    return null
  }
  const parsed = ((): URL | null => {
    try {
      return new URL(embedDocument.url)
    } catch {
      return null
    }
  })()
  if (parsed === null) {
    return null
  }
  // https only, except in local dev (http on a real domain would be a downgrade).
  const isLocalDev = isLocalDevDomain(baseDomain)
  if (parsed.protocol !== 'https:' && !(isLocalDev && parsed.protocol === 'http:')) {
    return null
  }
  // The host must be exactly ONE DNS label above baseDomain (the tenant): not the
  // apex, and not a nested subdomain, so a crafted deeper origin can't be reached.
  const isTenantOfBaseDomain = ((): boolean => {
    if (!parsed.host.endsWith(`.${baseDomain}`)) {
      return false
    }
    const label = parsed.host.slice(0, parsed.host.length - baseDomain.length - 1)
    return label.length > 0 && !label.includes('.')
  })()
  if (!isTenantOfBaseDomain || !DOCUMENTS_PATH_PATTERN.test(parsed.pathname)) {
    return null
  }
  return { url: parsed, origin: parsed.origin }
}

export const buildEditorURL = ({
  editorOrigin,
  locale,
  encodedContext,
  hasDocumentUrl,
  openFallbackUrl,
}: {
  editorOrigin: string
  locale: Locale | undefined
  encodedContext: string | null
  hasDocumentUrl: boolean
  openFallbackUrl: string | null
}): string => {
  const url = new URL(`/${locale ?? 'en'}/editor`, editorOrigin)
  if (encodedContext !== null) {
    url.searchParams.set('context', encodedContext)
  }
  if (hasDocumentUrl) {
    url.searchParams.set('loadingPlaceholder', 'true')
  }
  if (openFallbackUrl !== null) {
    url.searchParams.set('open', openFallbackUrl)
  }
  return url.href
}

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read document'))
    // A site that sends its type twice gives `type, type`, and a comma ends the header of a data URL
    const [type = ''] = blob.type.split(',')
    reader.readAsDataURL(blob.slice(0, blob.size, type))
  })

// Read the body stream with a running byte cap so an over-sized (or
// Content-Length-less) response is aborted mid-stream instead of buffered whole.
const readStreamCapped = async (params: {
  body: ReadableStream<Uint8Array>
  capBytes: number
  onChunk: () => void
}): Promise<BlobPart[] | null> => {
  const { body, capBytes, onChunk } = params
  const reader = body.getReader()
  const chunks: BlobPart[] = []
  // Streaming accumulation: the running counter must mutate as chunks arrive.
  let receivedBytes = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      return chunks
    }
    onChunk()
    receivedBytes += value.byteLength
    if (receivedBytes > capBytes) {
      await reader.cancel()
      return null
    }
    // Copy into a fresh ArrayBuffer-backed view so it is a valid BlobPart
    // (the reader yields ArrayBufferLike-backed chunks).
    chunks.push(new Uint8Array(value))
  }
}

const makeStallWatchdog = (onStall: () => void): { progress: () => void; stop: () => void } => {
  const arm = (): ReturnType<typeof setTimeout> => setTimeout(onStall, HOST_FETCH_STALL_MS)
  // Re-armed on every sign of progress, so a slow but steady download is never cut.
  let timer = arm()
  return {
    progress: () => {
      clearTimeout(timer)
      timer = arm()
    },
    stop: () => clearTimeout(timer),
  }
}

const fetchDocumentAsDataUrl = async (url: string, signal: AbortSignal): Promise<string | null> => {
  if (signal.aborted) {
    return null
  }
  const fetchController = new AbortController()
  const abortFetch = (): void => fetchController.abort()
  signal.addEventListener('abort', abortFetch, { once: true })
  const watchdog = makeStallWatchdog(abortFetch)
  try {
    const response = await fetch(url, { method: 'GET', credentials: 'same-origin', signal: fetchController.signal })
    watchdog.progress()
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const contentLength = response.headers.get('content-length')
    if (contentLength !== null && Number(contentLength) > DOCUMENT_SIZE_CAP_BYTES) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const body = response.body
    if (body === null) {
      // No readable stream (e.g. an opaque response): we can't enforce the cap
      // without buffering the whole body, so decline and let the editor's ?open
      // loader fetch it instead.
      return null
    }
    // readStreamCapped cancels the reader (stopping the download) if the cap is hit.
    const chunks = await readStreamCapped({ body, capBytes: DOCUMENT_SIZE_CAP_BYTES, onChunk: watchdog.progress })
    if (chunks === null) {
      return null
    }
    const contentType = response.headers.get('content-type') ?? 'application/pdf'
    return await blobToDataUrl(new Blob(chunks, { type: contentType }))
  } catch {
    return null
  } finally {
    watchdog.stop()
    signal.removeEventListener('abort', abortFetch)
  }
}

// --- Document loading (shared by the create + attach paths) -----------------

const fetchThroughClient = async (params: {
  fetchDocument: FetchDocument
  url: string
  signal: AbortSignal
  safeLogger: BridgeLogger
}): Promise<string | null> => {
  const { fetchDocument, url, signal, safeLogger } = params
  if (signal.aborted) {
    return null
  }
  try {
    const file = await fetchDocument({ url, signal })
    if (file === null || signal.aborted) {
      return null
    }
    if (!(file instanceof Blob)) {
      safeLogger.warn('fetch_document_failed', { reason: 'not_a_blob' })
      return null
    }
    const isUsable = file.size > 0 && file.size <= CLIENT_DOCUMENT_SIZE_CAP_BYTES
    return isUsable ? await blobToDataUrl(file) : null
  } catch (error) {
    if (!signal.aborted) {
      // The name alone: a message can hold the document's signed URL
      safeLogger.warn('fetch_document_failed', { reason: error instanceof Error ? error.name : 'unknown' })
    }
    return null
  }
}

// A PDF's header can follow up to 1024 bytes of anything else. The slice is a multiple of 4: base64 decodes by fours.
const PDF_HEADER_BASE64_LENGTH = 1368

// A site answers with its sign-in page, or with nothing, in place of a file it protects. Some also serve a PDF as
// text/html, so the type alone does not tell.
const isSignInPageOrEmpty = (dataUrl: string): boolean => {
  const contentStart = dataUrl.indexOf(',') + 1
  const content = dataUrl.slice(contentStart, contentStart + PDF_HEADER_BASE64_LENGTH)
  return content === '' || (/^data:text\/html/i.test(dataUrl) && !atob(content).includes('%PDF-'))
}

const resolveDataUrl = async (params: {
  embedDocument: EmbedDocument
  fetchDocument: FetchDocument | undefined
  signal: AbortSignal
  safeLogger: BridgeLogger
}): Promise<string | null> => {
  const { embedDocument, fetchDocument, signal, safeLogger } = params
  if ('dataUrl' in embedDocument) {
    return embedDocument.dataUrl
  }
  if ('file' in embedDocument) {
    return blobToDataUrl(embedDocument.file).catch(() => null)
  }
  const { url } = embedDocument
  if (fetchDocument === undefined) {
    return fetchDocumentAsDataUrl(url, signal)
  }
  const isOnPageOrigin = new URL(url).origin === window.location.origin
  if (isOnPageOrigin) {
    const pageDataUrl = await fetchDocumentAsDataUrl(url, signal)
    return pageDataUrl === null || isSignInPageOrEmpty(pageDataUrl)
      ? fetchThroughClient({ fetchDocument, url, signal, safeLogger })
      : pageDataUrl
  }
  return (await fetchThroughClient({ fetchDocument, url, signal, safeLogger })) ?? fetchDocumentAsDataUrl(url, signal)
}

const documentNameOf = (embedDocument: EmbedDocument): string | undefined => {
  if (embedDocument.name !== undefined) {
    return embedDocument.name
  }
  if ('url' in embedDocument) {
    return extractDocumentName(embedDocument.url)
  }
  if ('file' in embedDocument && embedDocument.file instanceof File) {
    return embedDocument.file.name
  }
  return undefined
}

// Loads `document` into the editor; the bridge holds LOAD_DOCUMENT until the editor
// answers. `onHostFetchFail` is the create path's ?open fallback for a `url` document
// (re-navigate the iframe we own). The attach path passes none (it must never touch an
// iframe the consumer rendered), nor does the create path for a file or data URL. A load
// ended by dispose or by a caller's own load is not a failure: nothing is logged.
const loadInitialDocument = async (params: {
  loadDocumentAtMount: IframeActions['loadDocument']
  embedDocument: EmbedDocument
  fetchDocument: FetchDocument | undefined
  signal: AbortSignal
  safeLogger: BridgeLogger
  onHostFetchFail: (() => void) | undefined
}): Promise<void> => {
  const { loadDocumentAtMount, embedDocument, fetchDocument, signal, safeLogger, onHostFetchFail } = params
  const name = documentNameOf(embedDocument)
  const { page } = embedDocument
  const dataUrl = await resolveDataUrl({ embedDocument, fetchDocument, signal, safeLogger })
  if (signal.aborted) {
    return
  }
  if (dataUrl === null) {
    if (onHostFetchFail !== undefined) {
      onHostFetchFail()
      return
    }
    safeLogger.error('load_document_failed', {
      code: 'unexpected:unknown',
      message: 'could not resolve the document to a data URL, and no ?open fallback applies (an attached iframe, or a document given as a file)',
    })
    return
  }
  const result = await loadDocumentAtMount({ dataUrl, name, page })
  const failedOnItsOwn = !result.success && !signal.aborted
  if (failedOnItsOwn) {
    safeLogger.error('load_document_failed', { code: result.error.code, message: result.error.message })
  }
}

// --- Attach to an existing iframe -------------------------------------------

const attachToIframe = (
  iframe: HTMLIFrameElement,
  editorOrigin: string,
  { document: embedDocument, fetchDocument, logger = NOOP_LOGGER, webMCP }: CreateEmbedArgs,
  documentsUrl: { url: URL; origin: string } | null,
): Embed => {
  // A documents URL loads by NAVIGATING the iframe, which we only do for an iframe
  // we create. We must not touch a consumer-owned iframe's src, so reject it here
  // rather than silently no-op (the consumer should point their iframe at it, or
  // pass a container target instead).
  if (documentsUrl !== null) {
    throw new EmbedConfigError(
      'invalid_document',
      'a SimplePDF documents URL loads by navigating the iframe, which createEmbed only does when it creates one (a container target). For an existing <iframe>, point it at the documents URL yourself.',
    )
  }
  // The consumer set this iframe's src. If it points at a different origin than
  // the one we derived from companyIdentifier, the bridge would post into the void and
  // time out 60s later; catch the mismatch up front instead.
  // Read the raw attribute, not iframe.src: the property resolves an empty/relative
  // src against the page URL, which would false-positive on an iframe with no src.
  const srcAttr = iframe.getAttribute('src')
  const iframeOrigin = ((): string | null => {
    if (srcAttr === null || srcAttr.trim() === '') {
      return null
    }
    try {
      const url = new URL(srcAttr)
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
    } catch {
      return null
    }
  })()
  if (iframeOrigin !== null && iframeOrigin !== editorOrigin) {
    throw new EmbedConfigError(
      'invalid_target',
      `the iframe at this target points at ${iframeOrigin}, but the editor origin derived from companyIdentifier is ${editorOrigin}. Point the iframe at ${editorOrigin}, or fix the companyIdentifier.`,
    )
  }
  const safeLogger = makeSafeLogger(logger)
  // The consumer owns this iframe, so dispose() does NOT remove it.
  const { embed, loadDocumentAtMount, initialLoadSignal } = attachEmbed({
    getIframe: () => iframe,
    editorOrigin,
    logger: safeLogger,
    webMCP,
  })
  if (embedDocument !== undefined) {
    void loadInitialDocument({
      loadDocumentAtMount,
      embedDocument,
      fetchDocument,
      signal: initialLoadSignal,
      safeLogger,
      onHostFetchFail: undefined,
    })
  }
  return embed
}

// --- Create the iframe inside a container -----------------------------------

const mountIntoContainer = (
  container: HTMLElement,
  editorOrigin: string,
  { document: mountDocument, fetchDocument, locale, context, iframeAttrs, logger = NOOP_LOGGER, webMCP }: CreateEmbedArgs,
  documentsUrl: { url: URL; origin: string } | null,
): Embed => {
  const hasDocumentUrl = mountDocument !== undefined && 'url' in mountDocument
  const encodedContext = encodeContext(context)

  const iframe = document.createElement('iframe')
  iframe.title = iframeAttrs?.title ?? 'SimplePDF'
  iframe.setAttribute('referrerPolicy', 'no-referrer-when-downgrade')
  // The editor needs clipboard access for copy/paste, and web-share so the editor's
  // share-sheet download path works on iOS — navigator.share is permissions-policy
  // gated in cross-origin iframes and rejects without the delegation. Default both
  // on (overridable).
  iframe.setAttribute('allow', iframeAttrs?.allow ?? 'clipboard-read; clipboard-write; web-share')
  if (iframeAttrs?.sandbox !== undefined) {
    iframe.setAttribute('sandbox', iframeAttrs.sandbox)
    // Chromium silently no-ops these editor actions inside a sandboxed frame missing the
    // token — no error, no event, nothing happens ("allow-downloads" gates the Download
    // button, "allow-modals" gates the print dialog behind "Print document"). console (not
    // the logger, which defaults to noop) so the misconfiguration is visible to the
    // integrator during development.
    const sandboxTokens = iframeAttrs.sandbox.split(/\s+/).map((token) => token.toLowerCase())
    if (!sandboxTokens.includes('allow-downloads')) {
      console.warn(
        '[SimplePDF] The iframe "sandbox" attribute is missing "allow-downloads": the editor\'s Download button will be silently blocked by the browser. Add "allow-downloads" to your sandbox tokens.',
      )
    }
    if (!sandboxTokens.includes('allow-modals')) {
      console.warn(
        '[SimplePDF] The iframe "sandbox" attribute is missing "allow-modals": the editor\'s "Print document" action will be silently ignored by the browser. Add "allow-modals" to your sandbox tokens.',
      )
    }
  }
  if (iframeAttrs?.className !== undefined) {
    iframe.className = iframeAttrs.className
  }
  iframe.style.border = '0'
  iframe.style.width = '100%'
  iframe.style.height = '100%'
  if (iframeAttrs?.style !== undefined) {
    Object.assign(iframe.style, iframeAttrs.style)
  }
  iframe.src =
    documentsUrl !== null
      ? ((): string => {
          // Navigate straight to the stored document; carry the context through
          // (the documents route forwards ?context= to the submission too) while
          // preserving the URL's own query, e.g. ?link=.
          const src = new URL(documentsUrl.url.href)
          if (encodedContext !== null) {
            src.searchParams.set('context', encodedContext)
          }
          return src.href
        })()
      : buildEditorURL({
          editorOrigin,
          locale,
          encodedContext,
          hasDocumentUrl,
          openFallbackUrl: null,
        })
  container.appendChild(iframe)

  // createEmbed's own logging must be just as throw-isolated as the bridge's.
  const safeLogger = makeSafeLogger(logger)
  const { embed, loadDocumentAtMount, initialLoadSignal, markEditorReloading } = attachEmbed({
    getIframe: () => iframe,
    editorOrigin,
    logger: safeLogger,
    onDispose: () => iframe.remove(),
    webMCP,
  })

  // A documents URL is loaded by the navigation above; only the PDF / data-URL /
  // file arms need the async host-fetch + LOAD_DOCUMENT (the `url` arm with the ?open
  // fallback).
  if (mountDocument !== undefined && documentsUrl === null) {
    const openFallbackUrl = 'url' in mountDocument ? mountDocument.url : null
    void loadInitialDocument({
      loadDocumentAtMount,
      embedDocument: mountDocument,
      fetchDocument,
      signal: initialLoadSignal,
      safeLogger,
      // Host-fetch failed (CORS/size/network/stall): re-navigate the iframe we own
      // through the editor's ?open loader, which fetches the URL (as given at
      // mount) inside the editor. A file or data URL has no such fallback.
      onHostFetchFail:
        openFallbackUrl === null
          ? undefined
          : () => {
              iframe.src = buildEditorURL({
                editorOrigin,
                locale,
                encodedContext,
                hasDocumentUrl: false,
                openFallbackUrl,
              })
              markEditorReloading()
            },
    })
  }

  return embed
}

// The single way to embed the SimplePDF editor. Point `target` at a container and
// we create the iframe inside it; point it at an existing <iframe> you rendered
// (already showing the editor) and we bridge to it instead. Either way you get the
// same typed `Embed` handle. Throws `EmbedConfigError` synchronously on bad config.
export const createEmbed = (args: CreateEmbedArgs): Embed => {
  // Runtime guard for untyped JS callers passing a non-object (null / undefined /
  // a primitive) where TS would require the config object.
  if (typeof args !== 'object' || !args) {
    throw new EmbedConfigError(
      'invalid_config',
      `createEmbed expects a config object { target, companyIdentifier, ... } (received ${describeValue(args)}).`,
    )
  }
  assertValidCompanyIdentifier(args.companyIdentifier)
  if (args.baseDomain !== undefined && typeof args.baseDomain !== 'string') {
    throw new EmbedConfigError('invalid_config', `baseDomain must be a string (received ${describeValue(args.baseDomain)}).`)
  }
  assertValidDocument(args.document)
  if (args.fetchDocument !== undefined && typeof args.fetchDocument !== 'function') {
    throw new EmbedConfigError('invalid_config', `fetchDocument must be a function (received ${describeValue(args.fetchDocument)}).`)
  }
  assertValidWebMCPOptions(args.webMCP)
  const baseDomain = args.baseDomain ?? DEFAULT_BASE_DOMAIN
  // A SimplePDF documents URL carries its own origin (a possibly-different
  // companyIdentifier subdomain); the bridge then targets that origin instead of
  // the configured one.
  const documentsUrl = resolveDocumentsUrl(args.document, baseDomain)
  const editorOrigin = documentsUrl?.origin ?? buildEditorDomain({ companyIdentifier: args.companyIdentifier, baseDomain })
  const element = resolveTarget(args.target)
  if (element instanceof HTMLIFrameElement) {
    return attachToIframe(element, editorOrigin, args, documentsUrl)
  }
  return mountIntoContainer(element, editorOrigin, args, documentsUrl)
}
