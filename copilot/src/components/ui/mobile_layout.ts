import { useSyncExternalStore } from 'react'

// Match Tailwind's lg breakpoint.
const mobileQuery = '(width < 64rem)'
const subscribeToLayout = (notify: () => void) => {
  const media = window.matchMedia(mobileQuery)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}
export const isMobileLayout = () => window.matchMedia(mobileQuery).matches

export const useMobileLayout = (): boolean =>
  useSyncExternalStore(subscribeToLayout, isMobileLayout, () => false)
