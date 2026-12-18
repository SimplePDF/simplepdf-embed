import { type ReactElement, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { isMobileLayout, subscribeToLayout } from '../ui/mobile_layout'

type ModelOption = { key: string; label: string; recommended: boolean }

// A provider with no models is one choice of its own, picked by its key.
export type ModelGroup = {
  key: string
  label: string
  badge: { label: string; tone: 'highlight' | 'muted' } | null
  models: ModelOption[]
}

const Badge = ({ badge }: { badge: NonNullable<ModelGroup['badge']> }): ReactElement => (
  <span
    className={`rounded-full px-2 py-0.5 text-[9px] font-medium uppercase tracking-wide ${badge.tone === 'highlight' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
  >
    {badge.label}
  </span>
)

const ModelCards = ({
  groups,
  selectedGroup,
  value,
  intro,
  onChange,
}: {
  groups: ModelGroup[]
  selectedGroup: string | null
  value: string | null
  intro: string
  onChange: (key: string) => void
}): ReactElement => {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const pick = (key: string): void => {
    onChange(key)
    requestAnimationFrame(() => root.current?.parentElement?.querySelector('input')?.focus())
  }
  const models = groups.find((group) => group.key === selectedGroup)?.models ?? []
  return (
    <div ref={root}>
      <p className="border border-transparent px-3 py-2 text-xs text-slate-600">{intro}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {groups.map((group) => {
          const selected = group.key === selectedGroup
          return (
            <button
              key={group.key}
              type="button"
              aria-pressed={selected}
              onClick={() => pick(group.key)}
              className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition ${selected ? 'border-sky-600 text-sky-700' : 'border-slate-200 text-slate-700 hover:border-sky-600'}`}
            >
              <span className="flex items-center gap-2 font-medium">
                {group.label}
                {group.badge === null ? null : <Badge badge={group.badge} />}
              </span>
              {selected ? (
                <span aria-hidden className="text-sky-600">
                  ✓
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
      {models.length === 0 ? null : (
        <div className="mt-4">
          <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
            {t('chat.modelPicker.modelSectionTitle')}
          </div>
          <div className="mt-1 space-y-1.5">
            {models.map((model) => {
              const selected = model.key === value
              return (
                <button
                  key={model.key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => pick(model.key)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition ${selected ? 'border-sky-600' : 'border-slate-200 hover:border-sky-600'}`}
                >
                  <span className="flex items-center gap-2">
                    <span className="font-medium text-slate-900">{model.label}</span>
                    {model.recommended ? (
                      <Badge badge={{ label: t('chat.modelPicker.recommendedBadge'), tone: 'highlight' }} />
                    ) : null}
                  </span>
                  {selected ? (
                    <span aria-hidden className="text-sky-600">
                      ✓
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

const NativeModelSelect = ({
  groups,
  value,
  onChange,
}: {
  groups: ModelGroup[]
  value: string | null
  onChange: (key: string) => void
}): ReactElement => {
  const { t } = useTranslation()
  return (
    <select
      className="h-11 w-full min-w-0 truncate rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-800 focus:border-sky-600 lg:text-sm"
      aria-label={t('chat.modelPicker.modelSectionTitle')}
      value={value ?? ''}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      <option value="" disabled>
        {t('chat.modelPicker.selectModel')}
      </option>
      {groups.map((group) =>
        group.models.length === 0 ? (
          <option key={group.key} value={group.key}>
            {group.badge === null ? group.label : `${group.label} · ${group.badge.label}`}
          </option>
        ) : (
          <optgroup key={group.key} label={group.label}>
            {group.models.map((model) => (
              <option key={model.key} value={model.key}>
                {model.recommended
                  ? `${model.label} · ${t('chat.modelPicker.recommendedBadge')}`
                  : model.label}
              </option>
            ))}
          </optgroup>
        ),
      )}
    </select>
  )
}

// Desktop lays the choices out as provider and model cards; a phone gets the native picker.
export const ModelSelect = (props: {
  groups: ModelGroup[]
  selectedGroup: string | null
  value: string | null
  intro: string
  onChange: (key: string) => void
}): ReactElement => {
  const mobile = useSyncExternalStore(subscribeToLayout, isMobileLayout, () => false)
  return mobile ? <NativeModelSelect {...props} /> : <ModelCards {...props} />
}
