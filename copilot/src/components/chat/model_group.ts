export type ModelOption = { key: string; label: string; recommended: boolean }

export type BadgeTone = 'highlight' | 'muted'

export type Badge = { label: string; tone: BadgeTone }

export type ModelGroup =
  | { kind: 'choice'; key: string; label: string; badge: Badge }
  | { kind: 'provider'; key: string; label: string; models: ModelOption[] }

export const customEndpointChoice = ({
  key,
  label,
  badgeLabel,
}: {
  key: string
  label: string
  badgeLabel: string
}): ModelGroup => ({
  kind: 'choice',
  key,
  label,
  badge: { label: badgeLabel, tone: 'highlight' },
})
