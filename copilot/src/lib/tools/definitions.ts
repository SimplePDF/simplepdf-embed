import { type SimplePDFToolName, simplePDFToolDefinitions } from '@simplepdf/embed/ai-sdk'
import { getToolName, isToolUIPart, type Tool, type UIMessage } from 'ai'
import type { ChatMode, FinalisationAction } from '../../server/tools'
import { DEEPSEEK_FLASH, type ModelTarget, resolveDeepSeekModelId } from '../byok/providers'
import { IS_DEMO_MODE } from '../mode'
import type { ToolInput } from './middleware'
import { readToolOutput } from './tool_call_state'
import { BUILD_PDF_TOOL_NAME, toBuildPdfModelOutput } from './tool_output'

// The finalisation tool name + verb depend on deployment mode. The demo
// (companyIdentifier === 'spdf-copilot') exposes only `download`; a SimplePDF
// customer fork exposes only `submit` and routes through the SUBMIT iframe
// event. The system prompt is parameterised so the LLM gets the exact tool name
// in scope.
export const FINALISATION_ACTION: FinalisationAction = IS_DEMO_MODE
  ? { toolName: 'download', verb: 'download' }
  : { toolName: 'submit', verb: 'submit' }

type SimplePDFToolDefinitions = ReturnType<typeof simplePDFToolDefinitions>
type ToolDefinition = SimplePDFToolDefinitions[keyof SimplePDFToolDefinitions] & {
  toModelOutput?: Tool<unknown, unknown>['toModelOutput']
}

// Copilot's LLM tool sets, opted into one by one so an SDK bump never hands the
// model a tool copilot has not reviewed. Each chat mode gets only what its prompt
// drives: filling never sees the builder, creating never sees the field tools.
// Left out of both: createField (copilot never asks the model to create fields)
// and getAnnotatedPage (copilot maps only the build preview to an image). The
// finalisation tool follows the deployment (submit XOR download). Returned as the
// plain { name: { description, inputSchema } } record streamText consumes,
// buildPdf adding the toModelOutput that turns its preview into an image.
const FILL_TOOL_NAMES = [
  'batchSetFieldValues',
  'deleteFields',
  'deletePages',
  'detectFields',
  'focusField',
  'getDocumentContent',
  'getFields',
  'goTo',
  'movePage',
  'rotatePage',
  'selectTool',
  'setFieldValue',
] satisfies readonly SimplePDFToolName[]

const CREATE_TOOL_NAMES = [
  BUILD_PDF_TOOL_NAME,
  'getDocumentation',
  'goTo',
] satisfies readonly SimplePDFToolName[]

const TOOL_NAMES_BY_MODE: Record<ChatMode, readonly SimplePDFToolName[]> = {
  create: [...CREATE_TOOL_NAMES, FINALISATION_ACTION.toolName],
  fill: [...FILL_TOOL_NAMES, FINALISATION_ACTION.toolName],
}

const toolNamesFor = (mode: ChatMode): readonly SimplePDFToolName[] => TOOL_NAMES_BY_MODE[mode]

const otherMode = (mode: ChatMode): ChatMode => {
  switch (mode) {
    case 'create':
      return 'fill'
    case 'fill':
      return 'create'
    default:
      mode satisfies never
      return mode
  }
}

// A tool only the other mode exposes, e.g. buildPdf under a fill form: such a
// result never belongs in this mode's history, and without this mode's model
// output conversion it would reach the model as raw JSON (a preview included).
export const belongsToOtherMode = (toolName: string, { mode }: { mode: ChatMode }): boolean =>
  !toolNamesFor(mode).some((name) => name === toolName) &&
  toolNamesFor(otherMode(mode)).some((name) => name === toolName)

// A call of the other mode's tools never ran (the SDK or the executor rejected
// it), so it carries no editor result. Dropping it before a request keeps one
// model mistake from making every later request fail the boundary check that
// refuses another mode's results.
export const withoutRejectedCallsOfOtherMode = (
  messages: UIMessage[],
  { mode }: { mode: ChatMode },
): UIMessage[] => {
  const isRejectedCallOfOtherMode = (part: UIMessage['parts'][number]): boolean =>
    isToolUIPart(part) && belongsToOtherMode(getToolName(part), { mode }) && readToolOutput(part) === null
  if (!messages.some((message) => message.parts.some(isRejectedCallOfOtherMode))) {
    return messages
  }
  return messages.map((message) => ({
    ...message,
    parts: message.parts.filter((part) => !isRejectedCallOfOtherMode(part)),
  }))
}

