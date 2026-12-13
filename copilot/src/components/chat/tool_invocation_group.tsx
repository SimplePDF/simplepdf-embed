import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TraceLine } from '../ui/trace'
import { getToolKind, HourglassIcon, ToolIcon } from './tool_icons'
import { ToolInvocationCard, type ToolInvocationPart } from './tool_invocation_card'

type ToolInvocationGroupProps = {
  parts: ToolInvocationPart[]
}

export const ToolInvocationGroup = ({ parts }: ToolInvocationGroupProps) => {
  const { t } = useTranslation()
  // null = no user interaction yet → auto-expand on error. Once the user
  // clicks the disclosure, their choice (true/false) wins, even if another
  // error arrives later. Trades "force the user to see new errors" for
  // "respect the explicit collapse" — losing the auto-expand on subsequent
  // errors is recoverable (one click), being unable to collapse is not.
  const [userOverride, setUserOverride] = useState<boolean | null>(null)
  const hasError = parts.some((part) => part.state === 'output-error')
  const isAnyRunning = parts.some(
    (part) => part.state === 'input-streaming' || part.state === 'input-available',
  )
  const isExpanded = userOverride ?? hasError

  if (parts.length === 1) {
    const part = parts[0]
    return <ToolInvocationCard toolName={part.toolName} state={part.state} />
  }

  return (
    <div data-slot="trace-collapsible" className="flex w-full min-w-0 flex-col">
      <button
        type="button"
        onClick={() => setUserOverride(!isExpanded)}
        aria-expanded={isExpanded}
        className="flex w-fit max-w-full items-center gap-1 rounded-md py-1 text-start text-slate-500 hover:text-sky-700 focus-visible:ring-2 focus-visible:ring-sky-600 max-lg:min-h-11"
      >
        <TraceLine
          status={hasError ? 'error' : isAnyRunning ? 'running' : undefined}
          icon={
            isAnyRunning ? <HourglassIcon size={16} /> : <ToolIcon kind={dominantKind(parts)} size={16} />
          }
        >
          {t('toolInvocation.groupSummary', { count: parts.length })}
        </TraceLine>
        <Caret isOpen={isExpanded} />
      </button>
      {isExpanded ? (
        <div className="mt-1 mb-1 ms-[7px] flex min-w-0 flex-col gap-2 border-s border-slate-200 ps-4">
          {parts.map((part) => (
            <ToolInvocationCard key={part.key} toolName={part.toolName} state={part.state} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

const dominantKind = (parts: ToolInvocationPart[]): 'read' | 'write' => {
  return parts.some((part) => getToolKind(part.toolName) === 'write') ? 'write' : 'read'
}

const Caret = ({ isOpen }: { isOpen: boolean }) => (
  <svg
    width="12"
    height="12"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`transition-transform ${isOpen ? '' : '-rotate-90'}`}
    aria-hidden="true"
  >
    <path
      d="M6 9l6 6 6-6"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
)
