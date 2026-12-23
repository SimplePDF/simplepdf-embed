// Registers the editor operations as WebMCP tools on the HOST page's model context
// and executes each call over the bridge's wire dispatch, so the
// editor validates the agent's input exactly as it validates every other request.
// The host page is where an in-browser agent looks: tools registered inside the
// editor iframe are not discovered, which is why the SDK lifts them here. Each tool
// is the manifest's record, the one the editor registers on its own page: same name,
// description, snake_case input schema and hints, and the same wire-shaped Result.
//
// Loaded lazily by the bridge, once the editor answers (or at the end of its
// readiness-probe window) and only when `webMCP` is enabled and the page exposes a model
// context, so nothing here (nor the record table it reads) is downloaded otherwise.
// CF: https://webmachinelearning.github.io/webmcp/

import type { MethodName, WireType } from './generated/contract'
import { WEBMCP_TOOLS, type WebMCPToolRecord } from './generated/webmcp-tools'
import type { BridgeLogger } from './logger'
import type { BridgeResult } from './types'
import { modelContextCandidates } from './webmcp-shared'

// The MCP tool-result envelope. The specification serializes whatever `execute`
// resolves with as JSON text; this shape is what runtimes that map results onto MCP's
// CallToolResult read (and what the editor's own in-page tools return): a failed
// Result additionally flagged `isError`, a page render carried as an `image` block.
type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' }
type CallToolResult = { content: ToolContent[]; isError?: boolean }
type WebMCPTool = Omit<WebMCPToolRecord, 'wireType'> & {
  execute: (input: unknown, options?: { signal: AbortSignal }) => Promise<CallToolResult>
}
type ModelContext = {
  registerTool: (tool: WebMCPTool, options: { signal: AbortSignal }) => unknown
}

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'

const isModelContext = (value: unknown): value is ModelContext =>
  typeof value === 'object' && value !== null && 'registerTool' in value && typeof value.registerTool === 'function'

const toTextToolResult = (result: BridgeResult<unknown>): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(result) }],
  ...(result.success ? {} : { isError: true }),
})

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

// The editor ignores a key it does not know, so a closed tool's payload is checked here.
const findUnknownKey = ({
  inputSchema: { properties, additionalProperties },
  wireData,
}: {
  inputSchema: WebMCPToolRecord['inputSchema']
  wireData: unknown
}): string | null => {
  if (additionalProperties !== false || properties === undefined) {
    return null
  }
  return Object.keys(Object(wireData)).find((key) => !Object.hasOwn(properties, key)) ?? null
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

// A model context is a page-level singleton keyed by tool name, so two embeds on one
// page would collide; the first registration of a name wins and the rest are reported.
// Each name records the signal that owns it, so only its owner ever frees it.
const liveTools = new Map<string, AbortSignal>()

const freeTool = (name: string, owner: AbortSignal): void => {
  if (liveTools.get(name) === owner) {
    liveTools.delete(name)
  }
}

// Returns whether a usable model context was found (and the tools handed to it), so
// the bridge can keep probing on later lifecycle transitions when it was not.
export const registerWebMCPTools = ({
  dispatch,
  toWireData,
  exclude,
  signal,
  logger,
}: {
  // Resolves with the editor's wire-shaped Result (snake_case, what the record's
  // description promises), not the SDK's camelCased one.
  dispatch: (params: { wireType: WireType; data: unknown; signal: AbortSignal | undefined }) => Promise<BridgeResult<unknown>>
  // The bridge's own key conversion, passed in: importing it would copy it into this lazy chunk.
  toWireData: (input: unknown) => unknown
  exclude: readonly MethodName[]
  signal: AbortSignal
  logger: BridgeLogger
}): boolean => {
  if (signal.aborted) {
    return false
  }
  const modelContext = modelContextCandidates().find(isModelContext)
  if (modelContext === undefined) {
    logger.info('webmcp.unavailable', { reason: 'invalid_model_context' })
    return false
  }
  const excluded = new Set<string>(exclude)
  for (const [method, { wireType, ...record }] of Object.entries(WEBMCP_TOOLS)) {
    if (excluded.has(method)) {
      continue
    }
    if (liveTools.has(record.name)) {
      logger.warn('webmcp.tool_already_registered', { tool: record.name })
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
        const unknownKey = findUnknownKey({ inputSchema: record.inputSchema, wireData: toWireData(input) })
        if (unknownKey !== null) {
          return toTextToolResult({
            success: false,
            error: { code: 'bad_request:invalid_input', message: `Unrecognized key: "${unknownKey}"` },
          })
        }
        return toCallToolResult(wireType, await dispatch({ wireType, data: input ?? {}, signal: options?.signal }))
      },
    }
    liveTools.set(tool.name, signal)
    signal.addEventListener('abort', () => freeTool(tool.name, signal), { once: true })
    // Registration is best-effort: a runtime that rejects one tool must not take the
    // others down or escape as an unhandled rejection.
    void (async (): Promise<void> => {
      try {
        await modelContext.registerTool(tool, { signal })
      } catch (error) {
        freeTool(tool.name, signal)
        logger.error('webmcp.register_tool_failed', {
          tool: tool.name,
          message: error instanceof Error ? error.message : String(error),
        })
      }
    })()
  }
  return true
}
