// Registers tools on the host page's model context: the editor operations (webmcp.ts) and the
// tools that run in the page itself (page-documents.ts) share one registry, so a name is taken once.

import type { WebMCPToolRecord } from './generated/webmcp-tools'
import type { BridgeLogger } from './logger'
import { modelContextCandidates } from './webmcp-shared'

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

// A model context is a page-level singleton keyed by tool name, so two embeds on one
// page would collide; the first registration of a name wins and the rest are reported.
// Each name records the signal that owns it, so only its owner ever frees it.
const liveTools = new Map<string, AbortSignal>()

const freeTool = (name: string, owner: AbortSignal): void => {
  if (liveTools.get(name) === owner) {
    liveTools.delete(name)
  }
}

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
  if (liveTools.has(tool.name)) {
    logger.warn('webmcp.tool_already_registered', { tool: tool.name })
    return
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
