import {
  ArrowRight,
  Calendar,
  ClipboardCheck,
  Healthcare,
  HomeSimpleDoor,
  NavArrowDown,
  NavArrowLeft,
  Page,
  PageEdit,
  PagePlus,
  Upload,
} from 'iconoir-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type FormId, getChatMode, getFormsForLocale } from '../../lib/demo/forms'

type SuggestedPromptsProps = {
  onSelect: (prompt: string) => void
  disabled: boolean
}

const PROMPT_KEYS: string[] = ['suggestedPrompts.helpFill', 'suggestedPrompts.explainFields']

export const SuggestedPrompts = ({ onSelect, disabled }: SuggestedPromptsProps) => {
  const { t } = useTranslation()
  return (
    <div className="space-y-2 p-4">
      <p className="text-xs font-medium text-slate-500">{t('suggestedPrompts.lead')}</p>
      <div className="flex flex-row gap-2">
        {PROMPT_KEYS.map((key, index) => {
          const prompt = t(key)
          const isPrimary = index === 0
          const base =
            'flex-1 cursor-pointer rounded-md px-2 py-1.5 text-left text-xs leading-snug transition disabled:cursor-not-allowed'
          const theme = isPrimary
            ? 'bg-sky-600 font-medium text-white hover:bg-sky-700 disabled:bg-slate-300'
            : 'border border-slate-200 bg-white text-slate-700 hover:border-sky-600 disabled:opacity-40'
          return (
            <button
              key={key}
              type="button"
              disabled={disabled}
              onClick={() => onSelect(prompt)}
              className={`${base} ${theme}`}
            >
              {prompt}
            </button>
          )
        })}
      </div>
    </div>
  )
}

const CREATE_EXAMPLES = [
  { key: 'intake', Icon: Healthcare },
  { key: 'rental', Icon: HomeSimpleDoor },
  { key: 'expense', Icon: ClipboardCheck },
  { key: 'calendar', Icon: Calendar },
] as const

type ChatExamplesProps = SuggestedPromptsProps & {
  form: FormId
  language: string
  onSwitch: (form: FormId) => void
}

export const ChatExamples = ({ form, language, onSwitch, onSelect, disabled }: ChatExamplesProps) => {
  const { t, i18n } = useTranslation()
  const [picked, setPicked] = useState(false)
  const { forms, order } = getFormsForLocale(language)
  const samples = order.filter((id) => forms[id].pdfUrl !== '')
  const creating = getChatMode(form) === 'create'
  const featured = forms[form].pdfUrl ? form : samples[0]
  const modeClass =
    'flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-sm font-medium text-slate-600 aria-pressed:bg-white aria-pressed:text-sky-700 aria-pressed:shadow-sm'
  const choiceClass =
    'flex min-h-14 w-full items-center gap-3 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-start text-sm font-medium text-sky-700 hover:border-blue-200 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40'
  const ModeIcon = creating ? PagePlus : PageEdit
  const choices = creating
    ? CREATE_EXAMPLES.map(({ key, Icon }) => ({
        key,
        Icon,
        label: t(`createExamples.${key}.label`),
        run: () => onSelect(t(`createExamples.${key}.prompt`, { year: new Date().getFullYear() })),
      }))
    : [featured, ...samples.filter((id) => id !== featured)].map((id) => ({
        key: id,
        Icon: Page,
        label: t(forms[id].labelKey),
        run: () => {
          onSwitch(id)
          setPicked(true)
        },
      }))
  const [primary, ...more] = choices.map(({ key, Icon, label, run }) => (
    <button key={key} type="button" className={choiceClass} disabled={creating && disabled} onClick={run}>
      <Icon className="size-5 shrink-0" aria-hidden="true" />
      <span className="flex-1">{label}</span>
      <ArrowRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
    </button>
  ))
  return (
    <div dir={i18n.dir()} className="mx-auto flex w-full max-w-md flex-1 flex-col p-5 text-center">
      <div className="flex gap-1 rounded-2xl bg-slate-100 p-1">
        <button
          type="button"
          className={modeClass}
          aria-pressed={!creating}
          onClick={() => {
            setPicked(false)
            if (creating) onSwitch(featured)
          }}
        >
          <PageEdit className="size-5 shrink-0" aria-hidden="true" />
          {t('mobile.fill')}
        </button>
        <button
          type="button"
          className={modeClass}
          aria-pressed={creating}
          onClick={() => {
            setPicked(false)
            if (!creating) onSwitch('create')
          }}
        >
          <PagePlus className="size-5 shrink-0" aria-hidden="true" />
          {t('forms.labels.create')}
        </button>
      </div>
      <div key={form} className="my-auto py-6">
        <ModeIcon aria-hidden="true" className="mx-auto size-16 rounded-2xl bg-blue-50 p-4 text-sky-600" />
        {picked && !creating && form !== 'custom' ? (
          <>
            <h2 className="mt-4 text-xl font-bold text-slate-900">{t(forms[form].labelKey)}</h2>
            <SuggestedPrompts onSelect={onSelect} disabled={disabled} />
            <button
              type="button"
              className="mx-auto flex min-h-11 items-center gap-1 text-sm text-slate-600"
              onClick={() => setPicked(false)}
            >
              <NavArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
              {t('createExamples.more')}
            </button>
          </>
        ) : (
          <>
            <h2 className="mt-4 text-xl font-bold text-slate-900">
              {t(creating ? 'forms.labels.create' : 'mobile.fill')}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {t(creating ? 'createExamples.hint' : 'forms.customSubtitle')}
            </p>
            <div className="mt-6 space-y-3">
              {primary}
              {!creating ? (
                <button
                  type="button"
                  onClick={() => onSwitch('custom')}
                  className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-slate-200 px-4 text-start text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="size-5 shrink-0" aria-hidden="true" />
                  <span className="flex-1">{t('forms.labels.custom')}</span>
                  <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {more.length > 0 ? (
              <details className="group">
                <summary className="mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 px-3 text-sm font-medium text-slate-600 hover:text-sky-700 [&::-webkit-details-marker]:hidden">
                  <span className="group-open:hidden">{t('createExamples.more')}</span>
                  <span className="hidden group-open:inline">{t('createExamples.less')}</span>
                  <NavArrowDown className="size-4 group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="space-y-2">{more}</div>
              </details>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}
