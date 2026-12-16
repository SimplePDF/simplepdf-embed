import type { UIMessage } from 'ai'
import { CircleAlert, CircleCheck, CircleStop, FilePenLine, LoaderCircle } from 'lucide-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import { REPLY_CUT_OFF, REPLY_INTERRUPTED, REPLY_TIMEOUT } from '../../lib/chat_turn'
import { ABANDONED_REPLY } from '../../lib/tools/tool_call_state'
import { TraceLine } from '../ui/trace'
import { type BuildStatus, isBuildFailure, toBlocks } from './chat_reply'
import { ToolInvocationGroup } from './tool_invocation_group'

type ChatLLMMessageProps = {
  message: UIMessage
  active: boolean
}

const BuildNotice = ({ status }: { status: BuildStatus }) => {
  const { t } = useTranslation()
  const stopped = status === 'stopped'
  const ready = status === 'succeeded'
  const running = status === 'running' || status === 'reviewing'
  const warning = isBuildFailure(status)
  const Icon = warning ? CircleAlert : ready ? CircleCheck : stopped ? CircleStop : FilePenLine
  return (
    <div role="status">
      <TraceLine
        icon={
          running ? (
            <LoaderCircle size={16} className="motion-safe:animate-spin" />
          ) : (
            <Icon size={16} className={ready ? 'text-emerald-700' : undefined} />
          )
        }
        status={running ? 'running' : warning ? 'error' : undefined}
      >
        {status === 'running' ? t('toolInvocation.names.buildPdf') : t(`toolInvocation.build.${status}`)}
      </TraceLine>
    </div>
  )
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
            if (active) return <BuildNotice key={block.key} status="running" />
            const closing = message.parts.at(-1)
            if (
              message.metadata === ABANDONED_REPLY ||
              message.metadata === REPLY_TIMEOUT ||
              message.metadata === REPLY_CUT_OFF ||
              message.metadata === REPLY_INTERRUPTED ||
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
          // A guide lookup can overlap a build before its next status poll.
          if (block.status === 'running' || block.status === 'unknown') {
            return <BuildNotice key={block.key} status={active ? 'running' : 'unknown'} />
          }
          return <BuildNotice key={block.key} status={block.status} />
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
