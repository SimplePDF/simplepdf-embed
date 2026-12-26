// The PDFs of the host page: which elements hold one, and the WebMCP tools an in-browser agent
// finds as soon as the page loads. Listing and opening run in the page, so they need no editor:
// the client supplies how a document opens. The editor's own tools are there from the start too,
// so an agent sees what opening a document makes possible, and reach whichever editor is open.
//
// The WordPress plugin mirrors the link rule of the script version it bundles in PHP, pinned by its
// own copy of the fixture.
// CF: web/src/__tests__/fixtures/pdf-link-cases.json

import { type BridgeLogger, makeSafeLogger, NOOP_LOGGER } from './logger'
import { assertValidWebMCPOptions, extractDocumentName } from './mount'
import { checkPageDocument, isPDFContentType, type PageDocumentCheck } from './page-document-check'
import type { BridgeResult, Embed } from './types'
import { addPageOverlay, type CallToolResult, findModelContext, registerTool, toTextToolResult, type WebMCPTool } from './webmcp-registry'
import { normalizeWebMCPOptions, type WebMCPOptions } from './webmcp-shared'
import { getWireDispatch, type WireDispatch } from './wire-dispatch'

const EXCLUDED_CLASS = 'exclude-simplepdf'
const OPT_IN_CLASS = 'simplepdf'
const SIMPLEPDF_LINK_PATTERN = /^https:\/\/[^.]+\.simplepdf\.com(\/[^/]+)?\/(form|documents)\/.+/
const DOCUMENT_PROTOCOLS: readonly string[] = ['blob:', 'data:', 'http:', 'https:']
const MAX_LABEL_LENGTH = 200
// The list answers with what is known by then: one slow server must not hold every document back.
const LIST_CHECKS_WAIT_MS = 5_000
const OPEN_TIMEOUT_MS = 60_000
// A document library can hold thousands: its server is not asked about each of them.
const MAX_CHECKED_DOCUMENTS = 50

export type PageDocument = {
  // Stable while the page keeps the document: made from its URL and its rank among equal URLs.
  id: string
  url: string
  name: string | null
  label: string | null
}

// `declared_pdf_link`: only its `type` or `download` says PDF, not its address.
// `opt_in`: the `simplepdf` class, the page author's own word that the element opens the editor.
/** @internal Shared with @simplepdf/web-embed-pdf; not part of the consumer contract. */
export type PageElement = {
  kind: 'declared_pdf_link' | 'opt_in' | 'pdf_frame' | 'pdf_link' | 'simplepdf_link'
  url: string | null
}

const parseUrl = (url: string, base?: string): URL | null => {
  try {
    return new URL(url, base)
  } catch {
    return null
  }
}

const readUrl = (element: Element, attributeName: string): string | null => {
  // The browser's own reading of a link follows the page's charset, which `new URL` does not.
  if (element instanceof HTMLAnchorElement && element.hasAttribute('href')) {
    return element.href
  }
  const value = element.getAttribute(attributeName)
  return value === null ? null : (parseUrl(value, element.baseURI)?.href ?? value)
}

const hasPDFExtension = (value: string): boolean => value.toLowerCase().endsWith('.pdf')

/** @internal Shared with @simplepdf/web-embed-pdf; not part of the consumer contract. */
export const hasPDFPath = (url: string): boolean => {
  const parsed = parseUrl(url)
  return parsed !== null && hasPDFExtension(parsed.pathname)
}

const hasPDFType = (element: Element): boolean =>
  isPDFContentType(element.getAttribute('type'))

// `#` and `javascript:` lead to no file: the page's own script makes it at the click.
const leadsToFile = (url: string, pageUrl: string): boolean => {
  const withoutHash = (address: string): string => address.split('#')[0] ?? address
  return /^(?:blob|data|https?):/i.test(url) && withoutHash(url) !== withoutHash(pageUrl)
}

