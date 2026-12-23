import {
  type ChangeEvent,
  type KeyboardEvent,
  type ReactElement,
  useCallback,
  useId,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useMobileLayout } from '../ui/mobile_layout'
import type { Badge, BadgeTone, ModelGroup, ModelOption } from './model_group'

type ModelSelectProps = {
  groups: ModelGroup[]
  selectedGroup: string | null
  value: string | null
  intro: string
  onChange: (key: string) => void
}

const BADGE_TONE_CLASS = {
  highlight: 'bg-emerald-100 text-emerald-800',
  muted: 'bg-slate-100 text-slate-600',
} satisfies Record<BadgeTone, string>

type CardVariant = 'provider' | 'model'

const CARD_CLASS = {
  provider: {
    selected: 'border-sky-600 text-sky-700',
    idle: 'border-slate-200 text-slate-700 hover:border-sky-600',
    label: 'font-medium',
  },
  model: {
    selected: 'w-full border-sky-600',
    idle: 'w-full border-slate-200 hover:border-sky-600',
    label: 'font-medium text-slate-900',
  },
} satisfies Record<CardVariant, { selected: string; idle: string; label: string }>

const BadgePill = ({ badge }: { badge: Badge }): ReactElement => (
  <span
    className={`rounded-full px-2 py-0.5 text-[9px] font-medium uppercase tracking-wide ${BADGE_TONE_CLASS[badge.tone]}`}
  >
    {badge.label}
  </span>
)

// Picking the selected card again changes nothing, so the drafts below it stay.
const Card = ({
  cardKey,
  label,
  badge,
  variant,
  selected,
  tabbable,
  onPick,
  onFocusCard,
}: {
  cardKey: string
  label: string
  badge: Badge | null
  variant: CardVariant
  selected: boolean
  tabbable: boolean
  onPick: (key: string) => void
  onFocusCard: (key: string) => void
}): ReactElement => {
  const handleClick = useCallback((): void => {
    if (!selected) onPick(cardKey)
  }, [selected, onPick, cardKey])
  const handleFocus = useCallback((): void => onFocusCard(cardKey), [onFocusCard, cardKey])
  const classes = CARD_CLASS[variant]
  return (
    <button
      type="button"
      aria-pressed={selected}
      tabIndex={tabbable ? 0 : -1}
      onClick={handleClick}
      onFocus={handleFocus}
      className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition ${selected ? classes.selected : classes.idle}`}
    >
      <span className={`flex flex-wrap items-center gap-x-2 gap-y-1 ${classes.label}`}>
        {label}
        {badge === null ? null : <BadgePill badge={badge} />}
      </span>
      {selected ? (
        <span aria-hidden className="text-sky-600">
          ✓
        </span>
      ) : null}
    </button>
  )
}

const targetIndex = ({
  key,
  current,
  count,
  columns,
}: {
  key: string
  current: number
  count: number
  columns: number
}): number | null => {
  switch (key) {
    case 'ArrowRight':
      return Math.min(current + 1, count - 1)
    case 'ArrowLeft':
      return Math.max(current - 1, 0)
    case 'ArrowDown':
      return current + columns < count ? current + columns : current
    case 'ArrowUp':
      return current - columns >= 0 ? current - columns : current
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

// A list is laid out as one column, the provider grid by its CSS: Up and Down move a row.
const columnCount = (group: HTMLElement): number => {
  const tracks = getComputedStyle(group).gridTemplateColumns
  return tracks === 'none' ? 1 : tracks.split(' ').length
}

const handleCardGroupKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
  // Alt+Left is the browser's Back.
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const cards = [...event.currentTarget.querySelectorAll('button')]
  const current = cards.findIndex((card) => card.matches(':focus'))
  const target =
    current === -1
      ? null
      : targetIndex({
          key: event.key,
          current,
          count: cards.length,
          columns: columnCount(event.currentTarget),
        })
  if (target === null) return
  event.preventDefault()
  cards[target]?.focus()
}

const ModelCards = ({ groups, selectedGroup, value, intro, onChange }: ModelSelectProps): ReactElement => {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const introId = useId()
  const modelTitleId = useId()
  const [lastFocused, setLastFocused] = useState<string | null>(null)
  const handlePick = useCallback(
    (key: string): void => {
      const picked = document.activeElement
      onChange(key)
      requestAnimationFrame(() => {
        if (document.activeElement !== picked) return
        const form = root.current?.closest('fieldset')
        // Shows what the pick added, down to the button when there is one; focus then scrolls back only when both cannot fit.
        form?.scrollIntoView({ block: 'end' })
        form?.querySelector('input')?.focus()
      })
    },
    [onChange],
  )
  const selected = groups.find((group) => group.key === selectedGroup)
  const models = ((): ModelOption[] => {
    if (selected === undefined) return []
    switch (selected.kind) {
      case 'choice':
        return []
      case 'provider':
        return selected.models
      default:
        return selected satisfies never
    }
  })()
  const tabbableGroup = groups.some((group) => group.key === lastFocused)
    ? lastFocused
    : (selected?.key ?? groups[0]?.key)
  const tabbableModel = models.some((model) => model.key === lastFocused)
    ? lastFocused
    : models.some((model) => model.key === value)
      ? value
      : models[0]?.key
  return (
    <div ref={root}>
      <p id={introId} className="border border-transparent px-3 py-2 text-xs text-slate-600">
        {intro}
      </p>
      <div
        role="group"
        aria-labelledby={introId}
        onKeyDown={handleCardGroupKeyDown}
        className="mt-3 grid grid-cols-2 gap-2"
      >
        {groups.map((group) => (
          <Card
            key={group.key}
            cardKey={group.key}
            label={group.label}
            badge={((): Badge | null => {
              switch (group.kind) {
                case 'choice':
                  return group.badge
                case 'provider':
                  return null
                default:
                  return group satisfies never
              }
            })()}
            variant="provider"
            selected={group.key === selectedGroup}
            tabbable={group.key === tabbableGroup}
            onPick={handlePick}
            onFocusCard={setLastFocused}
          />
        ))}
      </div>
      {models.length === 0 ? null : (
        <div className="mt-4">
          <div id={modelTitleId} className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
            {t('chat.modelPicker.modelSectionTitle')}
          </div>
          <div
            role="group"
            aria-labelledby={modelTitleId}
            onKeyDown={handleCardGroupKeyDown}
            className="mt-1 space-y-1.5"
          >
            {models.map((model) => (
              <Card
                key={model.key}
                cardKey={model.key}
                label={model.label}
                badge={
                  model.recommended
                    ? { label: t('chat.modelPicker.recommendedBadge'), tone: 'highlight' }
                    : null
                }
                variant="model"
                selected={model.key === value}
                tabbable={model.key === tabbableModel}
                onPick={handlePick}
                onFocusCard={setLastFocused}
              />
            ))}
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
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLSelectElement>): void => onChange(event.currentTarget.value),
    [onChange],
  )
  return (
    <select
      className="h-11 w-full min-w-0 truncate rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-800 focus:border-sky-600 lg:text-sm"
      aria-label={t('chat.modelPicker.modelSectionTitle')}
      value={value ?? ''}
      onChange={handleChange}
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
