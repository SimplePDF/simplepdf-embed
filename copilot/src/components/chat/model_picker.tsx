import { Cog } from 'lucide-react'
import { type ReactElement, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type ByokConfig,
  type ByokProviderId,
  type ByokSttConfig,
  type CredentialKey,
  CUSTOM_INSTRUCTIONS_MAX_CHARS,
  type CustomInstructions,
  credentialKey,
  findProvider,
  PROVIDER_ENTRIES,
  type ProviderEntry,
  TRANSCRIPTION_MODEL,
  type ValidateFailureKind,
  validateApiKey,
} from '../../lib/byok'
import { DEMO_MODELS } from '../../lib/demo/demo_model'
import { buildSimplepdfUrl } from '../../lib/simplepdf_url'
import { FINALISATION_ACTION } from '../../lib/tools/definitions'
import type { DemoGate, ModelTab } from '../../routes/index'
import { type ChatMode, getDefaultSystemPrompt } from '../../server/tools'
import { LabeledField } from '../ui/labeled_field'
import { isMobileLayout, subscribeToLayout } from '../ui/mobile_layout'
import { Modal, ModalCloseButton } from '../ui/modal'
import { DefaultPromptModal } from './default_prompt_modal'
import { ModalFooterActions } from './modal_footer_actions'
import { ModelSelect } from './model_select'
import { StoredOnDeviceNote } from './stored_on_device_note'
import { useSttProviderPanel } from './stt_provider_panel'

type ModelPickerProps = {
  children?: ReactNode
  onClose: () => void
  activeConfig: ByokConfig | null
  sessionOnly: boolean
  demoGate: DemoGate
  onApply: (config: ByokConfig) => Promise<boolean>
  // Removes the credential at the given key (the one currently displayed in
  // the picker). Other saved credentials at different keys stay so the user
  // can switch back.
  onForget: (key: CredentialKey) => Promise<boolean>
  // Saved models remain selectable and removable when the catalogue changes.
  credentials: Record<CredentialKey, ByokConfig>
  // Speech-to-Text tab (P070-02). The active tab is URL-driven (?tab=).
  tab: ModelTab
  onTabChange: (tab: ModelTab) => void
  sttActive: ByokSttConfig | null
  onApplyStt: (config: ByokSttConfig) => Promise<boolean>
  sttCredentials: Record<CredentialKey, ByokSttConfig>
  onForgetStt: (key: CredentialKey) => Promise<boolean>
  // Which default prompt "View default prompt" shows: the one this chat runs on.
  chatMode: ChatMode
}

// Describes what's running right now so the "Currently used" section can
// render a label + optional badge. Demo mode carries the rate-limit badge
// because the server-paid path is capped per share; BYOK skips the badge
// (the user owns the cost). Null means neither path is active. the modal
// is being opened before any selection exists. so the section is hidden.
type CurrentlyUsed = { kind: 'demo'; label: string } | { kind: 'byok'; label: string } | null

const pickCurrentlyUsed = ({
  activeConfig,
  demoGate,
}: {
  activeConfig: ByokConfig | null
  demoGate: DemoGate
}): CurrentlyUsed => {
  if (activeConfig !== null) {
    const provider = findProvider(activeConfig.provider)
    const label = ((): string => {
      if (provider.kind === 'catalog') {
        return provider.models.find((m) => m.id === activeConfig.model)?.label ?? activeConfig.model
      }
      return activeConfig.model
    })()
    return { kind: 'byok', label }
  }
  switch (demoGate.kind) {
    case 'demo':
      return { kind: 'demo', label: DEMO_MODELS[demoGate.model].label }
    case 'byok':
      return null
    default:
      demoGate satisfies never
      return null
  }
}

// STT "Currently used": a saved BYOK config wins (per-capability precedence),
// else the demo server model when a valid share is present, else null
// (→ "Not set"). Returns the same shape as pickCurrentlyUsed so the demo path
// gets the capped-usage badge.
const pickSttCurrentlyUsed = ({
  sttActive,
  demoGate,
}: {
  sttActive: ByokSttConfig | null
  demoGate: DemoGate
}): CurrentlyUsed => {
  if (sttActive !== null) {
    const label =
      sttActive.provider === 'openai'
        ? TRANSCRIPTION_MODEL.id === sttActive.model
          ? TRANSCRIPTION_MODEL.label
          : sttActive.model
        : sttActive.model
    return { kind: 'byok', label }
  }
  return demoGate.kind === 'demo' ? { kind: 'demo', label: TRANSCRIPTION_MODEL.label } : null
}