export type ToolResultCapabilities = {
  withPreviewImage: boolean
  replayReasoning: 'all' | 'latest' | 'none'
  replaySources: 'all' | 'fromVisiblePdf'
}

export const toolResultCapabilities = (target: ModelTarget | null): ToolResultCapabilities => {
  if (target === null) {
    return { withPreviewImage: false, replayReasoning: 'all', replaySources: 'all' }
  }
  switch (target.provider) {
    case 'anthropic':
      // Claude signs reasoning against the exact history, which each request rewrites (previews and reports).
      return { withPreviewImage: true, replayReasoning: 'none', replaySources: 'all' }
    case 'google':
    case 'openai':
      // TODO: send only the visible PDF's source once a live multi-build Create run shows
      // signed or referenced reasoning survives the rewritten earlier build inputs.
      return { withPreviewImage: true, replayReasoning: 'all', replaySources: 'all' }
    case 'deepseek':
      // Flash reads images; Pro has no vision. Both answer without earlier steps' reasoning
      // and earlier builds' source, which otherwise fill most of a long Create request.
      // CF: https://api-docs.deepseek.com/quick_start/pricing
      return {
        withPreviewImage: resolveDeepSeekModelId(target.model) === DEEPSEEK_FLASH.id,
        replayReasoning: 'latest',
        replaySources: 'fromVisiblePdf',
      }
    case 'custom':
      // The `.chat()` adapter sends a tool-result image as text, and an arbitrary endpoint may read none.
      return { withPreviewImage: false, replayReasoning: 'all', replaySources: 'all' }
    case 'mistral':
      // TODO: send the preview once a live run shows Mistral 5 reads a tool-result image.
      return { withPreviewImage: false, replayReasoning: 'all', replaySources: 'all' }
    default:
      return target.provider satisfies never
  }
}

const withModelOutput = (
  name: SimplePDFToolName,
  definition: ToolDefinition,
  { withPreviewImage }: { withPreviewImage: boolean },
): ToolDefinition => {
  switch (name) {
    case BUILD_PDF_TOOL_NAME:
      return {
        ...definition,
        toModelOutput: ({ output }) => toBuildPdfModelOutput({ output, withPreviewImage }),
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
    case 'getDocumentContent':
    case 'getFields':
    case 'goTo':
    case 'movePage':
    case 'rotatePage':
    case 'selectTool':
    case 'setFieldValue':
    case 'submit':
      return definition
    default:
      name satisfies never
      return definition
  }
}

export const buildCopilotToolDefinitions = ({
  target,
  mode,
}: {
  target: ModelTarget
  mode: ChatMode
}): Record<string, ToolDefinition> => {
  const all = simplePDFToolDefinitions()
  const { withPreviewImage } = toolResultCapabilities(target)
  return Object.fromEntries(
    toolNamesFor(mode).map((name): [string, ToolDefinition] => [
      name,
      withModelOutput(name, all[name], { withPreviewImage }),
    ]),
  )
}

// The exact set of tool names copilot exposes to the model in a mode: the
// executable allowlist. The browser-side executor is gated on it (defense in
// depth: the model only ever sees this set in its tool definitions, but the
// executor must not run anything outside it either, e.g. createField, the
// inactive finalisation tool, or a tool of the other mode).
export const isCopilotToolName = (value: unknown, { mode }: { mode: ChatMode }): value is SimplePDFToolName =>
  typeof value === 'string' && toolNamesFor(mode).some((name) => name === value)

// Copilot pins the flags its UX depends on, whatever the model sends: the agent
// never also downloads a copy on submit, and a single setFieldValue always types
// its text out so the person watching follows the field being filled. A batch
// (bulk mode) has no such flag: the editor sets its values at once.
export const pinCopilotFlags = (toolName: SimplePDFToolName, input: ToolInput): ToolInput => {
  switch (toolName) {
    case 'submit':
      return { ...input, downloadCopy: false }
    case 'setFieldValue':
      return { ...input, animate: true }
    case 'batchSetFieldValues':
    case BUILD_PDF_TOOL_NAME:
    case 'createField':
    case 'deleteFields':
    case 'deletePages':
    case 'detectFields':
    case 'download':
    case 'focusField':
    case 'getAnnotatedPage':
    case 'getDocumentation':
    case 'getDocumentContent':
    case 'getFields':
    case 'goTo':
    case 'movePage':
    case 'rotatePage':
    case 'selectTool':
      return input
    default:
      toolName satisfies never
      return input
  }
}
