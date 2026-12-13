import { type ReactNode, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { isMobileLayout } from '../ui/mobile_layout'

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
  const navigating = useRef(false)
  return (
    <select
      className="h-11 w-full min-w-0 truncate rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-800 focus:border-sky-600 lg:text-sm"
      aria-label={t('chat.modelPicker.modelSectionTitle')}
      value={value ?? ''}
      onKeyDown={(event) => {
        // Arrow navigation and typeahead change the selected option before
        // the user has finished choosing. Keep focus in the native control.
        navigating.current = event.key !== 'Enter' && event.key !== ' '
      }}
      onKeyUp={() => {
        navigating.current = false
      }}
      onPointerDown={() => {
        navigating.current = false
      }}
      onChange={(event) => {
        const select = event.currentTarget
        onChange(select.value)
        if (!isMobileLayout() && !navigating.current) {
          requestAnimationFrame(() => {
            if (document.activeElement === select) select.parentElement?.querySelector('input')?.focus()
          })
        }
      }}
    >
      <option value="" disabled>
        {t('chat.modelPicker.selectModel')}
      </option>
      {children}
    </select>
  )
}
