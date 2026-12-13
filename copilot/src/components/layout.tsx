import { getRouteApi } from '@tanstack/react-router'
import { ChatLines, ChatLinesSolid, Page, Settings } from 'iconoir-react'
import { LoaderCircle } from 'lucide-react'
import { type ReactNode, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { FormId } from '../lib/demo/forms'
import { buildSimplepdfUrl } from '../lib/simplepdf_url'
import { InfoModal } from './demo/info_modal'
import { CerfaDorModal } from './easter-eggs/cerfa_dor_modal'
import { isMobileLayout, subscribeToLayout } from './ui/mobile_layout'

const CERFA_DOR_LOGO_URL = 'https://cdn.simplepdf.com/simple-pdf/assets/form-copilot/cerfa-dor.jpeg'
const homeRoute = getRouteApi('/')

export type ChatNotice = 'building' | 'info' | 'error' | null
export type MobileTab = 'chat' | 'pdf' | 'settings'

type LayoutProps = {
  locale: string
  editor: ReactNode
  chat: ReactNode
  notice: ChatNotice
  tab: MobileTab
  onTabChange: (tab: MobileTab) => void
}

export const Layout = ({ locale, editor, chat, tab, notice, onTabChange }: LayoutProps) => {
  const { t } = useTranslation()
  const mobile = useSyncExternalStore(subscribeToLayout, isMobileLayout, () => false)
  const tabClass =
    'flex h-11 w-16 items-center justify-center rounded-full text-slate-500 aria-pressed:bg-slate-100 aria-pressed:text-sky-600'
  const ChatIcon = tab === 'chat' ? ChatLinesSolid : ChatLines
  return (
    <div className="flex h-dvh flex-col bg-slate-50 lg:h-screen">
      <Header locale={locale} />
      <main className="workspace min-h-0 flex-1 lg:flex lg:gap-4 lg:p-4" data-tab={tab}>
        {/* A hidden iframe cannot finish rendering a new PDF. Leave it painted
            behind Chat and remove it from navigation. */}
        <section
          id="pdf"
          inert={mobile && tab !== 'pdf'}
          className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white lg:rounded-lg lg:border lg:border-slate-200 lg:shadow-sm"
        >
          {editor}
        </section>
        <aside
          id="chat"
          className="flex flex-col overflow-hidden bg-white lg:w-[380px] lg:min-w-[296px] lg:rounded-lg lg:border lg:border-slate-200 lg:shadow-sm"
        >
          {chat}
        </aside>
      </main>
      <div className="mobile-tabs flex shrink-0 justify-center gap-4 bg-white py-1 pb-[max(0.375rem,env(safe-area-inset-bottom))] lg:hidden">
        <button
          type="button"
          className={tabClass}
          aria-label="PDF"
          aria-pressed={tab === 'pdf'}
          aria-controls="pdf"
          onClick={() => onTabChange('pdf')}
        >
          <Page width={24} height={24} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`relative ${tabClass}`}
          aria-describedby={notice ? 'chat-notice' : undefined}
          aria-label={t('chat.modelPicker.tabChat')}
          aria-pressed={tab === 'chat'}
          aria-controls="chat"
          onClick={() => onTabChange('chat')}
        >
          <ChatIcon width={24} height={24} aria-hidden="true" />
          {notice ? (
            <span
              id="chat-notice"
              role="status"
              className={`absolute top-1 right-3 grid size-4 place-items-center rounded-full text-[11px] font-bold text-white ring-2 ring-white ${notice === 'error' ? 'bg-rose-700' : 'bg-sky-600'}`}
            >
              {notice === 'building' ? (
                <LoaderCircle
                  size={12}
                  strokeWidth={3}
                  className="motion-safe:animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <span aria-hidden>{notice === 'error' ? '!' : 'i'}</span>
              )}
              <span className="sr-only">
                {t(
                  notice === 'building'
                    ? 'toolInvocation.names.buildPdf'
                    : notice === 'error'
                      ? 'toolInvocation.states.output-error'
                      : 'chat.newReply',
                )}
              </span>
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className={tabClass}
          aria-label={t('mobile.settings')}
          aria-pressed={tab === 'settings'}
          aria-controls="settings"
          onClick={() => onTabChange('settings')}
        >
          <Settings width={24} height={24} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

type HeaderProps = {
  locale: string
}

const Header = ({ locale }: HeaderProps) => {
  const { t } = useTranslation()
  const navigate = homeRoute.useNavigate()
  const search = homeRoute.useSearch()
  const isInfoOpen = search.show === 'info'
  const isFrench = locale === 'fr'
  // The Cerfa d'Or easter egg is French-only. Honour ?show=cerfa_dor only
  // when the user is on the FR locale so the URL param is a no-op elsewhere.
  const isCerfaDorOpen = isFrench && search.show === 'cerfa_dor'

  const openInfoModal = (): void => {
    void navigate({
      search: (prev) => ({ ...prev, show: 'info' }),
    })
  }

  const openCerfaDorModal = (): void => {
    void navigate({
      search: (prev) => ({ ...prev, show: 'cerfa_dor' }),
    })
  }

  const closeModal = (): void => {
    void navigate({
      search: ({ show: _omit, ...rest }) => rest,
    })
  }

  // Use-case modal cards always showcase US English forms, so clicking one
  // both sets the form AND flips the UI locale to EN. Keeping the locale
  // unchanged would land the user on a W-9 (or I-9) with, say, a Dutch UI,
  // which is inconsistent with the card copy and the form content.
  const switchToUseCaseForm = (next: FormId): void => {
    void navigate({
      search: (prev) => ({ ...prev, form: next, lang: 'en' }),
    })
  }

  const helpClass =
    'size-5 flex-none items-center justify-center rounded-full border border-white/40 text-[11px] font-semibold text-white/80 transition hover:border-white hover:text-white'
  const brandHref = buildSimplepdfUrl({ locale, query: { s: 'copilot' } })
  return (
    <header className="flex min-h-14 items-center justify-between gap-3 bg-sky-700 px-3 py-1.5 lg:gap-4 lg:px-6 lg:py-3">
      <div className="flex max-lg:flex-1 max-lg:justify-between min-w-0 items-center gap-2 md:gap-3">
        <a
          href={brandHref}
          target="_blank"
          rel="noreferrer"
          className="flex min-w-0 items-center gap-1.5 rounded text-white hover:opacity-80"
        >
          <img
            src="https://cdn.simplepdf.com/simple-pdf/assets/common/logo-white.png"
            alt=""
            aria-hidden="true"
            className="h-[34px] w-[34px] flex-none"
          />
          <span className="text-sm font-semibold lg:hidden">{t('chat.heading')}</span>
          <span className="max-lg:hidden truncate text-lg font-semibold">{t('header.brand')}</span>
        </a>
        <span className="mt-0.5 hidden text-sm font-medium text-white lg:inline">{t('header.tagline')}</span>
        <a
          href="https://simplepdf.us/ai"
          target="_blank"
          rel="noreferrer"
          aria-label={t('header.whatIsThisDemo')}
          className={`relative flex after:absolute after:size-11 lg:hidden ${helpClass}`}
        >
          ?
        </a>
        <button
          type="button"
          onClick={openInfoModal}
          aria-label={t('header.whatIsThisDemo')}
          className={`hidden lg:flex ${helpClass}`}
        >
          ?
        </button>
      </div>
      <div className="hidden min-w-0 items-center gap-3 text-xs lg:flex">
        <div className="flex min-w-0 items-center gap-2">
          {isFrench ? (
            <button
              type="button"
              onClick={openCerfaDorModal}
              aria-label={t('cerfaDor.buttonAria')}
              title={t('cerfaDor.buttonTitle')}
              className="hidden h-9 w-9 flex-none lg:flex items-center justify-center rounded-lg border border-amber-200 bg-amber-50/60 p-0.5 transition-all hover:border-amber-400 hover:shadow-sm"
            >
              <img
                src={CERFA_DOR_LOGO_URL}
                alt=""
                aria-hidden="true"
                className="h-full w-full rounded-md object-cover"
              />
            </button>
          ) : null}
        </div>
        <a
          href={brandHref}
          target="_blank"
          rel="noreferrer"
          className="hidden text-white/70 hover:text-white lg:inline"
        >
          {t('header.poweredBy')}
        </a>
      </div>
      <InfoModal
        open={isInfoOpen}
        onClose={closeModal}
        onSelectUseCaseForm={switchToUseCaseForm}
        locale={locale}
      />
      {isFrench ? <CerfaDorModal open={isCerfaDorOpen} onClose={closeModal} /> : null}
    </header>
  )
}
