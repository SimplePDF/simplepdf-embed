import type { OverlayToolType } from '@simplepdf/react-embed-pdf'
import { Check, Download, ImageIcon, LoaderCircle, MousePointer, PenTool, Send, Type, X } from 'lucide-react'
import type { ComponentType } from 'react'
import { useTranslation } from 'react-i18next'
import { IS_DEMO_MODE } from '../../lib/mode'
import { FINALISATION_ACTION } from '../../lib/tools/definitions'

// Equivalent to OverlayToolType | null. Kept as a named alias so the toolbar's
// five placement buttons + cursor state read cleanly at call sites.
export type ToolbarTool = OverlayToolType | null

export type FinalisationState = 'idle' | 'pending' | 'failed' | 'required' | 'unconfirmed'

type ToolbarProps = {
  finalisationState: FinalisationState
  onDismissError: () => void
  selected: ToolbarTool
  onSelect: (tool: ToolbarTool) => void
  disabled: boolean
  // Flips the finalisation button between quiet (white, secondary) and loud
  // (brand-blue, primary). Both variants remain clickable; the variant is a
  // visual nudge, not a gate.
  finalisationPrimary: boolean
  onFinalisation: () => void
  onShare: () => void
}

const CombTextIcon = ({ size = 14 }: { size?: number; strokeWidth?: number }) => (
  <svg
    viewBox="0 0 5515 4463"
    width={size}
    height={size}
    xmlns="http://www.w3.org/2000/svg"
    fill="currentColor"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M865.87 2736.79V1398.03H157.21v2047.42h5196.85V1398.03H4645.4v1338.76H3109.97v-866.32h-708.66v866.32H865.87Z" />
  </svg>
)

export type ToolOption = {
  value: ToolbarTool
  labelKey: string
  icon: ComponentType<{ size?: number; strokeWidth?: number }>
}

// Exported so other surfaces (e.g. the FieldAddedHint renderer in chat_pane)
// can reuse the same icon + label mapping per tool without duplicating the
// entries.
export const TOOLBAR_OPTIONS: ToolOption[] = [
  { value: null, labelKey: 'toolbar.cursor', icon: MousePointer },
  { value: 'TEXT', labelKey: 'toolbar.text', icon: Type },
  { value: 'CHECKBOX', labelKey: 'toolbar.checkbox', icon: Check },
  { value: 'SIGNATURE', labelKey: 'toolbar.signature', icon: PenTool },
  { value: 'PICTURE', labelKey: 'toolbar.picture', icon: ImageIcon },
  { value: 'COMB_TEXT', labelKey: 'toolbar.combText', icon: CombTextIcon },
]

const actionClass = `inline-flex min-w-0 items-center justify-center gap-1.5 rounded border px-2.5 h-7 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 max-lg:rounded-full ${IS_DEMO_MODE ? 'max-lg:relative max-lg:h-10 max-lg:px-4 max-[360px]:px-3 max-lg:text-xs max-lg:after:absolute max-lg:after:inset-x-0 max-lg:after:-inset-y-0.5' : 'max-lg:h-12 max-lg:gap-2 max-lg:px-6 max-lg:text-sm'} max-lg:shadow-lg max-lg:shadow-blue-900/20`
const FinalisationIcon = IS_DEMO_MODE ? Download : Send
export const finalisationLabelKey = IS_DEMO_MODE ? 'toolbar.download' : 'toolbar.submit'

const finalisationFailedKey = (): string => {
  switch (FINALISATION_ACTION.toolName) {
    case 'download':
      return 'download.failed'
    case 'submit':
      return 'download.submitFailed'
    default:
      FINALISATION_ACTION.toolName satisfies never
      return 'download.failed'
  }
}

// A request the editor never answered: a download can simply be retried, a
// submission may have landed, so the visitor checks before sending it again.
const finalisationUnconfirmedKey = (): string => {
  switch (FINALISATION_ACTION.toolName) {
    case 'download':
      return 'download.failed'
    case 'submit':
      return 'download.submitUnconfirmed'
    default:
      FINALISATION_ACTION.toolName satisfies never
      return 'download.failed'
  }
}

// What each finalisation state shows on the toolbar: a busy button, or a message.
const finalisationPresentation = (
  state: FinalisationState,
): { pending: boolean; errorKey: string | null } => {
  switch (state) {
    case 'idle':
      return { pending: false, errorKey: null }
    case 'pending':
      return { pending: true, errorKey: null }
    case 'required':
      return { pending: false, errorKey: 'download.required' }
    case 'failed':
      return { pending: false, errorKey: finalisationFailedKey() }
    case 'unconfirmed':
      return { pending: false, errorKey: finalisationUnconfirmedKey() }
    default:
      state satisfies never
      return { pending: false, errorKey: null }
  }
}