// Per-tab "Currently used" card. Each tab renders its own (Chat shows the chat
// model, Speech-to-Text shows the transcription model) — the tab itself already
// names the capability, so no per-row label is needed. The demo path carries an
// amber "capped usage" badge (the server-paid route is rate-limited per share);
// BYOK and "not set" carry none.
const CurrentlyUsedCard = ({
  sectionTitle,
  current,
  notSetLabel,
  demoBadgeLabel,
}: {
  sectionTitle: string
  current: CurrentlyUsed
  notSetLabel: string
  demoBadgeLabel: string
}): ReactElement => (
  <section className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
    <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400">{sectionTitle}</div>
    <div className="mt-1 flex items-center gap-2">
      <span className="font-semibold text-slate-900">{current?.label ?? notSetLabel}</span>
      {current?.kind === 'demo' ? (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-medium uppercase tracking-wide text-amber-700">
          {demoBadgeLabel}
        </span>
      ) : null}
    </div>
  </section>
)

type ValidationState =
  | { kind: 'idle' }
  | { kind: 'validating' }
  | { kind: 'error'; reason: ValidateFailureKind }

// Map the probe's failure kind to the matching i18n key, per branch. Kept
// as exhaustive switches so a new ValidateFailureKind wires in at compile
// time instead of silently falling through to a generic message.
const catalogErrorKey = (reason: ValidateFailureKind): string => {
  switch (reason) {
    case 'auth':
      return 'chat.modelPicker.keyInvalid'
    case 'model_not_found':
      return 'chat.modelPicker.keyModelNotFound'
    case 'reach':
      return 'chat.modelPicker.keyNetworkError'
    default:
      reason satisfies never
      return 'chat.modelPicker.keyNetworkError'
  }
}

const customErrorKey = (reason: ValidateFailureKind): string => {
  switch (reason) {
    case 'auth':
      return 'chat.modelPicker.customAuthRejected'
    case 'model_not_found':
      return 'chat.modelPicker.customModelNotFound'
    case 'reach':
      return 'chat.modelPicker.customReachFailed'
    default:
      reason satisfies never
      return 'chat.modelPicker.customReachFailed'
  }
}