const readFrameUrl = (element: Element): string | null => {
  switch (element.localName) {
    case 'embed':
    case 'iframe':
      return readUrl(element, 'src')
    case 'object':
      return readUrl(element, 'data')
    default:
      return null
  }
}

// The one rule for what counts as a PDF on a page.
/** @internal Shared with @simplepdf/web-embed-pdf; not part of the consumer contract. */
export const classifyPageElement = (element: Element): PageElement | null => {
  if (element.classList.contains(EXCLUDED_CLASS)) {
    return null
  }
  const frameUrl = readFrameUrl(element)
  if (frameUrl !== null && (hasPDFType(element) || hasPDFPath(frameUrl))) {
    return { kind: 'pdf_frame', url: frameUrl }
  }
  const url = readUrl(element, 'href')
  if (element.matches(`.${OPT_IN_CLASS}`)) {
    return { kind: 'opt_in', url }
  }
  if (element.localName !== 'a' || url === null) {
    return null
  }
  if (SIMPLEPDF_LINK_PATTERN.test(url)) {
    return { kind: 'simplepdf_link', url }
  }
  if (hasPDFExtension(url) || hasPDFPath(url)) {
    return { kind: 'pdf_link', url }
  }
  const isDeclaredPDF = hasPDFType(element) || hasPDFExtension(element.getAttribute('download')?.trim() ?? '')
  return isDeclaredPDF && leadsToFile(url, element.ownerDocument.URL) ? { kind: 'declared_pdf_link', url } : null
}

// Every element classifyPageElement can recognise.
/** @internal Shared with @simplepdf/web-embed-pdf; not part of the consumer contract. */
export const PAGE_ELEMENT_SELECTOR = `a, embed, iframe, object, .${OPT_IN_CLASS}`

const readLabel = (element: Element): string | null => {
  const candidates = [
    element.getAttribute('aria-label'),
    element.textContent,
    element.querySelector('img[alt]')?.getAttribute('alt'),
    element.getAttribute('title'),
  ]
  const label = candidates.map((candidate) => candidate?.replace(/\s+/g, ' ').trim()).find((candidate) => candidate)
  return label?.slice(0, MAX_LABEL_LENGTH) ?? null
}

const readName = (element: Element, url: URL, kind: PageElement['kind']): string | null => {
  const downloadName = element.getAttribute('download')?.trim() ?? ''
  if (hasPDFExtension(downloadName)) {
    return downloadName.slice(0, MAX_LABEL_LENGTH)
  }
  // The path of a SimplePDF link holds the document's id, not a file name.
  const hasFileName = kind !== 'simplepdf_link' && (url.protocol === 'http:' || url.protocol === 'https:')
  return hasFileName ? extractDocumentName(url.pathname).slice(0, MAX_LABEL_LENGTH) || null : null
}

// 32-bit FNV-1a, enough for an id: equal hashes are ranked, so ids never repeat on a page.
const hashUrl = (url: string): string => {
  // An indexed loop: a data: URL holds a whole file, and copying it into an array freezes the page.
  let hash = 0x811c9dc5
  for (let index = 0; index < url.length; index += 1) {
    hash = Math.imul(hash ^ url.charCodeAt(index), 0x01000193) >>> 0
  }
  return hash.toString(36)
}

type ScannedDocument = PageDocument & { kind: PageElement['kind'] }

const scanPageDocuments = (document: Document): ScannedDocument[] => {
  const countByHash = new Map<string, number>()
  return [...document.querySelectorAll(PAGE_ELEMENT_SELECTOR)].flatMap((element): ScannedDocument[] => {
    const pageElement = classifyPageElement(element)
    const url = pageElement?.url ? parseUrl(pageElement.url) : null
    if (pageElement === null || url === null || !DOCUMENT_PROTOCOLS.includes(url.protocol)) {
      return []
    }
    const hash = hashUrl(url.href)
    const rank = (countByHash.get(hash) ?? 0) + 1
    countByHash.set(hash, rank)
    return [
      {
        id: `pdf_${hash}_${rank}`,
        kind: pageElement.kind,
        url: url.href,
        name: readName(element, url, pageElement.kind),
        label: readLabel(element),
      },
    ]
  })
}

