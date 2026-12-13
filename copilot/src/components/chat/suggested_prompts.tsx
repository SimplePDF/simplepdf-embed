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

export const ModeCards = ({
  form,
  language,
  onSwitch,
}: Pick<ChatExamplesProps, 'form' | 'language' | 'onSwitch'>) => {
  const { t } = useTranslation()
  const creating = getChatMode(form) === 'create'
  const { samples } = getFormsForLocale(language)
  return (
    <div className="flex flex-wrap gap-3">
      {(
        [
          { id: samples[0], label: t('mobile.fill'), Icon: PageEdit, selected: !creating },
          { id: 'create', label: t('mobile.create'), Icon: PagePlus, selected: creating },
        ] as const
      ).map(({ id, label, Icon, selected }) => (
        <button
          key={id}
          type="button"
          aria-pressed={selected}
          onClick={() => onSwitch(selected ? form : id)}
          className="flex min-h-20 flex-1 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-2 py-3 text-xl font-normal tracking-tight text-slate-700 aria-pressed:shadow-sm hover:border-blue-300 aria-pressed:border-sky-600 aria-pressed:bg-blue-50 aria-pressed:text-sky-700 aria-pressed:ring-1 aria-pressed:ring-sky-600"
        >
          <Icon className="size-10 shrink-0" aria-hidden="true" />
          <span className="whitespace-nowrap">{label}</span>
        </button>
      ))}
    </div>
  )
}

export const ChatExamples = ({ form, language, onSwitch, onSelect, disabled }: ChatExamplesProps) => {
  const { t, i18n } = useTranslation()
  const [picked, setPicked] = useState<FormId | null>(null)
  const { forms, samples } = getFormsForLocale(language)
  const creating = getChatMode(form) === 'create'
  const featured = forms[form].pdfUrl ? form : samples[0]
  const choiceClass =
    'flex min-h-14 w-full items-center gap-3 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-start text-sm font-medium text-sky-700 hover:border-blue-200 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40'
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
          setPicked(id)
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
    <div dir={i18n.dir()} className="mx-auto w-full max-w-md p-5 pt-6 text-center">
      <ModeCards
        form={form}
        language={language}
        onSwitch={(id) => {
          setPicked(null)
          if (id !== form) onSwitch(id)
        }}
      />
      <div key={form} className="mt-6">
        {picked === form ? (
          <>
            <h2 className="mt-4 text-xl font-bold text-slate-900">{t(forms[form].labelKey)}</h2>
            <SuggestedPrompts onSelect={onSelect} disabled={disabled} />
            <button
              type="button"
              className="mx-auto flex min-h-11 items-center gap-1 text-sm text-slate-600"
              onClick={() => setPicked(null)}
            >
              <NavArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
              {t('createExamples.more')}
            </button>
          </>
        ) : (
          <>
            <p className="text-sm text-slate-600">
              {t(creating ? 'createExamples.hint' : 'forms.customSubtitle')}
            </p>
            <div className="mt-4 space-y-3">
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
