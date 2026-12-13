import { Cpu, Language, NavArrowRight, Settings } from 'iconoir-react'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { LanguagePicker } from './language_picker'

type ChatPaneHeaderProps = {
  // Display label for the clickable model affordance. BYOK active surfaces
  // the actual model name (so the user can see which model will run and
  // click to swap). The shared-demo path passes the BYOK upsell CTA copy
  // instead — same affordance, opens the picker — so the demo never reveals
  // which provider it is paying for. Without a model, desktop shows the
  // connection status and mobile Settings still allows configuration.
  activeModelLabel: string | null
  // True when BYOK is active AND the user provided custom system-prompt
  // instructions. Renders a small pill next to the model name.
  hasCustomInstructions: boolean
  isReady: boolean
  // Status message rendered when the chat is not yet active+ready (e.g.
  // "Load a document first", "Waiting for the editor to load…", "Bring
  // your own AI to start chatting"). Already i18n'd by the caller.
  chatStatusMessage: string
  onOpenModelPicker: () => void
  language: string
  onLanguageChange: (code: string) => void
}

// The same controls live in the desktop sidebar and the mobile Settings tab.
export const ChatPaneHeader = ({
  activeModelLabel,
  hasCustomInstructions,
  isReady,
  chatStatusMessage,
  onOpenModelPicker,
  language,
  onLanguageChange,
}: ChatPaneHeaderProps): ReactElement => {
  const { t } = useTranslation()
  return (
    <div
      id="settings"
      className="flex items-center justify-between gap-2 bg-white px-4 py-3 lg:border-b lg:border-slate-200 max-lg:flex-col max-lg:items-stretch max-lg:justify-start max-lg:gap-0 max-lg:overflow-y-auto max-lg:p-6"
    >
      <h2 className="mb-5 text-2xl font-semibold text-slate-900 lg:hidden">{t('mobile.settings')}</h2>
      <div className="flex items-center gap-3 border-slate-100 max-lg:min-h-20 max-lg:border-b lg:order-last">
        <Language className="size-5 text-sky-700 lg:hidden" aria-hidden="true" />
        <span className="flex-1 text-sm font-medium lg:hidden">{t('languagePicker.label')}</span>
        <LanguagePicker value={language} onChange={onLanguageChange} />
      </div>
      <div className="min-w-0">
        <h2 className="hidden truncate text-sm font-semibold leading-5 text-slate-900 lg:block">
          {t('chat.heading')}
        </h2>
        <button
          type="button"
          onClick={onOpenModelPicker}
          className={`flex w-full items-center gap-3 text-start max-lg:min-h-20 max-lg:border-b max-lg:border-slate-100 lg:h-4 lg:gap-1.5 lg:text-sky-600 lg:hover:text-sky-700 ${activeModelLabel === null || !isReady ? 'lg:hidden' : ''}`}
        >
          <Cpu className="size-5 shrink-0 text-sky-700 lg:hidden" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium lg:hidden">{t('mobile.configureAI')}</span>
            <span className="block truncate text-xs leading-4 lg:font-medium max-lg:mt-1 max-lg:text-slate-500">
              {activeModelLabel ?? t('chat.useYourOwnAI')}
            </span>
          </span>
          {hasCustomInstructions ? (
            <Settings
              className="size-4 shrink-0 text-sky-600"
              aria-label={t('chat.modelPicker.customInstructionsActiveBadge')}
            />
          ) : null}
          <NavArrowRight className="size-4 text-slate-400 lg:hidden" aria-hidden="true" />
        </button>
        {activeModelLabel === null || !isReady ? (
          <p className="hidden h-4 truncate text-xs leading-4 text-slate-500 lg:block">{chatStatusMessage}</p>
        ) : null}
      </div>
    </div>
  )
}