const checkScannedDocument = ({ kind, url }: ScannedDocument, deadline: AbortSignal): Promise<PageDocumentCheck> => {
  switch (kind) {
    case 'simplepdf_link':
      // A page of SimplePDF that opens the document, never the PDF file itself.
      return Promise.resolve('possible_pdf')
    case 'declared_pdf_link':
    case 'opt_in':
    case 'pdf_frame':
    case 'pdf_link':
      return checkPageDocument(url, deadline)
    default:
      kind satisfies never
      return Promise.resolve('possible_pdf')
  }
}

const keepPDFs = async (scannedDocuments: ScannedDocument[]): Promise<PageDocument[]> => {
  const deadline = new AbortController()
  const timeoutId = setTimeout(() => deadline.abort(), LIST_CHECKS_WAIT_MS)
  const undecided = new Promise<PageDocumentCheck>((resolve) =>
    deadline.signal.addEventListener('abort', () => resolve('possible_pdf'), { once: true }),
  )
  const checks = await Promise.all(
    scannedDocuments.map((scanned, index) =>
      index < MAX_CHECKED_DOCUMENTS ? Promise.race([checkScannedDocument(scanned, deadline.signal), undecided]) : 'possible_pdf',
    ),
  )
  clearTimeout(timeoutId)
  return scannedDocuments.flatMap(({ kind: _kind, ...pageDocument }, index) =>
    checks[index] === 'not_pdf' ? [] : [pageDocument],
  )
}

// The PDFs on the page now, scanned on every call. What the server says is not a PDF is left out;
// what the page cannot check stays, as the editor can often open it (another site's file).
export const findPageDocuments = (document: Document): Promise<PageDocument[]> =>
  keepPDFs(scanPageDocuments(document))

// Resolves once the editor has loaded the document, or with why it did not.
export type OpenPageDocument = (pageDocument: PageDocument) => Promise<BridgeResult>

const LIST_TOOL = {
  name: 'simplepdf_embed_list_page_documents',
  description:
    'List the PDFs on this web page: links to a PDF and PDFs shown in the page. Works before any editor is open. Scans the page on every call. Returns documents, each with an id to open it with, its url, its file name and its label (the link text). name and label are null when there is none. A link can come from another visitor of the page (a comment, a message): check the site in its url.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, untrustedContentHint: true },
} as const satisfies Omit<WebMCPTool, 'execute'>

const OPEN_TOOL = {
  name: 'simplepdf_embed_open_page_document',
  description:
    'Open a PDF of this web page in the SimplePDF editor, over the page, by its id from simplepdf_embed_list_page_documents. Destructive: a document already open in that editor is replaced and every edit in it is discarded. Replies once the document is loaded: the other simplepdf_embed tools then act on it. An id no longer on the page answers not_found:document. Returns the document opened: check that it is the one you meant.',
  inputSchema: {
    type: 'object',
    properties: { id: { type: 'string', description: 'ID of the document, from the list of page documents.' } },
    required: ['id'],
    additionalProperties: false,
  },
  annotations: { destructiveHint: true, openWorldHint: true, untrustedContentHint: true },
} as const satisfies Omit<WebMCPTool, 'execute'>

// data: URLs carry the file itself, which an agent has no use for.
const toListedDocument = (pageDocument: PageDocument): PageDocument => ({
  ...pageDocument,
  url: pageDocument.url.startsWith('data:') ? (pageDocument.url.split(',')[0] ?? 'data:') : pageDocument.url,
})

const readDocumentId = (input: unknown): string | null => {
  const isInputObject = typeof input === 'object' && input !== null
  if (!isInputObject || !('id' in input) || typeof input.id !== 'string' || Object.keys(input).length !== 1) {
    return null
  }
  return input.id
}

