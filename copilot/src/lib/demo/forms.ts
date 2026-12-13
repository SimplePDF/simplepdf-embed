import type { ChatMode } from '../../server/tools'

export type FormId =
  | 'w9'
  | 'w4'
  | 'i9'
  | 'healthcare'
  | 'hr'
  | 'state'
  | 'state_scanned'
  | 'cerfa_12485'
  | 'cerfa_14598'
  | 'pre_anesthesia'
  | 'custom'
  | 'create'

export type FormConfig = {
  id: FormId
  chatMode: ChatMode
  useCaseKey: string
  // Optional override for the picker subtext. Falls back to `useCaseKey` when
  // unset. Use when two forms share the same vertical but one needs extra
  // qualification (e.g. scanned-PDF flag on the MNDA sharing `hr` with I-9).
  subtitleKey?: string
  labelKey: string
  pdfUrl: string
}

export type LocaleForms = {
  order: FormId[]
  samples: FormId[]
  forms: Record<FormId, FormConfig>
}

const CDN_BASE = 'https://cdn.simplepdf.com/simple-pdf/assets'

const ALL_FORMS: Record<FormId, FormConfig> = {
  w9: {
    id: 'w9',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.tax',
    labelKey: 'forms.labels.w9',
    pdfUrl: `${CDN_BASE}/demo/fw9.pdf`,
  },
  w4: {
    id: 'w4',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.tax',
    labelKey: 'forms.labels.w4',
    pdfUrl: `${CDN_BASE}/form-copilot/fw4.pdf`,
  },
  i9: {
    id: 'i9',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.hr',
    labelKey: 'forms.labels.i9',
    pdfUrl: `${CDN_BASE}/form-copilot/i-9.pdf`,
  },
  healthcare: {
    id: 'healthcare',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.healthcare',
    labelKey: 'forms.labels.cms1500',
    pdfUrl: `${CDN_BASE}/onboarding/cms-1500.pdf`,
  },
  hr: {
    id: 'hr',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.hr',
    subtitleKey: 'forms.subtitles.mndaScanned',
    labelKey: 'forms.labels.mnda',
    pdfUrl: `${CDN_BASE}/onboarding/mnda.pdf`,
  },
  state: {
    id: 'state',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.state',
    labelKey: 'forms.labels.loonheffingen',
    pdfUrl: `${CDN_BASE}/demo/loonheffingen.pdf`,
  },
  state_scanned: {
    id: 'state_scanned',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.stateScanned',
    labelKey: 'forms.labels.loonheffingenScanned',
    pdfUrl: `${CDN_BASE}/demo/loonheffingen-scanned.pdf`,
  },
  cerfa_12485: {
    id: 'cerfa_12485',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.healthcare',
    labelKey: 'forms.labels.cerfa12485',
    pdfUrl: `${CDN_BASE}/form-copilot/cerfa-12485.pdf`,
  },
  cerfa_14598: {
    id: 'cerfa_14598',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.hr',
    subtitleKey: 'forms.subtitles.ruptureConventionnelle',
    labelKey: 'forms.labels.cerfa14598',
    pdfUrl: `${CDN_BASE}/form-copilot/cerfa-14598.pdf`,
  },
  pre_anesthesia: {
    id: 'pre_anesthesia',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.healthcare',
    labelKey: 'forms.labels.preAnesthesia',
    pdfUrl: `${CDN_BASE}/form-copilot/pre-anesthesia.pdf`,
  },
  custom: {
    id: 'custom',
    chatMode: 'fill',
    useCaseKey: 'forms.useCases.custom',
    labelKey: 'forms.labels.custom',
    pdfUrl: '',
  },
  create: {
    id: 'create',
    chatMode: 'create',
    useCaseKey: 'forms.useCases.create',
    labelKey: 'forms.labels.create',
    pdfUrl: '',
  },
}

const EN_ORDER: FormId[] = ['custom', 'create', 'w9', 'w4', 'i9', 'healthcare', 'hr']
const NL_ORDER: FormId[] = ['custom', 'create', 'state', 'state_scanned']
const FR_ORDER: FormId[] = ['custom', 'create', 'pre_anesthesia', 'cerfa_12485', 'cerfa_14598']
const FALLBACK_ORDER: FormId[] = ['custom', 'create', 'w9']

export const DEFAULT_FORM_ID: FormId = 'w9'

// Per-locale landing default: the ready-made form a visitor sees on their first
// paint when no `?form=` is set, never one of the empty-editor entries.
export const getDefaultFormIdForLocale = (locale: string): FormId => {
  if (locale === 'fr') {
    return 'pre_anesthesia'
  }
  return DEFAULT_FORM_ID
}

// Locale-specific form catalogues. Non-EN locales default to a single
// language-appropriate form (plus the "pick your own" slot). The use-case
// modal remains anchored on US English forms regardless of UI locale —
// clicking a use-case card switches language back to EN so the chosen form
// shows up in the picker afterwards.
export const getFormsForLocale = (locale: string): LocaleForms => {
  const order = ((): FormId[] => {
    if (locale === 'en') {
      return EN_ORDER
    }
    if (locale === 'nl') {
      return NL_ORDER
    }
    if (locale === 'fr') {
      return FR_ORDER
    }
    return FALLBACK_ORDER
  })()
  return { order, forms: ALL_FORMS, samples: order.filter((id) => ALL_FORMS[id].pdfUrl !== '') }
}

export const getChatMode = (form: FormId): ChatMode => ALL_FORMS[form].chatMode

export const isFormId = (value: unknown): value is FormId =>
  typeof value === 'string' && Object.hasOwn(ALL_FORMS, value)
