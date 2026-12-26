// Registers the editor operations as WebMCP tools on the HOST page's model context
// and executes each call over the bridge's wire dispatch, so the
// editor validates the agent's input exactly as it validates every other request. For
// a tool that lists `acceptedKeys` an unknown key is refused here, named as the agent spelled it:
// the bridge converts keys, so the editor could name another spelling.
// The host page is where an in-browser agent looks: tools registered inside the
// editor iframe are not discovered, which is why the SDK lifts them here. Each tool
// is the manifest's record, the one the editor registers on its own page: same name,
// description, snake_case input schema and hints, and the same wire-shaped Result.
//
// Loaded lazily, and only when `webMCP` is enabled and the page exposes a model context, so nothing
// here (nor the record table it reads) is downloaded otherwise: by page-documents.ts when the page
// registers every tool up front, or by the bridge once the editor answers (or at the end of its
// readiness-probe window).
// CF: https://webmachinelearning.github.io/webmcp/

import type { MethodName, WireType } from './generated/contract'
import { WEBMCP_TOOLS, type WebMCPToolRecord } from './generated/webmcp-tools'
import type { BridgeLogger } from './logger'
import type { BridgeResult } from './types'
import { type CallToolResult, findModelContext, findOverlayDispatch, hasLiveTools, registerTool, type ToolContent, toTextToolResult, type WebMCPTool } from './webmcp-registry'
import type { WireDispatch } from './wire-dispatch'

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'

// Both an annotated page and a build preview carry their PNG once as a native MCP image.
const splitPageImage = (render: unknown): { image: ToolContent; metadata: Record<string, unknown> } | null => {
  if (typeof render !== 'object' || render === null || !('image_data_url' in render)) {
    return null
  }
  const { image_data_url: image, ...metadata } = render
  if (typeof image !== 'string' || !image.startsWith(PNG_DATA_URL_PREFIX)) {
    return null
  }
  return { image: { type: 'image', data: image.slice(PNG_DATA_URL_PREFIX.length), mimeType: 'image/png' }, metadata }
}

const toAnnotatedPageToolResult = (result: BridgeResult<unknown>): CallToolResult => {
  if (!result.success) {
    return toTextToolResult(result)
  }
  const page = splitPageImage(result.data)
  if (page === null) {
    return toTextToolResult(result)
  }
  return {
    content: [page.image, ...toTextToolResult({ success: true, data: page.metadata }).content],
  }
}

const toBuildPdfToolResult = (result: BridgeResult<unknown>): CallToolResult => {
  if (!result.success) {
    return toTextToolResult(result)
  }
  const job = result.data
  if (typeof job !== 'object' || job === null || !('preview' in job)) {
    return toTextToolResult(result)
  }
  const preview = job.preview
  const previewSucceeded =
    typeof preview === 'object' && preview !== null && 'success' in preview && preview.success === true
  if (!previewSucceeded || !('data' in preview)) {
    return toTextToolResult(result)
  }
  const page = splitPageImage(preview.data)
  if (page === null) {
    return toTextToolResult(result)
  }
  return {
    content: [
      page.image,
      ...toTextToolResult({ success: true, data: { ...job, preview: { success: true, data: page.metadata } } }).content,
    ],
  }
}

// One arm per operation on purpose: a new operation must decide here whether its result
// is text or a picture instead of taking the text envelope unnoticed.
const toCallToolResult = (wireType: WireType, result: BridgeResult<unknown>): CallToolResult => {
  switch (wireType) {
    case 'BUILD_PDF':
      return toBuildPdfToolResult(result)
    case 'GET_ANNOTATED_PAGE':
      return toAnnotatedPageToolResult(result)
    case 'BATCH_SET_FIELD_VALUES':
    case 'CREATE_FIELD':
    case 'DELETE_FIELDS':
    case 'DELETE_PAGES':
    case 'DETECT_FIELDS':
    case 'DOWNLOAD':
    case 'FOCUS_FIELD':
    case 'GET_DOCUMENTATION':
    case 'GET_DOCUMENT_CONTENT':
    case 'GET_FIELDS':
    case 'GO_TO':
    case 'LOAD_DOCUMENT':
    case 'MOVE_PAGE':
    case 'ROTATE_PAGE':
    case 'SELECT_TOOL':
    case 'SET_FIELD_VALUE':
    case 'SUBMIT':
      return toTextToolResult(result)
    default:
      wireType satisfies never
      return toTextToolResult(result)
  }
}

// Returns whether a usable model context was found (and the tools handed to it), so
// the bridge can keep probing on later lifecycle transitions when it was not.
export const registerWebMCPTools = ({
  dispatch,
  exclude,
  signal,
  logger,
}: {
  // Resolves with the editor's wire-shaped Result (snake_case, what the record's
  // description promises), not the SDK's camelCased one.
  dispatch: WireDispatch
  exclude: readonly MethodName[]
  signal: AbortSignal
  logger: BridgeLogger
}): boolean => {
  if (signal.aborted) {
    return false
  }
  const modelContext = findModelContext()
  if (modelContext === undefined) {
    logger.info('webmcp.unavailable', { reason: 'invalid_model_context' })
    return false
  }
  const excluded = new Set<string>(exclude)
  for (const [method, { wireType, acceptedKeys, ...record }] of Object.entries<WebMCPToolRecord>(WEBMCP_TOOLS)) {
    if (excluded.has(method)) {
      continue
    }
    const tool: WebMCPTool = {
      ...record,
      // A call the runtime aborted before it was posted (already, or while the bridge held
      // it) never reaches the editor; one aborted after it was posted still runs there
      // (the wire has no cancel frame). A nullish input becomes an empty payload (the
      // no-input operations' wire shape).
      execute: async (input, options) => {
        options?.signal.throwIfAborted()
        // A list or a text is not keys: the editor's own error for it is clearer.
        const keys = typeof input === 'string' || Array.isArray(input) ? [] : Object.keys(Object(input))
        const unknownKey = keys.find((key) => acceptedKeys?.includes(key) === false)
        if (unknownKey !== undefined) {
          return toTextToolResult({
            success: false,
            error: { code: 'bad_request:invalid_input', message: `Unrecognized key: "${unknownKey}"` },
          })
        }
        const target = findOverlayDispatch(wireType) ?? dispatch
        return toCallToolResult(wireType, await target({ wireType, data: input ?? {}, signal: options?.signal }))
      },
    }
    registerTool({ modelContext, tool, signal, logger })
  }
  return true
}

export const listOfferedWireTypes = (exclude: readonly MethodName[]): Set<WireType> => {
  const excluded = new Set<string>(exclude)
  return new Set(
    Object.entries<WebMCPToolRecord>(WEBMCP_TOOLS).flatMap(([method, { wireType }]) =>
      excluded.has(method) ? [] : [wireType],
    ),
  )
}

const TOOLS_WAIT_MS = 1_000
const TOOLS_POLL_MS = 50

// Whether this package holds every tool offered. An editor registers its own just after it answers,
// so they are waited for; an SDK that does not share the registry keeps them out of it for good.
export const waitForOfferedTools = async (exclude: readonly MethodName[]): Promise<boolean> => {
  const excluded = new Set<string>(exclude)
  const names = Object.entries<WebMCPToolRecord>(WEBMCP_TOOLS).flatMap(([method, { name }]) =>
    excluded.has(method) ? [] : [name],
  )
  const deadline = Date.now() + TOOLS_WAIT_MS
  while (!hasLiveTools(names) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, TOOLS_POLL_MS))
  }
  return hasLiveTools(names)
}
