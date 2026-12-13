import {
  type DynamicToolUIPart,
  getToolName,
  isTextUIPart,
  isToolUIPart,
  type ToolUIPart,
  type UIMessage,
} from 'ai'
import { CircleAlert, CircleCheck, CircleStop, FilePenLine } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import { REPLY_CUT_OFF, REPLY_TIMEOUT } from '../../lib/chat_turn'
import { ABANDONED_REPLY } from '../../lib/tools/tool_call_state'
import { BUILD_PDF_TOOL_NAME, readBuildStatus } from '../../lib/tools/tool_output'
import { TraceLine } from '../ui/trace'
import type { ToolInvocationPart } from './tool_invocation_card'
import { ToolInvocationGroup } from './tool_invocation_group'

type ChatLLMMessageProps = {
  message: UIMessage
  active: boolean
}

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

type BuildStatus =
  | ReturnType<typeof buildStatus>
  | 'limit'
  | 'replyTimeout'
  | 'reviewing'
  | 'progress'
  | 'draft'

const BuildNotice = ({ status }: { status: BuildStatus }) => {
  const { t } = useTranslation()
  const stopped = status === 'stopped'
  const ready = status === 'succeeded'
  const running = status === 'running' || status === 'reviewing' || status === 'progress'
  const draft = status === 'draft'
  const warning = !running && !draft && !ready && !stopped
  const Icon = warning ? CircleAlert : ready ? CircleCheck : stopped ? CircleStop : FilePenLine
  return (
    <div role="status">
      <TraceLine
        icon={<Icon size={16} className={ready ? 'text-emerald-700' : undefined} />}
        status={running ? 'running' : warning ? 'error' : undefined}
      >
        {status === 'running' ? t('toolInvocation.names.buildPdf') : t(`toolInvocation.build.${status}`)}
      </TraceLine>
    </div>
  )
}

// Keep text in order. Build attempts share one outcome and adjacent
// non-build tools share a collapsible action card.
type RenderBlock =
  | { kind: 'build'; key: string; status: BuildStatus }
  | { kind: 'text'; key: string; text: string }
  | { kind: 'tool-group'; key: string; parts: ToolInvocationPart[] }

const toBlocks = (message: UIMessage): RenderBlock[] => {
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
        // A truncated retry never ran. Preserve the last real editor outcome
        // and show the reply interruption once below.
        if (
          part.state === 'output-error' &&
          (part.errorText === message.metadata ||
            (message.metadata === REPLY_CUT_OFF && part.input === undefined))
        )
          return
        // A retry can follow a documentation lookup or explanatory text.
        if (buildIndex !== -1) blocks.splice(buildIndex, 1)
        buildIndex = blocks.length
        blocks.push({ kind: 'build', key, status: buildStatus(part) })
        return
      }
      const entry: ToolInvocationPart = { key, toolName, state: toRenderableState(part.state) }
      if (last !== undefined && last.kind === 'tool-group') {
        last.parts.push(entry)
        return
      }
      blocks.push({ kind: 'tool-group', key, parts: [entry] })
    }
  })
  if (message.metadata === REPLY_CUT_OFF || message.metadata === REPLY_TIMEOUT) {
    const status = message.metadata === REPLY_TIMEOUT ? 'replyTimeout' : 'limit'
    const last = blocks.at(-1)
    if (last?.kind === 'build' && last.status === 'running') {
      last.status = status
    } else {
      blocks.push({ kind: 'build', key: message.id, status })
    }
  }
  return blocks
}

export const replyNotice = (message: UIMessage) => {
  if (message.metadata === ABANDONED_REPLY) return null
  const blocks = toBlocks(message)
  const last = blocks.at(-1)
  if (
    blocks.some(
      (block) => block.kind === 'build' && !['succeeded', 'running', 'stopped'].includes(block.status),
    )
  )
    return 'error'
  if (last?.kind === 'tool-group' && last.parts.some((part) => part.state === 'output-error')) return 'error'
  return last?.kind === 'text' || (last?.kind === 'build' && last.status === 'succeeded') ? 'info' : null
}

export const ChatLLMMessage = ({ message, active }: ChatLLMMessageProps): ReactElement | null => {
  const blocks = toBlocks(message)
  if (blocks.length === 0) return null
  return (
    <div data-slot="trace" className="flex w-full min-w-0 flex-col items-start gap-2 wrap-anywhere">
      {blocks.map((block) => {
        if (block.kind === 'build') {
          // A published page can be an intermediate result. A stopped turn
          // may leave it visible without the closing reply.
          if (block.status === 'succeeded') {
            if (active) return <BuildNotice key={block.key} status="progress" />
            const closing = message.parts.at(-1)
            if (
              message.metadata === ABANDONED_REPLY ||
              message.metadata === REPLY_TIMEOUT ||
              message.metadata === REPLY_CUT_OFF ||
              closing?.type !== 'text' ||
              !closing.text.trim() ||
              closing.state === 'streaming'
            ) {
              return <BuildNotice key={block.key} status="draft" />
            }
          }
          if (active && block.status === 'layout') {
            return <BuildNotice key={block.key} status="reviewing" />
          }
          const status =
            block.status === 'running' && (!active || block !== blocks.at(-1)) ? 'unknown' : block.status
          return <BuildNotice key={block.key} status={status} />
        }
        if (block.kind === 'text') {
          return (
            <div
              key={block.key}
              className="prose prose-sm max-w-full rounded-xl bg-slate-100 py-2 pl-3 pr-5 text-sm leading-relaxed text-slate-900 lg:min-w-[296px] prose-p:my-1 prose-ul:my-1 prose-li:my-0"
            >
              <ReactMarkdown
                components={{
                  strong: ({ children }) => (
                    <strong className="font-semibold text-sky-700">{children}</strong>
                  ),
                }}
              >
                {block.text}
              </ReactMarkdown>
            </div>
          )
        }
        return <ToolInvocationGroup key={block.key} parts={block.parts} />
      })}
    </div>
  )
}
