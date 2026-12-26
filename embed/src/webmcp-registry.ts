// Registers tools on the host page's model context: the editor operations (webmcp.ts) and the
// tools that run in the page itself (page-documents.ts) share one registry, so a name is taken once.

import type { WireType } from './generated/contract'
import type { WebMCPToolRecord } from './generated/webmcp-tools'
import type { BridgeLogger } from './logger'
import { modelContextCandidates } from './webmcp-shared'
import type { WireDispatch } from './wire-dispatch'

// The MCP tool-result envelope. The specification serializes whatever `execute`
// resolves with as JSON text; this shape is what runtimes that map results onto MCP's
// CallToolResult read (and what the editor's own in-page tools return): a failed
// Result additionally flagged `isError`, a page render carried as an `image` block.
export type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' }
export type CallToolResult = { content: ToolContent[]; isError?: boolean }
export type WebMCPTool = Omit<WebMCPToolRecord, 'wireType' | 'acceptedKeys'> & {
  execute: (input: unknown, options?: { signal: AbortSignal }) => Promise<CallToolResult>
}
type ModelContext = {
  registerTool: (tool: WebMCPTool, options: { signal: AbortSignal }) => unknown
}

const isModelContext = (value: unknown): value is ModelContext =>
  typeof value === 'object' && value !== null && 'registerTool' in value && typeof value.registerTool === 'function'

export const findModelContext = (): ModelContext | undefined => modelContextCandidates().find(isModelContext)

export const toTextToolResult = (
  result: { success: true; data: unknown } | { success: false; error: { code: string; message: string } },
): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(result) }],
  ...(result.success ? {} : { isError: true }),
})

// An editor that offers its tools on this page, and the operations it does not withhold.
export type PageEditor = { dispatch: WireDispatch; wireTypes: ReadonlySet<WireType> }

// The model context is one per page and keyed by tool name, while a page can hold several copies
// of this package (the script tag beside the SDK in the site's own bundle): what they must agree
// on lives on the document. Plain data only, since the copies can be of different versions.
type PageRegistry = {
  // Each name records the signal that owns it, so only its owner ever frees it.
  liveTools: Map<string, AbortSignal>
  editors: Set<PageEditor>
}

const PAGE_REGISTRY_KEY = Symbol.for('@simplepdf/embed/webmcp')

const isPageRegistry = (value: unknown): value is PageRegistry =>
  typeof value === 'object' &&
  value !== null &&
  'liveTools' in value &&
  value.liveTools instanceof Map &&
  'editors' in value &&
  value.editors instanceof Set

const getPageRegistry = (): PageRegistry => {
  const existing: unknown = Reflect.get(document, PAGE_REGISTRY_KEY)
  if (isPageRegistry(existing)) {
    return existing
  }
  const registry: PageRegistry = { liveTools: new Map(), editors: new Set() }
  Reflect.set(document, PAGE_REGISTRY_KEY, registry)
  return registry
}

export const addPageEditor = (editor: PageEditor, signal: AbortSignal): void => {
  const { editors } = getPageRegistry()
  editors.add(editor)
  signal.addEventListener('abort', () => editors.delete(editor), { once: true })
}

export const listPageEditors = (): PageEditor[] => [...getPageRegistry().editors]

// The first registration of a name wins; a later one is reported, and takes the name once it is free.
export const registerTool = ({
  modelContext,
  tool,
  signal,
  logger,
}: {
  modelContext: ModelContext
  tool: WebMCPTool
  signal: AbortSignal
  logger: BridgeLogger
}): void => {
  if (signal.aborted) {
    return
  }
  const { liveTools } = getPageRegistry()
  const owner = liveTools.get(tool.name)
  if (owner !== undefined && !owner.aborted) {
    logger.warn('webmcp.tool_already_registered', { tool: tool.name })
    owner.addEventListener('abort', () => registerTool({ modelContext, tool, signal, logger }), { once: true, signal })
    return
  }
  const freeTool = (): void => {
    if (liveTools.get(tool.name) === signal) {
      liveTools.delete(tool.name)
    }
  }
  liveTools.set(tool.name, signal)
  signal.addEventListener('abort', freeTool, { once: true })
  // Registration is best-effort: a runtime that rejects one tool must not take the
  // others down or escape as an unhandled rejection.
  void (async (): Promise<void> => {
    try {
      await modelContext.registerTool(tool, { signal })
    } catch (error) {
      freeTool()
      logger.error('webmcp.register_tool_failed', {
        tool: tool.name,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  })()
}