export const Toolbar = ({
  selected,
  onSelect,
  disabled,
  finalisationPrimary,
  onFinalisation,
  finalisationState,
  onDismissError,
  onShare,
}: ToolbarProps) => {
  const { t } = useTranslation()
  const { pending: finalising, errorKey } = finalisationPresentation(finalisationState)
  const finalisationLabel = t(finalisationLabelKey)
  const finalisationClass =
    !IS_DEMO_MODE && finalisationPrimary
      ? 'border-sky-600 bg-sky-600 text-white hover:bg-sky-700 hover:border-sky-700'
      : 'border-slate-200 bg-white text-slate-600 hover:border-sky-600 hover:text-sky-600'
  return (
    <div className="pdf-tools flex items-center gap-1 border-b border-slate-200 bg-slate-50 px-3 py-2">
      {TOOLBAR_OPTIONS.map((option) => {
        const isActive = option.value === selected
        const Icon = option.icon
        const label = t(option.labelKey)
        return (
          <button
            key={option.labelKey}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(option.value)}
            aria-label={label}
            aria-pressed={isActive}
            title={label}
            className={`flex h-7 w-7 max-lg:hidden items-center justify-center rounded border transition disabled:cursor-not-allowed disabled:opacity-40 ${
              isActive
                ? 'border-sky-600 bg-white text-sky-600'
                : 'border-slate-200 bg-white text-slate-500 hover:border-sky-600'
            }`}
          >
            <Icon size={14} strokeWidth={2} />
          </button>
        )
      })}
      <div
        className={`flex min-w-0 max-w-full items-center gap-2 lg:ml-auto ${disabled ? 'max-lg:hidden' : ''}`}
      >
        <button
          type="button"
          disabled={disabled || finalising}
          aria-busy={finalising || undefined}
          onClick={onFinalisation}
          aria-label={finalisationLabel}
          title={finalisationLabel}
          className={`group ${actionClass} ${finalisationClass} ${IS_DEMO_MODE ? 'lg:shrink-0' : 'max-lg:bg-sky-600 max-lg:text-white max-lg:border-none'}`}
        >
          <span className="relative inline-flex shrink-0 items-center justify-center">
            <FinalisationIcon
              className={`group-aria-busy:opacity-0 ${IS_DEMO_MODE ? 'max-lg:size-4' : 'max-lg:size-5'}`}
              size={IS_DEMO_MODE ? 14 : 12}
              strokeWidth={2.2}
            />
            {finalising ? (
              <LoaderCircle aria-hidden="true" className="absolute size-full motion-safe:animate-spin" />
            ) : null}
          </span>
          <span className={IS_DEMO_MODE ? 'truncate lg:sr-only' : 'truncate'}>{finalisationLabel}</span>
        </button>
        {IS_DEMO_MODE ? (
          <button
            type="button"
            disabled={disabled}
            onClick={onShare}
            aria-haspopup="dialog"
            title={t('toolbar.share')}
            className={`${actionClass} border-sky-600 bg-sky-600 text-white hover:bg-sky-700`}
          >
            {/* ShareIcon from the SimplePDF dashboard (client/components/icons). */}
            <svg
              className="size-3.5 shrink-0 max-lg:size-4"
              viewBox="0 0 24 24"
              strokeWidth="2"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 5H6C4.34315 5 3 6.34315 3 8V17C3 18.6569 4.34315 20 6 20H15C16.6569 20 18 18.6569 18 17V15" />
              <path d="M8 15C8 10.5 11 8 15 8H21" />
              <path d="M18 5L21 8L18 11" />
            </svg>
            <span className="truncate">{t('toolbar.share')}</span>
          </button>
        ) : null}
      </div>
      {errorKey !== null ? (
        <div
          role="alert"
          className="z-10 flex items-center rounded-lg border border-rose-100 bg-white pl-3 text-xs text-rose-700 shadow-sm max-lg:absolute max-lg:inset-x-0 max-lg:bottom-full max-lg:mb-2 lg:fixed lg:bottom-8 lg:left-8 lg:max-w-sm"
        >
          <span className="flex-1 py-2">{t(errorKey)}</span>
          <button
            type="button"
            className="grid size-11 shrink-0 place-items-center"
            aria-label={t('download.close')}
            onClick={onDismissError}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  )
}
