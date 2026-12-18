import { type ReactElement, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileLayout } from '../ui/mobile_layout'

type ModelOption = { key: string; label: string; recommended: boolean }

type BadgeTone = 'highlight' | 'muted'

type Badge = { label: string; tone: BadgeTone }

export type ModelGroup =
  | { kind: 'choice'; key: string; label: string; badge: Badge }
  | { kind: 'provider'; key: string; label: string; models: ModelOption[] }

type ModelSelectProps = {
  groups: ModelGroup[]
  selectedGroup: string | null
  value: string | null
  intro: string
  onChange: (key: string) => void
}

const BADGE_TONE_CLASS = {
  highlight: 'bg-emerald-100 text-emerald-700',
  muted: 'bg-slate-100 text-slate-500',
} satisfies Record<BadgeTone, string>

const BadgePill = ({ badge }: { badge: Badge }): ReactElement => (
  <span
    className={`rounded-full px-2 py-0.5 text-[9px] font-medium uppercase tracking-wide ${BADGE_TONE_CLASS[badge.tone]}`}
  >
    {badge.label}
  </span>
)

const SelectedTick = (): ReactElement => (
  <span aria-hidden className="text-sky-600">
    ✓
  </span>
)

const ModelCards = ({ groups, selectedGroup, value, intro, onChange }: ModelSelectProps): ReactElement => {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const handlePick = useCallback(
    (key: string): void => {
      onChange(key)
      requestAnimationFrame(() => root.current?.parentElement?.querySelector('input')?.focus())
    },
    [onChange],
  )
  const selected = groups.find((group) => group.key === selectedGroup)
  const models = selected?.kind === 'provider' ? selected.models : []
  return (
    <div ref={root}>
      <p className="border border-transparent px-3 py-2 text-xs text-slate-600">{intro}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {groups.map((group) => {
          const isSelected = group.key === selectedGroup
          return (
            <button
              key={group.key}
              type="button"
              aria-pressed={isSelected}
              onClick={isSelected ? undefined : () => handlePick(group.key)}
              className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition ${isSelected ? 'border-sky-600 text-sky-700' : 'border-slate-200 text-slate-700 hover:border-sky-600'}`}
            >
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
                {group.label}
                {((): ReactElement | null => {
                  switch (group.kind) {
                    case 'choice':
                      return <BadgePill badge={group.badge} />
                    case 'provider':
                      return null
                    default:
                      return group satisfies never
                  }
                })()}
              </span>
              {isSelected ? <SelectedTick /> : null}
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
              const isSelected = model.key === value
              return (
                <button
                  key={model.key}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={isSelected ? undefined : () => handlePick(model.key)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition ${isSelected ? 'border-sky-600' : 'border-slate-200 hover:border-sky-600'}`}
                >
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium text-slate-900">{model.label}</span>
                    {model.recommended ? (
                      <BadgePill
                        badge={{ label: t('chat.modelPicker.recommendedBadge'), tone: 'highlight' }}
                      />
                    ) : null}
                  </span>
                  {isSelected ? <SelectedTick /> : null}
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
}: Pick<ModelSelectProps, 'groups' | 'value' | 'onChange'>): ReactElement => {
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
      {groups.map((group) => {
        switch (group.kind) {
          case 'choice':
            return (
              <option key={group.key} value={group.key}>
                {`${group.label} · ${group.badge.label}`}
              </option>
            )
          case 'provider':
            return (
              <optgroup key={group.key} label={group.label}>
                {group.models.map((model) => (
                  <option key={model.key} value={model.key}>
                    {model.recommended
                      ? `${model.label} · ${t('chat.modelPicker.recommendedBadge')}`
                      : model.label}
                  </option>
                ))}
              </optgroup>
            )
          default:
            return group satisfies never
        }
      })}
    </select>
  )
}

export const ModelSelect = ({
  groups,
  selectedGroup,
  value,
  intro,
  onChange,
}: ModelSelectProps): ReactElement => {
  const mobile = useMobileLayout()
  return mobile ? (
    <NativeModelSelect groups={groups} value={value} onChange={onChange} />
  ) : (
    <ModelCards
      groups={groups}
      selectedGroup={selectedGroup}
      value={value}
      intro={intro}
      onChange={onChange}
    />
  )
}
