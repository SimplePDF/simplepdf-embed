import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export const ModelSelect = ({
  value,
  onChange,
  children,
}: {
  value: string | null
  onChange: (value: string) => void
  children: ReactNode
}) => {
  const { t } = useTranslation()
  return (
    <select
      className="h-11 w-full min-w-0 truncate rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-800 focus:border-sky-600 lg:text-sm"
      aria-label={t('chat.modelPicker.modelSectionTitle')}
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="" disabled>
        {t('chat.modelPicker.selectModel')}
      </option>
      {children}
    </select>
  )
}
