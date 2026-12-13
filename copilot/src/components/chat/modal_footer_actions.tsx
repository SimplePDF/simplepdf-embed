import type { ReactElement } from 'react'

export const ModalFooterActions = ({
  showForget,
  forgetLabel,
  onForget,
  primaryLabel,
  primaryDisabled,
  onPrimary,
}: {
  showForget: boolean
  forgetLabel: string
  onForget: () => void
  primaryLabel: string
  primaryDisabled: boolean
  onPrimary: () => void
}): ReactElement => (
  <section className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 lg:pt-4">
    {showForget ? (
      <button
        type="button"
        onClick={onForget}
        className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs text-rose-600 hover:border-rose-300 hover:text-rose-700"
      >
        {forgetLabel}
      </button>
    ) : (
      <span />
    )}
    <button
      type="button"
      disabled={primaryDisabled}
      onClick={onPrimary}
      className="ml-auto min-h-10 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:bg-slate-300"
    >
      {primaryLabel}
    </button>
  </section>
)
