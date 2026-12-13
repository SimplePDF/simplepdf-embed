import type { ReactNode } from 'react'

// shadcn/ui Trace line, adapted to Copilot's icons, palette and existing shimmer.
// https://ui.shadcn.com/docs/components/base/trace
export const TraceLine = ({
  icon,
  status,
  children,
}: {
  icon: ReactNode
  status?: 'running' | 'error'
  children: ReactNode
}) => (
  <span
    data-slot="trace-line"
    data-status={status}
    className="flex w-fit min-w-0 max-w-full items-center gap-2 text-sm text-slate-600 in-[button:hover]:text-sky-700 data-[status=error]:text-rose-700"
  >
    <span
      data-slot="trace-icon"
      aria-hidden="true"
      className="flex size-4 shrink-0 items-center justify-center"
    >
      {icon}
    </span>
    <span
      data-slot="trace-title"
      className={status === 'running' ? 'shimmer-text motion-reduce:animate-none' : undefined}
    >
      {children}
    </span>
  </span>
)