export const ModelPicker = ({
  children,
  onClose,
  activeConfig,
  sessionOnly,
  demoGate,
  onApply,
  onForget,
  credentials,
  tab,
  onTabChange,
  sttActive,
  onApplyStt,
  onForgetStt,
  sttCredentials,
  chatMode,
}: ModelPickerProps) => {
  const inline = useSyncExternalStore(subscribeToLayout, isMobileLayout, () => false)
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const [selectedProvider, setSelectedProvider] = useState<ByokProviderId | null>(
    activeConfig?.provider ?? null,
  )
  const [selectedModelId, setSelectedModelId] = useState<string | null>(activeConfig?.model ?? null)
  const [apiKeyDraft, setApiKeyDraft] = useState(activeConfig?.apiKey ?? '')
  const [baseUrlDraft, setBaseUrlDraft] = useState(
    activeConfig?.provider === 'custom' ? activeConfig.baseUrl : '',
  )
  const [modelNameDraft, setModelNameDraft] = useState(
    activeConfig?.provider === 'custom' ? activeConfig.model : '',
  )
  // Mode and text are independent slots so the user can flip the radio
  // before typing anything (otherwise selecting Replace on an empty textarea
  // would dissolve the draft and snap the radio back to Append).
  const [customInstructionsMode, setCustomInstructionsMode] = useState<'append' | 'replace'>(
    activeConfig?.customInstructions?.mode ?? 'append',
  )
  const [customInstructionsText, setCustomInstructionsText] = useState<string>(
    activeConfig?.customInstructions?.text ?? '',
  )
  // Default-collapsed unless the user has saved instructions to come back to.
  const [advancedExpanded, setAdvancedExpanded] = useState(activeConfig?.customInstructions != null)
  const [defaultPromptOpen, setDefaultPromptOpen] = useState(false)
  const [comingSoon, setComingSoon] = useState<Extract<ProviderEntry, { supported: false }> | null>(null)
  const [validation, setValidation] = useState<ValidationState>({ kind: 'idle' })
  const isValidating = validation.kind === 'validating'
  const [storage, setStorage] = useState<'idle' | 'pending' | 'failed'>('idle')
  const pendingActionRef = useRef<AbortController | null>(null)

  // Derived: only persisted as a CustomInstructions when there is text. Empty
  // text means "no custom instructions" regardless of which mode is selected.
  const customInstructionsDraft: CustomInstructions | null =
    customInstructionsText.trim() === ''
      ? null
      : { mode: customInstructionsMode, text: customInstructionsText }

  // Whether the current draft (provider, model) would update an existing
  // saved credential. Drives the Apply button's label so the user knows
  // upfront whether they're creating a new entry or editing one.
  const draftCredentialKey: CredentialKey | null = ((): CredentialKey | null => {
    if (selectedProvider === null) {
      return null
    }
    if (selectedProvider === 'custom') {
      return 'custom'
    }
    return selectedModelId === null
      ? null
      : credentialKey({ provider: selectedProvider, model: selectedModelId })
  })()
  const isUpdatingExisting = draftCredentialKey !== null && credentials[draftCredentialKey] !== undefined

  // The running key check would save the pre-edit instructions; an edit cancels it. A finished check's
  // error is about the key or endpoint, which an instructions edit cannot fix, so it stays.
  const cancelValidationForEdit = (): void => {
    if (!isValidating) {
      return
    }
    cancelPendingAction()
    setValidation({ kind: 'idle' })
  }

  const handleInstructionsTextChange = (raw: string): void => {
    cancelValidationForEdit()
    setCustomInstructionsText(raw.slice(0, CUSTOM_INSTRUCTIONS_MAX_CHARS))
  }

  const handleModeChange = (mode: 'append' | 'replace'): void => {
    cancelValidationForEdit()
    setCustomInstructionsMode(mode)
  }

  const commit = async (result: Promise<boolean>, onCommitted = onClose) => {
    cancelPendingAction()
    const controller = new AbortController()
    pendingActionRef.current = controller
    if (isValidating) setValidation({ kind: 'idle' })
    setStorage('pending')
    const committed = await result
    if (controller.signal.aborted) return
    pendingActionRef.current = null
    setStorage(committed ? 'idle' : 'failed')
    if (committed) onCommitted()
  }

  const handleForget = (): void => {
    if (draftCredentialKey === null) {
      return
    }
    void commit(onForget(draftCredentialKey), () => {
      setSelectedProvider(null)
      restoreFromCredential(null)
      setValidation({ kind: 'idle' })
    })
  }

  // AbortController is a browser API. matches the CLAUDE.md carve-out for
  // "synchronizing with non-React systems". A stranded fetch on unmount
  // (parent closes the modal mid-probe) would otherwise resolve and flip
  // state on a dead tree; aborting here kills the in-flight request too.
  useEffect(() => {
    return () => {
      pendingActionRef.current?.abort()
    }
  }, [])

  const cancelPendingAction = (): void => {
    pendingActionRef.current?.abort()
    pendingActionRef.current = null
  }

  // Restores draft state from a previously saved credential so the user
  // doesn't re-type the same key when they bounce between providers / models
  // they've already used. Auto-expands the Advanced section when the saved
  // credential has instructions, so a non-active credential's persisted
  // prompt is visible immediately on switch (matches the auto-expand
  // behaviour for the active credential at modal mount).
  const restoreFromCredential = (saved: ByokConfig | null): void => {
    setApiKeyDraft(saved?.apiKey ?? '')
    setCustomInstructionsMode(saved?.customInstructions?.mode ?? 'append')
    setCustomInstructionsText(saved?.customInstructions?.text ?? '')
    setAdvancedExpanded(saved?.customInstructions != null)
    setSelectedModelId(saved?.model ?? null)
    const custom = saved?.provider === 'custom' ? saved : null
    setBaseUrlDraft(custom?.baseUrl ?? '')
    setModelNameDraft(custom?.model ?? '')
  }

  const handlePickModel = (key: string): void => {
    const saved = credentials[key]
    const entry = PROVIDER_ENTRIES.find(
      (item) =>
        item.id === saved?.provider ||
        item.id === key ||
        (item.supported &&
          item.kind === 'catalog' &&
          item.models.some((model) => credentialKey({ provider: item.id, model: model.id }) === key)),
    )
    if (!entry) return
    cancelPendingAction()
    setValidation({ kind: 'idle' })
    setComingSoon(entry.supported ? null : entry)
    setSelectedProvider(entry.supported ? entry.id : null)
    if (!entry.supported) return

    if (saved?.provider === entry.id) {
      restoreFromCredential(saved)
      return
    }
    restoreFromCredential(null)
    if (entry.kind === 'custom') {
      setBaseUrlDraft(entry.defaults.baseUrl)
      setModelNameDraft(entry.defaults.model)
      setSelectedModelId(entry.defaults.model)
    } else {
      setSelectedModelId(
        entry.models.find((m) => credentialKey({ provider: entry.id, model: m.id }) === key)?.id ?? null,
      )
    }
  }

  const handleKeyChange = (value: string): void => {
    cancelPendingAction()
    setApiKeyDraft(value)
    setValidation({ kind: 'idle' })
  }

  const handleBaseUrlChange = (value: string): void => {
    cancelPendingAction()
    setApiKeyDraft('')
    setBaseUrlDraft(value)
    setValidation({ kind: 'idle' })
  }

  const handleModelNameChange = (value: string): void => {
    cancelPendingAction()
    setModelNameDraft(value)
    setSelectedModelId(value.trim() === '' ? null : value.trim())
    setValidation({ kind: 'idle' })
  }

  const handleCancel = (): void => {
    cancelPendingAction()
    onClose()
  }

  const providerSpec = selectedProvider === null ? null : findProvider(selectedProvider)
  const providerLabel = providerSpec === null ? '' : t(providerSpec.labelKey)
  const isCustomProvider = providerSpec?.kind === 'custom'
  const trimmedBaseUrl = baseUrlDraft.trim()
  const trimmedModelName = modelNameDraft.trim()
  const canApply = ((): boolean => {
    if (selectedProvider === null || isValidating) {
      return false
    }
    if (isCustomProvider) {
      // Local setups (Ollama, LM Studio) don't require a key, so the custom
      // branch only needs URL + model name. Hosted OpenAI-compatible gateways
      // that DO require auth will surface the 401 through the probe.
      return trimmedBaseUrl !== '' && trimmedModelName !== ''
    }
    return selectedModelId !== null && apiKeyDraft.trim() !== ''
  })()

  const buildConfigToApply = (trimmedKey: string): ByokConfig | null => {
    if (selectedProvider === null) {
      return null
    }
    if (selectedProvider === 'custom') {
      if (trimmedBaseUrl === '' || trimmedModelName === '') {
        return null
      }
      return {
        provider: 'custom',
        model: trimmedModelName,
        apiKey: trimmedKey,
        baseUrl: trimmedBaseUrl,
        customInstructions: customInstructionsDraft,
      }
    }
    if (selectedModelId === null || trimmedKey === '') {
      return null
    }
    return {
      provider: selectedProvider,
      model: selectedModelId,
      apiKey: trimmedKey,
      customInstructions: customInstructionsDraft,
    }
  }

  // True when the only difference between the current draft and the active
  // credential is `customInstructions`. The API key has already been
  // validated (it is currently driving chat), so re-probing serves no
  // purpose and a transient probe failure would silently drop the new
  // instructions. Bypass the probe in that case.
  //
  // Identity is checked via `credentialKey(activeConfig)` so switching to a
  // DIFFERENT saved credential that happens to share an API key string
  // (e.g. one Anthropic key used for both Haiku and Sonnet) still runs the
  // probe — otherwise a stale or unavailable model would activate silently.
  const isInstructionsOnlyUpdate = ((): boolean => {
    if (activeConfig === null) {
      return false
    }
    if (draftCredentialKey !== credentialKey(activeConfig)) {
      return false
    }
    if (activeConfig.provider === 'custom') {
      return (
        modelNameDraft.trim() === activeConfig.model &&
        baseUrlDraft.trim() === activeConfig.baseUrl &&
        apiKeyDraft.trim() === activeConfig.apiKey
      )
    }
    return selectedModelId === activeConfig.model && apiKeyDraft.trim() === activeConfig.apiKey
  })()

  const handleApply = async (): Promise<void> => {
    const trimmedKey = apiKeyDraft.trim()
    const pending = buildConfigToApply(trimmedKey)
    if (pending === null) {
      return
    }
    cancelPendingAction()
    if (isInstructionsOnlyUpdate) {
      // Skip the probe: only customInstructions changed against an already
      // validated credential. Save directly so a probe-time network
      // blip can't drop the user's edit.
      setValidation({ kind: 'idle' })
      await commit(onApply(pending))
      return
    }
    const controller = new AbortController()
    pendingActionRef.current = controller
    setValidation({ kind: 'validating' })
    // Validation always runs. even for the custom + empty-key case. The
    // probe catches bad URLs / wrong model names before the user commits;
    // for local servers that ignore auth, the key fallback in the transport
    // keeps the Bearer header well-formed so the probe goes through.
    const result = await validateApiKey({ config: pending, signal: controller.signal })
    if (controller.signal.aborted) {
      return
    }
    pendingActionRef.current = null
    if (!result.ok) {
      setValidation({ kind: 'error', reason: result.kind })
      return
    }
    setValidation({ kind: 'idle' })
    await commit(onApply(pending))
  }

  // Keep the speech draft in the picker when rotation moves the controls into a portal.
  const speechPanel = useSttProviderPanel({
    activeStt: sttActive,
    credentials: sttCredentials,
    onApply: (config) => void commit(onApplyStt(config)),
    onForget: (key, reset) => void commit(onForgetStt(key), reset),
  })
  const controls = (
    <fieldset disabled={storage === 'pending'} className="min-w-0">
      {children}
      <div className="flex items-start justify-between gap-4">
        <h2 id="model-picker-title" className="text-lg font-semibold text-slate-900">
          {t(inline ? 'mobile.configureAI' : 'chat.modelPicker.title')}
        </h2>
        {inline ? null : <ModalCloseButton onClose={handleCancel} />}
      </div>

      <div
        className="mt-1 lg:mt-4 flex gap-1 border-b border-slate-200"
        role="tablist"
        aria-label={t('chat.modelPicker.title')}
      >
        {(['chat', 'speech-to-text'] as const).map((tabId) => {
          const selected = tab === tabId
          const other: ModelTab = tabId === 'chat' ? 'speech-to-text' : 'chat'
          return (
            <button
              key={tabId}
              type="button"
              role="tab"
              id={`model-tab-${tabId}`}
              aria-controls={`model-tabpanel-${tabId}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onTabChange(tabId)}
              onKeyDown={(event) => {
                const target =
                  event.key === 'ArrowRight' ||
                  event.key === 'ArrowLeft' ||
                  event.key === 'ArrowDown' ||
                  event.key === 'ArrowUp'
                    ? other
                    : event.key === 'Home'
                      ? 'chat'
                      : event.key === 'End'
                        ? 'speech-to-text'
                        : null
                if (target !== null) {
                  event.preventDefault()
                  onTabChange(target)
                  document.getElementById(`model-tab-${target}`)?.focus()
                }
              }}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition ${selected ? 'border-sky-600 text-sky-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            >
              {tabId === 'chat' ? t('chat.modelPicker.tabChat') : t('chat.modelPicker.tabSpeechToText')}
            </button>
          )
        })}
      </div>

      <div className="mt-3 lg:mt-4 space-y-4 text-sm text-slate-700">
        {tab === 'speech-to-text' ? (
          <section
            role="tabpanel"
            id="model-tabpanel-speech-to-text"
            aria-labelledby="model-tab-speech-to-text"
            className="space-y-3 lg:space-y-4"
          >
            <CurrentlyUsedCard
              sectionTitle={t('chat.modelPicker.currentlyUsedSectionTitle')}
              current={pickSttCurrentlyUsed({ sttActive, demoGate })}
              notSetLabel={t('chat.modelPicker.currentlyUsedNotSet')}
              demoBadgeLabel={t('chat.modelPicker.demoRateLimitedBadge')}
            />
            {speechPanel}
          </section>
        ) : (
          <div
            role="tabpanel"
            id="model-tabpanel-chat"
            aria-labelledby="model-tab-chat"
            className="space-y-3 lg:space-y-4"
          >
            <CurrentlyUsedCard
              sectionTitle={t('chat.modelPicker.currentlyUsedSectionTitle')}
              current={pickCurrentlyUsed({ activeConfig, demoGate })}
              notSetLabel={t('chat.modelPicker.currentlyUsedNotSet')}
              demoBadgeLabel={t('chat.modelPicker.demoRateLimitedBadge')}
            />
            <section>
              <ModelSelect value={comingSoon?.id ?? draftCredentialKey} onChange={handlePickModel}>
                {PROVIDER_ENTRIES.map((entry) => {
                  const label = t(entry.labelKey)
                  if (!entry.supported || entry.kind === 'custom') {
                    return (
                      <option key={entry.id} value={entry.id}>
                        {label} ·{' '}
                        {t(entry.supported ? 'chat.modelPicker.privacyBadge' : 'chat.modelPicker.comingSoon')}
                      </option>
                    )
                  }
                  return (
                    <optgroup key={entry.id} label={label}>
                      {entry.models.map((model) => (
                        <option key={model.id} value={credentialKey({ provider: entry.id, model: model.id })}>
                          {model.label}
                          {model.recommended ? ` · ${t('chat.modelPicker.recommendedBadge')}` : ''}
                        </option>
                      ))}
                      {Object.values(credentials)
                        .filter(
                          (config) =>
                            config.provider === entry.id && !entry.models.some((m) => m.id === config.model),
                        )
                        .map((config) => (
                          <option key={config.model} value={credentialKey(config)}>
                            {config.model}
                          </option>
                        ))}
                    </optgroup>
                  )
                })}
              </ModelSelect>
              {comingSoon ? (
                <a
                  href={buildSimplepdfUrl({
                    locale,
                    path: '/contact',
                    query: {
                      message: t('chat.modelPicker.registerInterestMessage', {
                        provider: t(comingSoon.labelKey),
                      }),
                    },
                  })}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 block text-xs font-medium text-sky-600 hover:text-sky-700"
                >
                  {t('chat.modelPicker.registerInterest')}
                </a>
              ) : null}
              {providerSpec?.kind === 'catalog' ? (
                <div className="mt-2 space-y-2">
                  {selectedModelId !== null ? (
                    <LabeledField
                      label={null}
                      ariaLabel={t('chat.modelPicker.keyInputPlaceholder', { provider: providerLabel })}
                      type="password"
                      value={apiKeyDraft}
                      onChange={handleKeyChange}
                      placeholder={t('chat.modelPicker.keyInputPlaceholder', { provider: providerLabel })}
                      hint={null}
                      error={validation.kind === 'error' ? t(catalogErrorKey(validation.reason)) : null}
                      autoComplete="off"
                    />
                  ) : null}
                </div>
              ) : null}

              {providerSpec !== null && providerSpec.kind === 'custom' ? (
                <div className="mt-2 space-y-2 lg:mt-4 lg:space-y-3">
                  <LabeledField
                    id="custom-base-url"
                    label={t('chat.modelPicker.customBaseUrlLabel')}
                    ariaLabel={null}
                    type="url"
                    value={baseUrlDraft}
                    onChange={handleBaseUrlChange}
                    placeholder={providerSpec.defaults.baseUrl}
                    hint={t('chat.modelPicker.customBaseUrlHint')}
                    error={null}
                    autoComplete="off"
                    spellCheck={false}
                  />

                  <LabeledField
                    id="custom-model-name"
                    label={t('chat.modelPicker.customModelLabel')}
                    ariaLabel={null}
                    type="text"
                    value={modelNameDraft}
                    onChange={handleModelNameChange}
                    placeholder={providerSpec.defaults.model}
                    hint={null}
                    error={null}
                    autoComplete="off"
                    spellCheck={false}
                  />

                  <LabeledField
                    id="custom-api-key"
                    label={t('chat.modelPicker.customKeyLabel')}
                    ariaLabel={null}
                    type="password"
                    value={apiKeyDraft}
                    onChange={handleKeyChange}
                    placeholder={t('chat.modelPicker.customKeyPlaceholder')}
                    hint={t('chat.modelPicker.customKeyHint')}
                    error={validation.kind === 'error' ? t(customErrorKey(validation.reason)) : null}
                    autoComplete="off"
                  />
                </div>
              ) : null}

              {selectedProvider !== null ? (
                <div className="mt-3 lg:mt-4 rounded-md border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setAdvancedExpanded((value) => !value)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:text-sky-700"
                  >
                    <span className="flex items-center gap-2">
                      <Cog
                        className={`h-3.5 w-3.5 flex-none ${
                          customInstructionsDraft !== null ? 'text-sky-600' : 'text-slate-500'
                        }`}
                        aria-hidden
                      />
                      {advancedExpanded
                        ? t('chat.modelPicker.customInstructionsHide')
                        : t('chat.modelPicker.customInstructionsToggle')}
                    </span>
                    <span aria-hidden className="text-slate-400">
                      {advancedExpanded ? '−' : '+'}
                    </span>
                  </button>
                  {advancedExpanded ? (
                    <div className="space-y-3 border-t border-slate-100 px-3 py-3">
                      <div className="space-y-1.5">
                        {(['append', 'replace'] as const).map((mode) => (
                          <label
                            key={mode}
                            className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 px-2.5 py-2 text-xs hover:border-sky-600"
                          >
                            <input
                              type="radio"
                              name="custom-instructions-mode"
                              value={mode}
                              checked={customInstructionsMode === mode}
                              onChange={() => handleModeChange(mode)}
                              className="mt-0.5"
                            />
                            <span>
                              <span className="font-medium text-slate-900">
                                {t(
                                  `chat.modelPicker.customInstructionsMode${mode === 'append' ? 'Append' : 'Replace'}`,
                                )}
                              </span>
                              <span className="mt-0.5 block text-[11px] text-slate-500">
                                {t(
                                  `chat.modelPicker.customInstructionsMode${mode === 'append' ? 'Append' : 'Replace'}Description`,
                                )}
                              </span>
                            </span>
                          </label>
                        ))}
                      </div>
                      <textarea
                        value={customInstructionsText}
                        onChange={(event) => handleInstructionsTextChange(event.target.value)}
                        placeholder={t(
                          customInstructionsMode === 'append'
                            ? 'chat.modelPicker.customInstructionsPlaceholderAppend'
                            : 'chat.modelPicker.customInstructionsPlaceholderReplace',
                        )}
                        rows={customInstructionsMode === 'replace' ? 8 : 5}
                        className="block w-full resize-y rounded-md border border-slate-200 p-2 text-xs text-slate-700 focus:border-sky-600 focus:outline-none"
                      />
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <button
                          type="button"
                          onClick={() => setDefaultPromptOpen(true)}
                          className="text-sky-600 hover:text-sky-700"
                        >
                          {t('chat.modelPicker.customInstructionsViewDefault')}
                        </button>
                        <span>
                          {t('chat.modelPicker.customInstructionsCharCount', {
                            count: customInstructionsText.length,
                            max: CUSTOM_INSTRUCTIONS_MAX_CHARS,
                          })}
                        </span>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>

            {selectedProvider !== null ? (
              <>
                {sessionOnly ? (
                  <p className="text-xs text-slate-600">{t('chat.modelPicker.sessionOnly')}</p>
                ) : (
                  <StoredOnDeviceNote />
                )}
                <ModalFooterActions
                  showForget={isUpdatingExisting}
                  forgetLabel={t('chat.modelPicker.forgetKey')}
                  onForget={handleForget}
                  primaryLabel={
                    isValidating
                      ? t('chat.modelPicker.validatingButton')
                      : isUpdatingExisting
                        ? t('chat.modelPicker.updateConfigButton')
                        : t('chat.modelPicker.applyButton')
                  }
                  primaryDisabled={!canApply}
                  onPrimary={() => {
                    void handleApply()
                  }}
                />
              </>
            ) : null}
          </div>
        )}
      </div>
      {storage === 'failed' ? (
        <p role="alert" className="mt-2 text-sm text-rose-700">
          {t('chat.modelPicker.storageError')}
        </p>
      ) : null}
    </fieldset>
  )
  return (
    <>
      {inline ? (
        <section className="pt-3 wrap-anywhere">{controls}</section>
      ) : (
        <Modal
          open
          onClose={handleCancel}
          labelledBy="model-picker-title"
          containerClassName="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg bg-white p-6 shadow-xl"
        >
          {controls}
        </Modal>
      )}
      {/* Reopen above the new dialog when rotation moves Settings into a modal. */}
      <DefaultPromptModal
        key={inline ? 'inline' : 'dialog'}
        open={defaultPromptOpen}
        onClose={() => setDefaultPromptOpen(false)}
        prompt={getDefaultSystemPrompt({ action: FINALISATION_ACTION, mode: chatMode })}
      />
    </>
  )
}
