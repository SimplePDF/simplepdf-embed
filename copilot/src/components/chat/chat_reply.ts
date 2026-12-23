import { BatchSetFieldValuesInput, BuildPdfInput, SetFieldValueInput } from '@simplepdf/embed/schemas'
import {
  type DynamicToolUIPart,
  getToolName,
  isTextUIPart,
  isToolUIPart,
  type ToolUIPart,
  type UIMessage,
} from 'ai'
import { REPLY_CUT_OFF, REPLY_INTERRUPTED, REPLY_STREAM_FAILED, REPLY_TIMEOUT } from '../../lib/chat_turn'
import { ABANDONED_REPLY, hasOutstandingToolCalls } from '../../lib/tools/tool_call_state'
import { BUILD_PDF_TOOL_NAME, isRefusedBuildError, readBuildStatus } from '../../lib/tools/tool_output'
import type { ToolInvocationPart } from './tool_invocation_card'

// The AI SDK's tool-part state union is wider than what
// ToolInvocationGroup renders today: the SDK adds approval-requested /
// approval-responded / output-denied for tools that go through the
// approval flow. SimplePDF Copilot doesn't use approvals, so those states
// never arrive at runtime, but the type system needs us to handle them
// to compile. Mapping: in-flight approvals fold into "input-available"
// (still running, waiting for human input), denials fold into
// "output-error" (the tool didn't produce output for the LLM to consume).
const toRenderableState = (
  state: ToolUIPart['state'] | DynamicToolUIPart['state'],
): ToolInvocationPart['state'] => {
  switch (state) {
    case 'input-streaming':
    case 'input-available':
    case 'output-available':
    case 'output-error':
      return state
    case 'approval-requested':
    case 'approval-responded':
      return 'input-available'
    case 'output-denied':
      return 'output-error'
    default:
      state satisfies never
      return 'input-streaming'
  }
}

const buildStatus = (part: ToolUIPart | DynamicToolUIPart) => {
  switch (part.state) {
    case 'output-available':
      return readBuildStatus(part.output)
    case 'output-error':
      if (part.errorText.startsWith('Cancelled:')) return 'stopped'
      if (part.errorText.startsWith('conflict:')) return 'conflict'
      if (part.errorText.startsWith('unexpected:timeout:')) return 'timeout'
      return 'failed'
    case 'output-denied':
      return 'stopped'
    case 'input-streaming':
    case 'input-available':
    case 'approval-requested':
    case 'approval-responded':
      return 'running'
    default:
      part satisfies never
      return 'unknown'
  }
}

export type BuildStatus =
  | ReturnType<typeof buildStatus>
  | 'limit'
  | 'replyTimeout'
  | 'interrupted'
  | 'reviewing'
  | 'draft'

export const isBuildFailure = (status: BuildStatus): boolean => {
  switch (status) {
    case 'layout':
    case 'timeout':
    case 'load':
    case 'conflict':
    case 'failed':
    case 'limit':
    case 'replyTimeout':
    case 'interrupted':
      return true
    case 'succeeded':
    case 'running':
    case 'unknown':
    case 'draft':
    case 'reviewing':
    case 'stopped':
      return false
    default:
      return status satisfies never
  }
}

// A build that returned a running job never gets its status poll: a cut-off
// notice takes its card.
const awaitsStatusPoll = (status: BuildStatus): boolean => {
  switch (status) {
    case 'running':
      return true
    case 'succeeded':
    case 'unknown':
    case 'draft':
    case 'reviewing':
    case 'stopped':
    case 'layout':
    case 'timeout':
    case 'load':
    case 'conflict':
    case 'failed':
    case 'limit':
    case 'replyTimeout':
    case 'interrupted':
      return false
    default:
      return status satisfies never
  }
}

// The notice of a reply that ended before its calls were complete.
export const cutOffStatus = (metadata: unknown): BuildStatus | null => {
  switch (metadata) {
    case REPLY_CUT_OFF:
      return 'limit'
    case REPLY_TIMEOUT:
      return 'replyTimeout'
    case REPLY_INTERRUPTED:
    case REPLY_STREAM_FAILED:
      return 'interrupted'
    default:
      return null
  }
}

