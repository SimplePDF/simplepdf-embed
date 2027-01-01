// SDK-agnostic agentic tool surface: the generated registry (tool name ->
// { description, inputSchema }), a type guard, and a router that validates input
// against the tool schema and dispatches to the matching bridge method. No
// system prompt, no middleware (host-owned). zod is a peer dependency (used to
// validate agentic input before dispatch; the thin root bridge does not validate).

import type { z } from 'zod'
import { TOOL_DEFINITIONS, type SimplePDFToolName } from './generated/tools'
import { BuildPdfInput, GetDocumentationInput } from './generated/schemas'
import type { BridgeResult, IframeActions } from './types'

export { TOOL_DEFINITIONS as SIMPLEPDF_TOOLS } from './generated/tools'
export type { SimplePDFToolName } from './generated/tools'

const AGENTIC_TOOL_NAMES: ReadonlySet<string> = new Set(Object.keys(TOOL_DEFINITIONS))

export const isSimplePDFToolName = (value: unknown): value is SimplePDFToolName =>
  typeof value === 'string' && AGENTIC_TOOL_NAMES.has(value)

const dispatch = <TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown,
  call: (value: z.infer<TSchema>) => Promise<BridgeResult<unknown>>,
): Promise<BridgeResult<unknown>> => {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    return Promise.resolve({
      success: false,
      error: { code: 'bad_request:invalid_input', message: parsed.error.message },
    })
  }
  return call(parsed.data)
}

// Validate the agentic input against the tool schema, then call the matching
// editor action. The switch is exhaustive over SimplePDFToolName: a new agentic
// operation forces a matching arm at compile time. An arm validates with the registry's
// schema, which refuses the unknown keys that would make a call destructive. buildPdf and
// getDocumentation keep the union behind it, whose error carries the key path and the
// allowed values. Takes the actions group (not the whole Embed) so any actions-shaped
// handle works (e.g. the React flat ref).
export const routeToolCall = (
  actions: IframeActions,
  toolName: SimplePDFToolName,
  input: unknown,
): Promise<BridgeResult<unknown>> => {
  switch (toolName) {
    case 'batchSetFieldValues':
      return dispatch(TOOL_DEFINITIONS.batchSetFieldValues.inputSchema, input, (value) => actions.batchSetFieldValues(value))
    case 'buildPdf':
      return dispatch(BuildPdfInput, input, (value) => actions.buildPdf(value))
    case 'createAnnotation':
      return dispatch(TOOL_DEFINITIONS.createAnnotation.inputSchema, input, (value) => actions.createAnnotation(value))
    case 'createField':
      return dispatch(TOOL_DEFINITIONS.createField.inputSchema, input, (value) => actions.createField(value))
    case 'deleteAnnotations':
      return dispatch(TOOL_DEFINITIONS.deleteAnnotations.inputSchema, input, (value) => actions.deleteAnnotations(value))
    case 'deleteFields':
      // All-optional: coerce a missing payload to {} (delete every field) like the
      // other no-required-input tools, so the model can omit it.
      return dispatch(TOOL_DEFINITIONS.deleteFields.inputSchema, input ?? {}, (value) => actions.deleteFields(value))
    case 'deletePages':
      return dispatch(TOOL_DEFINITIONS.deletePages.inputSchema, input, (value) => actions.deletePages(value))
    // No-input + all-optional tools coerce a missing input to {} (the AI SDK
    // sends {} for them); required-input tools below keep `input` so a missing
    // payload fails validation.
    case 'detectFields':
      return dispatch(TOOL_DEFINITIONS.detectFields.inputSchema, input ?? {}, () => actions.detectFields())
    case 'download':
      return dispatch(TOOL_DEFINITIONS.download.inputSchema, input ?? {}, () => actions.download())
    case 'findText':
      return dispatch(TOOL_DEFINITIONS.findText.inputSchema, input, (value) => actions.findText(value))
    case 'focusField':
      return dispatch(TOOL_DEFINITIONS.focusField.inputSchema, input, (value) => actions.focusField(value))
    case 'getAnnotatedPage':
      return dispatch(TOOL_DEFINITIONS.getAnnotatedPage.inputSchema, input, (value) => actions.getAnnotatedPage(value))
    case 'getAnnotations':
      return dispatch(TOOL_DEFINITIONS.getAnnotations.inputSchema, input ?? {}, () => actions.getAnnotations())
    case 'getDocumentation':
      return dispatch(GetDocumentationInput, input ?? {}, (value) => actions.getDocumentation(value))
    case 'getDocumentContent':
      return dispatch(TOOL_DEFINITIONS.getDocumentContent.inputSchema, input ?? {}, (value) => actions.getDocumentContent(value))
    case 'getFields':
      return dispatch(TOOL_DEFINITIONS.getFields.inputSchema, input ?? {}, () => actions.getFields())
    case 'goTo':
      return dispatch(TOOL_DEFINITIONS.goTo.inputSchema, input, (value) => actions.goTo(value))
    case 'movePage':
      return dispatch(TOOL_DEFINITIONS.movePage.inputSchema, input, (value) => actions.movePage(value))
    case 'rotatePage':
      return dispatch(TOOL_DEFINITIONS.rotatePage.inputSchema, input, (value) => actions.rotatePage(value))
    case 'selectTool':
      return dispatch(TOOL_DEFINITIONS.selectTool.inputSchema, input, (value) => actions.selectTool(value))
    case 'setFieldValue':
      return dispatch(TOOL_DEFINITIONS.setFieldValue.inputSchema, input, (value) => actions.setFieldValue(value))
    case 'submit':
      return dispatch(TOOL_DEFINITIONS.submit.inputSchema, input, (value) => actions.submit(value))
    default:
      toolName satisfies never
      return Promise.resolve({
        success: false,
        error: { code: 'bad_request:invalid_input', message: `Unknown tool: ${String(toolName)}` },
      })
  }
}