const withOpenTimeout = async (opening: Promise<BridgeResult>): Promise<BridgeResult> => {
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  const timedOut = new Promise<BridgeResult>((resolve) => {
    timer.id = setTimeout(
      () =>
        resolve({
          success: false,
          error: { code: 'unexpected:timeout', message: `The document did not load within ${OPEN_TIMEOUT_MS}ms` },
        }),
      OPEN_TIMEOUT_MS,
    )
  })
  try {
    return await Promise.race([opening, timedOut])
  } finally {
    clearTimeout(timer.id)
  }
}

const executeOpen = async ({
  hasEditorTools,
  openDocument,
  input,
  callSignal,
  pageSignal,
}: {
  // Whether the editor tools act on what `openDocument` opens.
  hasEditorTools: () => Promise<boolean>
  openDocument: OpenPageDocument
  input: unknown
  callSignal: AbortSignal | undefined
  // Aborted when the page withdraws or replaces its tools.
  pageSignal: AbortSignal
}): Promise<CallToolResult> => {
  const documentId = readDocumentId(input)
  if (documentId === null) {
    return toTextToolResult({
      success: false,
      error: { code: 'bad_request:invalid_input', message: 'Expected { "id": string } and no other key' },
    })
  }
  // Only this one is checked: a slow server elsewhere on the page does not hold it back.
  const matches = scanPageDocuments(document).filter(({ id }) => id === documentId)
  const [pageDocument] = await keepPDFs(matches)
  if (pageDocument === undefined) {
    // A long list holds links it did not check: listing again would only show this one again.
    const message =
      matches.length === 0
        ? `No PDF with the id "${documentId}" is on the page: list them again`
        : `"${documentId}" leads to no PDF: try another one`
    return toTextToolResult({
      success: false,
      error: { code: 'not_found:document', message },
    })
  }
  // Cancelled during the check: opening now would discard the edits of the document on screen.
  callSignal?.throwIfAborted()
  if (pageSignal.aborted) {
    return toTextToolResult({
      success: false,
      error: { code: 'unexpected:bridge_disposed', message: 'The page changed its tools: list again' },
    })
  }
  const opened = await withOpenTimeout(openDocument(pageDocument))
  if (!opened.success) {
    return toTextToolResult(opened)
  }
  // An SDK published before 0.13.0 keeps its tools on its own document: a success here would send
  // the agent's next fill or submit there.
  if (!(await hasEditorTools())) {
    return toTextToolResult({
      success: false,
      error: {
        code: 'conflict:tools_held_by_page_editor',
        message:
          "The document is open for the person, but the simplepdf_embed tools act on the page's own editor, not on it: do not use them for this document",
      },
    })
  }
  return toTextToolResult({ success: true, data: toListedDocument(pageDocument) })
}

// Creating a PDF needs no document: these open an empty editor when there is none.
// Following up on a build does not: its job closed with its editor.
const startsAuthoring = ({ wireType, data }: Parameters<WireDispatch>[0]): boolean => {
  const isBuild =
    wireType === 'BUILD_PDF' && typeof data === 'object' && data !== null && 'action' in data && data.action === 'build'
  return isBuild || wireType === 'GET_DOCUMENTATION'
}

// Answers the editor tools while no editor is open. An arbitrary URL opens nothing here: an agent
// starts from the page's own documents, or creates one.
const makeDispatchWithoutEditor = ({
  canAuthor,
  canOpen,
  getDispatch,
  openEmptyEditor,
}: {
  canAuthor: boolean
  canOpen: boolean
  getDispatch: () => WireDispatch | undefined
  openEmptyEditor: () => Promise<BridgeResult>
}): WireDispatch => {
  // Shared by the calls made while it opens: a second editor would replace the first.
  const emptyEditor: { opening: Promise<BridgeResult> | null } = { opening: null }
  const nextStep = canOpen
    ? `Call ${LIST_TOOL.name}, then ${OPEN_TOOL.name} with the id of the one to work on`
    : "Ask the person to open one of the page's PDFs"
  const refuse: WireDispatch = () =>
    Promise.resolve({
      success: false,
      error: {
        code: 'bad_request:no_document_loaded',
        message: `No document is open. ${nextStep}${canAuthor ? ', or simplepdf_embed_build_pdf to create a PDF' : ''}.`,
      },
    })
  return async (params) => {
    if (!canAuthor || !startsAuthoring(params)) {
      return refuse(params)
    }
    emptyEditor.opening = emptyEditor.opening ?? openEmptyEditor().finally(() => {
      emptyEditor.opening = null
    })
    const opened = await emptyEditor.opening
    return opened.success ? (getDispatch() ?? refuse)(params) : opened
  }
}