// Keep text in order. Build attempts share one outcome and adjacent
// non-build tools share a collapsible action card.
type RenderBlock =
  | { kind: 'build'; key: string; status: BuildStatus }
  | { kind: 'text'; key: string; text: string }
  | { kind: 'tool-group'; key: string; parts: (ToolInvocationPart & { input: unknown })[] }

export const toBlocks = (message: UIMessage): RenderBlock[] => {
  const blocks: RenderBlock[] = []
  let buildIndex = -1
  message.parts.forEach((part, index) => {
    const key = `${message.id}_${index}`
    if (isTextUIPart(part)) {
      if (part.text.trim()) blocks.push({ kind: 'text', key, text: part.text })
      return
    }
    if (isToolUIPart(part)) {
      const toolName = getToolName(part)
      const last = blocks.at(-1)
      // A build, its status polls and retries are one operation to the reader.
      if (toolName === BUILD_PDF_TOOL_NAME) {
        // A truncated or rejected retry never ran. Preserve the last real editor
        // outcome and show the reply interruption once below.
        if (
          part.state === 'output-error' &&
          (part.errorText === message.metadata ||
            isRefusedBuildError(part.errorText) ||
            (cutOffStatus(message.metadata) !== null && !BuildPdfInput.safeParse(part.input).success))
        )
          return
        // A retry can follow a documentation lookup or explanatory text.
        if (buildIndex !== -1) blocks.splice(buildIndex, 1)
        buildIndex = blocks.length
        blocks.push({ kind: 'build', key, status: buildStatus(part) })
        return
      }
      const entry = { key, toolName, input: part.input, state: toRenderableState(part.state) }
      if (last !== undefined && last.kind === 'tool-group') {
        last.parts.push(entry)
        return
      }
      blocks.push({ kind: 'tool-group', key, parts: [entry] })
    }
  })
  // The notice waits until every complete call has reported, then takes the card
  // of a build still running, wherever it sits.
  const status = cutOffStatus(message.metadata)
  if (status !== null && !hasOutstandingToolCalls([message])) {
    const build = blocks[buildIndex]
    if (build?.kind === 'build' && awaitsStatusPoll(build.status)) {
      build.status = status
    } else {
      blocks.push({ kind: 'build', key: message.id, status })
    }
  }
  return blocks
}

// A failed batch writes nothing. A correction can fix one or many of
// those fields, with different values or in a different order.
const operationTargets = (toolName: string, input: unknown) => {
  if (toolName === 'setFieldValue') {
    const field = SetFieldValueInput.safeParse(input)
    if (field.success) return [`field:${field.data.fieldId}`]
  }
  if (toolName === 'batchSetFieldValues') {
    const batch = BatchSetFieldValuesInput.safeParse(input)
    if (batch.success && batch.data.updates.length)
      return batch.data.updates.map(({ fieldId }) => `field:${fieldId}`)
  }
  return [JSON.stringify([toolName, input])]
}

// A successful retry clears its own error. Updating another field cannot clear it.
export const replyNotice = (message: UIMessage) => {
  if (message.metadata === ABANDONED_REPLY) return null
  const blocks = toBlocks(message)
  const failures = new Set<string>()
  for (const block of blocks) {
    switch (block.kind) {
      case 'build':
        if (block.status === 'stopped') return null
        if (isBuildFailure(block.status)) return 'error'
        break
      case 'tool-group':
        for (const part of block.parts) {
          if (part.state !== 'output-error' && !failures.size) continue
          for (const target of operationTargets(part.toolName, part.input)) {
            if (part.state === 'output-error') failures.add(target)
            else if (part.state === 'output-available') failures.delete(target)
          }
        }
        break
      case 'text':
        break
      default:
        block satisfies never
    }
  }
  if (failures.size) return 'error'
  return blocks.some((block) => block.kind === 'text' || block.kind === 'build') ? 'info' : null
}
