import { type ReactElement, useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  type ByokSttConfig,
  type CredentialKey,
  type CustomSttUrlErrorCode,
  sttCredentialKey,
  TRANSCRIPTION_MODEL,
  validateCustomSttUrl,
} from '../../lib/byok'
import { LabeledField } from '../ui/labeled_field'
import { ModalFooterActions } from './modal_footer_actions'
import { customEndpointChoice } from './model_group'
import { ModelSelect } from './model_select'
import { StoredOnDeviceNote } from './stored_on_device_note'

const customUrlErrorKey = (code: CustomSttUrlErrorCode): string => {
  switch (code) {
    case 'invalid_url':
      return 'chat.modelPicker.stt.urlInvalid'
    case 'unsupported_scheme':
      return 'chat.modelPicker.stt.urlScheme'
    case 'http_requires_loopback':
      return 'chat.modelPicker.stt.urlLoopback'
    case 'embedded_credentials':
      return 'chat.modelPicker.stt.urlCredentials'
    case 'has_query':
    case 'has_fragment':
      return 'chat.modelPicker.stt.urlExtras'
    default:
      code satisfies never
      return 'chat.modelPicker.stt.urlInvalid'
  }
}

export const useSttProviderPanel = ({
  activeStt,
  credentials,
  onApply,
  onForget,
}: {
  activeStt: ByokSttConfig | null
  onApply: (config: ByokSttConfig) => void
  credentials: Record<CredentialKey, ByokSttConfig>
  onForget: (key: CredentialKey, reset: () => void) => void
}) => {
  const { t } = useTranslation()
  const [key, setKey] = useState(activeStt ? sttCredentialKey(activeStt) : null)
  const currentKey = sttCredentialKey({ provider: 'openai', model: TRANSCRIPTION_MODEL.id })
  const provider = key === null ? null : key === 'custom' ? 'custom' : 'openai'
  const selected = key === null ? undefined : credentials[key]
  const selectedGroup = ((): string | null => {
    switch (provider) {
      case 'openai':
        return currentKey
      case 'custom':
      case null:
        return provider
      default:
        return provider satisfies never
    }
  })()
  const openaiModel = selected?.model ?? TRANSCRIPTION_MODEL.id
  const [customModel, setCustomModel] = useState(activeStt?.provider === 'custom' ? activeStt.model : '')
  const [baseUrl, setBaseUrl] = useState(activeStt?.provider === 'custom' ? activeStt.baseUrl : '')
  const [apiKey, setApiKey] = useState(activeStt?.apiKey ?? '')
  const [urlError, setUrlError] = useState<CustomSttUrlErrorCode | null>(null)

  const handleSelectModel = useCallback(
    (key: string | null): void => {
      const saved = key === null ? undefined : credentials[key]
      setKey(key)
      setUrlError(null)
      setApiKey(saved?.apiKey ?? '')
      setBaseUrl(saved?.provider === 'custom' ? saved.baseUrl : '')
      setCustomModel(saved?.provider === 'custom' ? saved.model : '')
    },
    [credentials],
  )
  const handleBaseUrlChange = useCallback((value: string) => {
    setApiKey('')
    setBaseUrl(value)
    setUrlError(null)
  }, [])

  const handleSave = useCallback(() => {
    if (provider === null) {
      return
    }
    switch (provider) {
      case 'openai':
        if (apiKey.trim() === '') {
          return
        }
        onApply({ provider: 'openai', model: openaiModel, apiKey: apiKey.trim() })
        return
      case 'custom': {
        const validated = validateCustomSttUrl(baseUrl)
        if (!validated.success) {
          setUrlError(validated.error.code)
          return
        }
        if (customModel.trim() === '') {
          return
        }
        setUrlError(null)
        onApply({
          provider: 'custom',
          model: customModel.trim(),
          apiKey: apiKey.trim(),
          baseUrl: validated.data.baseUrl,
        })
        return
      }
      default:
        provider satisfies never
    }
  }, [provider, apiKey, openaiModel, baseUrl, customModel, onApply])

  const saveDisabled = ((): boolean => {
    if (provider === null) {
      return true
    }
    switch (provider) {
      case 'openai':
        return apiKey.trim() === ''
      case 'custom':
        return baseUrl.trim() === '' || customModel.trim() === ''
      default:
        provider satisfies never
        return true
    }
  })()

  return (
    <section className="space-y-3">
      <ModelSelect
        groups={[
          {
            kind: 'provider',
            key: currentKey,
            label: t('chat.modelPicker.providerOpenai'),
            models: [
              { key: currentKey, label: TRANSCRIPTION_MODEL.label, recommended: false },
              ...Object.entries(credentials)
                .filter(([id, config]) => id !== currentKey && config.provider === 'openai')
                .map(([id, config]) => ({ key: id, label: config.model, recommended: false })),
            ],
          },
          customEndpointChoice({
            key: 'custom',
            label: t('chat.modelPicker.providerCustom'),
            badgeLabel: t('chat.modelPicker.privacyBadge'),
          }),
        ]}
        selectedGroup={selectedGroup}
        value={key}
        intro={t('chat.modelPicker.stt.intro')}
        onChange={handleSelectModel}
      />
      {((): ReactElement | null => {
        if (provider === null) {
          return null
        }
        switch (provider) {
          case 'openai':
            return (
              <LabeledField
                label={null}
                ariaLabel={t('chat.modelPicker.keyInputPlaceholder', {
                  provider: t('chat.modelPicker.providerOpenai'),
                })}
                type="password"
                value={apiKey}
                onChange={setApiKey}
                placeholder={t('chat.modelPicker.keyInputPlaceholder', {
                  provider: t('chat.modelPicker.providerOpenai'),
                })}
                hint={null}
                error={null}
                autoComplete="off"
              />
            )
          case 'custom':
            return (
              <div className="space-y-3">
                <LabeledField
                  id="stt-base-url"
                  label={t('chat.modelPicker.customBaseUrlLabel')}
                  ariaLabel={null}
                  type="url"
                  value={baseUrl}
                  onChange={handleBaseUrlChange}
                  placeholder="https://host/v1"
                  hint={t('chat.modelPicker.customBaseUrlHint')}
                  error={urlError !== null ? t(customUrlErrorKey(urlError)) : null}
                  autoComplete="off"
                  spellCheck={false}
                />
                <LabeledField
                  id="stt-model"
                  label={t('chat.modelPicker.customModelLabel')}
                  ariaLabel={null}
                  type="text"
                  value={customModel}
                  onChange={setCustomModel}
                  placeholder={TRANSCRIPTION_MODEL.id}
                  hint={null}
                  error={null}
                  spellCheck={false}
                />
                <LabeledField
                  id="stt-api-key"
                  label={t('chat.modelPicker.customKeyLabel')}
                  ariaLabel={null}
                  type="password"
                  value={apiKey}
                  onChange={setApiKey}
                  placeholder={t('chat.modelPicker.customKeyPlaceholder')}
                  hint={t('chat.modelPicker.customKeyHint')}
                  error={null}
                  autoComplete="off"
                />
              </div>
            )
          default:
            provider satisfies never
            return null
        }
      })()}

      {provider !== null ? (
        <>
          <StoredOnDeviceNote />
          <ModalFooterActions
            showForget={selected !== undefined}
            forgetLabel={t('chat.modelPicker.forgetKey')}
            onForget={() => {
              if (key !== null) onForget(key, () => handleSelectModel(null))
            }}
            primaryLabel={t('chat.modelPicker.stt.save')}
            primaryDisabled={saveDisabled}
            onPrimary={handleSave}
          />
        </>
      ) : null}
    </section>
  )
}