// Registers every tool until `signal` aborts. Returns whether the page has a model context to hold
// them, so the caller can try again later. Withholding `loadDocument` withholds the open tool too: both
// replace the document in the editor. Throws EmbedConfigError on a malformed `webMCP`.
export const registerPageTools = ({
  getEmbed,
  hasOtherEditor,
  openDocument,
  openEmptyEditor,
  webMCP,
  signal,
  logger = NOOP_LOGGER,
}: {
  // The editor the client opened, or null.
  getEmbed: () => Embed | null
  // Another SimplePDF editor is embedded in the page: the editor tools are left to it, and to the
  // editor the client opens.
  hasOtherEditor: boolean
  openDocument: OpenPageDocument
  // Resolves once `getEmbed` returns the empty editor, or with why it did not open.
  openEmptyEditor: () => Promise<BridgeResult>
  webMCP: WebMCPOptions
  signal: AbortSignal
  logger?: BridgeLogger
}): boolean => {
  assertValidWebMCPOptions(webMCP)
  const webMCPOptions = normalizeWebMCPOptions(webMCP)
  if (!webMCPOptions.enabled || signal.aborted) {
    return false
  }
  const safeLogger = makeSafeLogger(logger)
  const modelContext = ((): ReturnType<typeof findModelContext> => {
    try {
      return findModelContext()
    } catch (error) {
      safeLogger.error('webmcp.discovery_failed', { message: error instanceof Error ? error.message : String(error) })
      return undefined
    }
  })()
  if (modelContext === undefined) {
    return false
  }
  const hasEditorTools = async (): Promise<boolean> =>
    !hasOtherEditor || (await import('./webmcp')).waitForOfferedTools(webMCPOptions.exclude)
  const listTool: WebMCPTool = {
    ...LIST_TOOL,
    execute: async (_input, options) => {
      options?.signal.throwIfAborted()
      const documents = await findPageDocuments(document)
      return toTextToolResult({ success: true, data: { documents: documents.map(toListedDocument) } })
    },
  }
  const openTool: WebMCPTool = {
    ...OPEN_TOOL,
    execute: (input, options) => {
      options?.signal.throwIfAborted()
      return executeOpen({ hasEditorTools, openDocument, input, callSignal: options?.signal, pageSignal: signal })
    },
  }
  const canOpen = !webMCPOptions.exclude.includes('loadDocument')
  const tools = canOpen ? [listTool, openTool] : [listTool]
  for (const tool of tools) {
    registerTool({ modelContext, tool, signal, logger: safeLogger })
  }
  void import('./webmcp')
    .then(({ listOfferedWireTypes, registerWebMCPTools }) => {
      const { exclude } = webMCPOptions
      const getDispatch = (): WireDispatch | undefined => {
        const embed = getEmbed()
        return embed === null ? undefined : getWireDispatch(embed)
      }
      addPageOverlay({ getDispatch, wireTypes: listOfferedWireTypes(exclude) }, signal)
      if (!hasOtherEditor) {
        const canAuthor = !exclude.includes('buildPdf')
        const dispatch = makeDispatchWithoutEditor({ canAuthor, canOpen, getDispatch, openEmptyEditor })
        registerWebMCPTools({ dispatch, exclude, signal, logger: safeLogger })
      }
    })
    .catch((error: unknown) => {
      safeLogger.error('webmcp.load_failed', { message: error instanceof Error ? error.message : String(error) })
    })
  return true
}
