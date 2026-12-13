import {
  ArrowRight,
  Calendar,
  ClipboardCheck,
  Healthcare,
  HomeSimpleDoor,
  NavArrowDown,
  PagePlus,
} from 'iconoir-react'
import { useTranslation } from 'react-i18next'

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

export const CreateExamples = ({ onSelect, disabled }: SuggestedPromptsProps) => {
  const { t, i18n } = useTranslation()
  const [featured, ...more] = CREATE_EXAMPLES.map(({ key, Icon }) => (
    <button
      key={key}
      type="button"
      disabled={disabled}
      onClick={() => onSelect(t(`createExamples.${key}.prompt`, { year: new Date().getFullYear() }))}
      className="flex min-h-13 w-full cursor-pointer items-center gap-3 rounded-2xl border border-blue-100 bg-blue-50 px-4 py-3 text-start text-sm font-medium text-sky-700 hover:border-blue-200 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Icon className="size-5 shrink-0" aria-hidden="true" />
      <span className="flex-1">{t(`createExamples.${key}.label`)}</span>
      <ArrowRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
    </button>
  ))
  return (
    <div dir={i18n.dir()} className="m-auto w-full max-w-sm p-5 text-center">
      <PagePlus className="mx-auto size-16 rounded-2xl bg-sky-50 p-3 text-sky-600" aria-hidden="true" />
      <h2 className="mt-4 text-xl font-semibold text-slate-900">{t('forms.labels.create')}</h2>
      <p className="mt-1 text-sm text-slate-600">{t('createExamples.hint')}</p>
      <div className="mt-6">{featured}</div>
      <details className="group">
        <summary className="mx-auto flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 px-3 text-sm font-medium text-slate-600 hover:text-sky-700 [&::-webkit-details-marker]:hidden">
          <span className="group-open:hidden">{t('createExamples.more')}</span>
          <span className="hidden group-open:inline">{t('createExamples.less')}</span>
          <NavArrowDown className="size-4 group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="space-y-2">{more}</div>
      </details>
    </div>
  )
}
