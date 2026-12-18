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
  <section
    className={`gap-2 border-t border-slate-100 pt-2 lg:sticky lg:-bottom-6 lg:-mb-6 lg:bg-white lg:pt-4 lg:pb-6 ${showForget ? 'grid grid-cols-2' : 'flex justify-end'}`}
  >
    {showForget ? (
      <button
        type="button"
        onClick={onForget}
        className="min-h-10 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium wrap-anywhere text-rose-600 hover:border-rose-300 hover:text-rose-700"
      >
        {forgetLabel}
      </button>
    ) : null}
    <button
      type="button"
      disabled={primaryDisabled}
      onClick={onPrimary}
      className="min-h-10 wrap-anywhere rounded-md bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:bg-slate-300"
    >
      {primaryLabel}
    </button>
  </section>
)
