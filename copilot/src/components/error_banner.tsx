import { ChevronDown, Info } from 'lucide-react'
import type { ReactElement } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { classifyError, getErrorDisplayMessage, type KnownErrorKind } from '../lib/error-classifier'
import { SocialShare } from './demo/social_share'

type ErrorBannerProps = {
  error: Error
  onSwitchModel: () => void
  // When non-null the consumer has a model ready to pick up the
  // conversation on — typically a BYOK key the user just wired, or a share
  // switch. Both rate-limit and authentication banners are stale in that
  // state (the next turn will run on the new model), so both swap to the
  // "You're now using <model>" + Resume panel. If the new model's key is
  // still bad, the resume turn produces a fresh error and the proper
  // banner re-appears within one round-trip — self-healing.
  resumeModelLabel: string | null
  onResume: () => void
}

// Each branch has its own visual treatment (amber for the rate-limit demo
// nudge, rose for every other failure, emerald for the resolution state
// when a new model is wired up). A switch on the classifier output keeps
// the exhaustiveness guard at the default arm.
export const ErrorBanner = ({
  error,
  onSwitchModel,
  resumeModelLabel,
  onResume,
}: ErrorBannerProps): ReactElement => {
  const { t } = useTranslation()
  const kind = classifyError(error)
  switch (kind) {
    case 'authentication':
      if (resumeModelLabel !== null) {
        return <ResumePanel modelLabel={resumeModelLabel} onResume={onResume} />
      }
      return <AuthPanel onSwitchModel={onSwitchModel} />
    case 'demo_rate_limited':
      if (resumeModelLabel !== null) {
        return <ResumePanel modelLabel={resumeModelLabel} onResume={onResume} />
      }
      return <RateLimitPanel onSwitchModel={onSwitchModel} />
    case 'service_unavailable':
      return <ServiceUnavailablePanel onSwitchModel={onSwitchModel} />
    case 'unreadable_reply':
    case 'server':
    case null:
      return (
        <div role="alert">
          <details className="group text-sm text-rose-700">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
              <Info size={16} className="shrink-0" aria-hidden="true" />
              {t('chat.errorServerTitle')}
              <ChevronDown size={16} className="shrink-0 group-open:rotate-180" aria-hidden="true" />
            </summary>
            <p className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-slate-100 px-3 py-2 leading-relaxed wrap-anywhere text-slate-900">
              {kind === 'unreadable_reply'
                ? t('chat.errorUnreadableReply')
                : getErrorDisplayMessage(error) || t('chat.errorUnreadableReply')}
            </p>
          </details>
        </div>
      )
    default:
      return kind satisfies never
  }
}

// Infra-level errors where `error.message` is the upstream's HTML response
// body (DO 503 page, generic load-balancer 5xx, etc.). The payload has no
// useful content, so we show "Something went wrong" + a clean explanation
// + the BYOK escape hatch (switching to your own AI bypasses our server
// entirely, so a DO outage is recoverable without waiting for it to clear).
const ServiceUnavailablePanel = ({ onSwitchModel }: SwitchModelProps): ReactElement => {
  const { t } = useTranslation()
  return (
    <div className="rounded border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
      <div className="font-medium">{t('chat.errorServerTitle')}</div>
      <p className="mt-1 leading-relaxed">
        <Trans
          i18nKey="chat.errorServiceUnavailableBody"
          components={{
            switchModel: (
              <button
                type="button"
                onClick={onSwitchModel}
                className="font-medium underline underline-offset-2 hover:text-rose-900"
              />
            ),
          }}
        />
      </p>
    </div>
  )
}

type SwitchModelProps = { onSwitchModel: () => void }

const AuthPanel = ({ onSwitchModel }: SwitchModelProps): ReactElement => {
  const { t } = useTranslation()
  return (
    <div className="rounded border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
      <div className="font-medium">{t('chat.errorAuthTitle')}</div>
      <div className="mt-1">
        <Trans
          i18nKey="chat.errorAuthBody"
          components={{
            switchModel: (
              <button
                type="button"
                onClick={onSwitchModel}
                className="font-medium underline underline-offset-2 hover:text-rose-900"
              />
            ),
          }}
        />
      </div>
    </div>
  )
}

type ResumePanelProps = {
  modelLabel: string
  onResume: () => void
}

// Shown when a fresh model has been wired up (BYOK key set, or share
// switched) while an error banner was still visible. Emerald treatment
// signals that the block is lifted; the Resume CTA dismisses the stale
// error and fires a continuation turn on the new model.
const ResumePanel = ({ modelLabel, onResume }: ResumePanelProps): ReactElement => {
  const { t } = useTranslation()
  return (
    <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
      <div className="font-medium">{t('chat.errorByokActivatedTitle', { model: modelLabel })}</div>
      <button
        type="button"
        onClick={onResume}
        className="mt-2 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
      >
        {t('chat.errorByokActivatedButton')}
      </button>
    </div>
  )
}

// Exported so the voice flow can surface the SAME demo-limit + share entry in
// the chat when transcription hits the shared demo rate-limit bucket (P070-03).
export const RateLimitPanel = ({ onSwitchModel }: SwitchModelProps): ReactElement => {
  const { t } = useTranslation()
  return (
    <div className="rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      <div className="text-sm font-semibold">{t('chat.errorRateLimitedTitle')}</div>
      <p className="mt-2 leading-relaxed">{t('chat.errorRateLimitedBodyThanks')}</p>
      <p className="mt-1 leading-relaxed">{t('chat.errorRateLimitedBodyCta')}</p>
      <div className="mt-3">
        <button
          type="button"
          onClick={onSwitchModel}
          className="inline-flex h-8 items-center rounded-md bg-amber-900 px-3 text-sm font-medium text-amber-50 transition hover:bg-amber-950"
        >
          {t('chat.errorRateLimitedCtaButton')}
        </button>
      </div>
      <div className="mt-4 border-t border-amber-200 pt-3">
        <p className="leading-relaxed">{t('chat.shareHero')}</p>
        <div className="mt-2">
          <SocialShare />
        </div>
      </div>
    </div>
  )
}

// Re-export the classifier kind for callers that need to type-check against
// the panels' decision surface.
export type { KnownErrorKind }
