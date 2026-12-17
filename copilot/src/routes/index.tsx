import { createEmbed, type EditorEvent } from '@simplepdf/embed'
import { type EmbedDocument, EmbedPDF, useEmbed } from '@simplepdf/react-embed-pdf'
import { useEmbedTools } from '@simplepdf/react-embed-pdf/ai-sdk'
import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader, getRequestUrl } from '@tanstack/react-start/server'
import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { ChatPane } from '../components/chat/chat_pane'
import { WelcomeModal } from '../components/demo/welcome_modal'
import { type ChatNotice, Layout, type MobileTab } from '../components/layout'
import {
  DEFAULT_FORM_ID,
  type FormId,
  getChatMode,
  getDefaultFormIdForLocale,
  getFormsForLocale,
  isFormId,
} from '../lib/demo/forms'
import { i18n, i18nReady, matchLocaleFromAcceptLanguage } from '../lib/i18n'
import { DEFAULT_LANGUAGE_CODE, isLanguageCode } from '../lib/languages'
import { bridgeLogger } from '../lib/monitoring'
import {
  type DemoGate,
  readDemoGate,
  readWelcomeDismissed,
  writeWelcomeDismissedCookie,
} from '../server/demo/loader_helpers'

export type { DemoGate }

// Trim incoming env strings, treat empty as missing. Outputs `string | undefined`.
const TrimmedOptionalString = z.preprocess((val) => {
  if (typeof val !== 'string') {
    return undefined
  }
  const trimmed = val.trim()
  return trimmed === '' ? undefined : trimmed
}, z.string().min(1).optional())

// The company identifier is the only required env var. A missing value MUST
// fail loudly at startup instead of silently pointing at production SimplePDF
// with the demo's shared identifier (which would either succeed and bill the
// demo workspace, or fail at iframe-load time with a confusing whitelist
// error). Base domain is optional with a default of https://simplepdf.com;
// override it to point at a different SimplePDF domain.
const ClientEnvSchema = z.object({
  VITE_SIMPLEPDF_COMPANY_IDENTIFIER: z.preprocess(
    (val) => (typeof val === 'string' ? val.trim() : val),
    z.string().min(1, 'VITE_SIMPLEPDF_COMPANY_IDENTIFIER is required (see .env.example)'),
  ),
  VITE_SIMPLEPDF_BASE_DOMAIN: TrimmedOptionalString.pipe(z.url().optional()),
})

const DEFAULT_BASE_DOMAIN = 'https://simplepdf.com'

const clientEnv = ((): z.infer<typeof ClientEnvSchema> => {
  const result = ClientEnvSchema.safeParse({
    VITE_SIMPLEPDF_COMPANY_IDENTIFIER: import.meta.env.VITE_SIMPLEPDF_COMPANY_IDENTIFIER,
    VITE_SIMPLEPDF_BASE_DOMAIN: import.meta.env.VITE_SIMPLEPDF_BASE_DOMAIN,
  })
  if (!result.success) {
    throw new Error(`Client env invalid:\n${z.prettifyError(result.error)}`)
  }
  return result.data
})()

const COMPANY_IDENTIFIER = clientEnv.VITE_SIMPLEPDF_COMPANY_IDENTIFIER
const BASE_DOMAIN = new URL(clientEnv.VITE_SIMPLEPDF_BASE_DOMAIN ?? DEFAULT_BASE_DOMAIN).host
// Existing iframes must match the SDK's buildEditorDomain (embed/src/mount.ts).
// The SDK exposes createEmbed but keeps its origin builder private.
const EDITOR_PROTOCOL = BASE_DOMAIN.includes('.nil') || BASE_DOMAIN.includes('localhost') ? 'http' : 'https'
const EDITOR_ORIGIN = `${EDITOR_PROTOCOL}://${COMPANY_IDENTIFIER}.${BASE_DOMAIN}`

// Tuple-derived union so adding / removing a value updates the type, the
// runtime check, and the URL contract in lockstep. No `as` casts needed at
// the membership check (the predicate uses `.some` over the typed tuple).
const SHOW_PARAMS = ['info', 'model', 'share', 'cerfa_dor'] as const
export type ShowParam = (typeof SHOW_PARAMS)[number]

const isShowParam = (value: unknown): value is ShowParam =>
  typeof value === 'string' && SHOW_PARAMS.some((candidate) => candidate === value)

// Sub-selection inside the `?show=model` picker. Absent / invalid normalizes
// to 'chat' at read time (the modal defaults to the Chat tab).
const MODEL_TABS = ['chat', 'speech-to-text'] as const
export type ModelTab = (typeof MODEL_TABS)[number]

const isModelTab = (value: unknown): value is ModelTab =>
  typeof value === 'string' && MODEL_TABS.some((candidate) => candidate === value)

// A `?url=` becomes the `<EmbedPDF>` document. A SimplePDF documents URL on the
// editor's own base-domain family is navigated to DIRECTLY by the embed core, so
// its origin becomes the iframe origin AND the postMessage bridge target — it must
// therefore be a valid document URL on that family (e.g. any `*.simplepdf.com`
// tenant), such as
// https://demo.simplepdf.com/documents/c28f061b-1974-4251-ba7a-d08bedc3ef28?link=35fdf39e-2e06-4712-bb9d-f62d2f88ce50
// Rejecting everything else keeps a crafted `?url=javascript:...`, a relative
// path resolving against our own origin, or a third-party origin (which would
// be framed with our clipboard permissions and wired to the bridge) out of the
// iframe. The leading dot on the suffix check blocks look-alikes like
// `evilsimplepdf.com`.
const isEmbeddableUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || value === '') {
    return false
  }
  try {
    const { protocol, host } = new URL(value)
    if (protocol !== 'http:' && protocol !== 'https:') {
      return false
    }
    return host === BASE_DOMAIN || host.endsWith(`.${BASE_DOMAIN}`)
  } catch {
    return false
  }
}

type HomeSearch = {
  form: FormId
  lang: string
  show?: ShowParam
  tab?: ModelTab
  url?: string
}

// Server-side: detect the visitor's preferred locale when the URL doesn't
// carry an explicit `?lang=`. Returns null when the URL DID have a
// ?lang= (in which case the user's choice wins) or when the
// Accept-Language header has no overlap with the supported set.
const readPreferredLocaleWhenLangAbsent = createServerFn({ method: 'GET' }).handler(
  async (): Promise<string | null> => {
    const url = (() => {
      try {
        return getRequestUrl()
      } catch {
        return null
      }
    })()
    if (url?.searchParams.has('lang')) {
      return null
    }
    return matchLocaleFromAcceptLanguage(getRequestHeader('accept-language'))
  },
)

type HomeLoaderData = {
  demoGate: DemoGate
  welcomeDismissed: boolean
}

export const Route = createFileRoute('/')({
  component: Home,
  validateSearch: (raw: Record<string, unknown>): HomeSearch => {
    const lang = isLanguageCode(raw.lang) ? raw.lang : DEFAULT_LANGUAGE_CODE
    const url = isEmbeddableUrl(raw.url) ? raw.url : undefined
    // A `?url=` always loads a document, so it never pairs with the empty-editor
    // "Create a PDF" entry (whose prompt only builds new PDFs).
    const form = ((): FormId => {
      if (!isFormId(raw.form)) {
        return getDefaultFormIdForLocale(lang)
      }
      if (url === undefined) {
        return raw.form
      }
      const chatMode = getChatMode(raw.form)
      switch (chatMode) {
        case 'create':
          return getDefaultFormIdForLocale(lang)
        case 'fill':
          return raw.form
        default:
          chatMode satisfies never
          return raw.form
      }
    })()
    return {
      form,
      lang,
      ...(isShowParam(raw.show) ? { show: raw.show } : {}),
      ...(isModelTab(raw.tab) ? { tab: raw.tab } : {}),
      ...(url !== undefined ? { url } : {}),
    }
  },
  beforeLoad: async ({ search }) => {
    // Wait for i18next's init() Promise to resolve before the route renders.
    // Without this, the very first render (SSR pass + first client paint)
    // runs while init is still mid-microtask and t() returns raw key
    // strings — visible as a flash of "welcomeModal.getStarted" etc. in the
    // SSR'd welcome modal HTML.
    await i18nReady

    // Locale resolution: explicit ?lang= always wins. When absent, fall
    // back to the visitor's preferred locale (Accept-Language on the
    // server, navigator.languages on the client via readInitialLocale)
    // before defaulting to DEFAULT_UI_LOCALE. validateSearch normalises
    // search.lang to DEFAULT when ?lang= is missing, so we re-detect from
    // the request to know whether it was explicit.
    const preferredLocale = await ((): Promise<string | null> => {
      if (typeof window === 'undefined') {
        return readPreferredLocaleWhenLangAbsent()
      }
      // Client side: an explicit URL value takes precedence; otherwise
      // the i18n module's readInitialLocale already picked a
      // navigator-language match if available, so we trust i18n.language
      // as the detected value.
      const urlHasLang = new URLSearchParams(window.location.search).has('lang')
      return Promise.resolve(urlHasLang ? null : i18n.language)
    })()

    const targetLocale = preferredLocale ?? search.lang
    if (i18n.language !== targetLocale) {
      // Awaited so the route never renders with the previous language flashing
      // in before react-i18next has switched.
      await i18n.changeLanguage(targetLocale)
    }
  },
  loader: async (): Promise<HomeLoaderData> => {
    // Demo mode is read straight from server config (no `?share=` input).
    const [demoGate, welcomeDismissed] = await Promise.all([readDemoGate(), readWelcomeDismissed()])
    return { demoGate, welcomeDismissed }
  },
})

// Unsupported UI locales fall back to the editor’s English route.
const EDITOR_LOCALES = ['de', 'es', 'fr', 'it', 'nl', 'pt'] as const
const isEditorLocale = (value: string): value is (typeof EDITOR_LOCALES)[number] =>
  EDITOR_LOCALES.some((locale) => locale === value)

function Home() {
  const { form, lang, url, show } = Route.useSearch()
  const { demoGate, welcomeDismissed } = Route.useLoaderData()
  const localeForms = getFormsForLocale(lang)
  const currentForm = localeForms.forms[form] ?? localeForms.forms[DEFAULT_FORM_ID]
  const navigate = Route.useNavigate()
  // The React wrapper owns document loading and uploads. Create needs the
  // editor's build URL, so attach the same SDK bridge to our own iframe.
  const creating = getChatMode(form) === 'create'
  const buildFrame = useRef<HTMLIFrameElement>(null)
  const { embedRef, actions } = useEmbed()
  const tools = useEmbedTools(embedRef)
  const editorDocument = ((): EmbedDocument | undefined => {
    if (url !== undefined) {
      return { url }
    }
    if (currentForm.pdfUrl !== '') {
      return { url: currentForm.pdfUrl }
    }
    return undefined
  })()
  const editorLocale = isEditorLocale(lang) ? lang : undefined
  const editorRoute = editorLocale ?? 'en'
  const documentKey = url ?? `${currentForm.id}:${lang}`
  // An editor locale change remounts the editor: a new editor instance, possibly on the same document.
  const editorResetKey = `${documentKey}:${editorRoute}`
  // Start in Chat, including a direct visit to ?form=custom. An explicit upload opens the file picker.
  const requiresUserUpload = url === undefined && form === 'custom'
  const initialEditor = {
    key: editorResetKey,
    documentKey,
    documentLoaded: false,
    tab: 'chat',
  } as const
  const [editor, setEditor] = useState<{
    key: string
    documentKey: string
    documentLoaded: boolean
    tab: Exclude<MobileTab, 'settings'>
  }>(initialEditor)
  const documentChanged = editor.documentKey !== documentKey
  if (editor.key !== editorResetKey) {
    setEditor(
      ((): typeof editor => {
        if (!documentChanged) {
          return { ...initialEditor, tab: editor.tab }
        }
        return requiresUserUpload ? { ...initialEditor, tab: 'pdf' } : initialEditor
      })(),
    )
  }
  const tab = show === 'model' ? 'settings' : editor.tab
  const [notice, setNotice] = useState<ChatNotice>(null)
  // Reading the chat clears a reply notice; a running build stays announced until it ends.
  const noticeIsStale = ((): boolean => {
    if (notice === null) {
      return false
    }
    if (documentChanged) {
      return true
    }
    switch (tab) {
      case 'chat':
        switch (notice) {
          case 'building':
            return false
          case 'info':
          case 'error':
            return true
          default:
            notice satisfies never
            return true
        }
      case 'pdf':
      case 'settings':
        return false
      default:
        tab satisfies never
        return false
    }
  })()
  if (noticeIsStale) {
    setNotice(null)
  }
  // The editor's SUBMISSION_SENT reaches the finalisation owner as it arrives, never
  // a render later: a confirmation delivered before the editor's reply must win.
  const submissionListeners = useRef(new Set<() => void>())
  const announceSubmission = useCallback((): void => {
    for (const listener of submissionListeners.current) listener()
  }, [])
  const subscribeToSubmissions = useCallback((listener: () => void): (() => void) => {
    submissionListeners.current.add(listener)
    return () => {
      submissionListeners.current.delete(listener)
    }
  }, [])
  const handleDocumentLoaded = useCallback(() => {
    setEditor((current) => (current.key === editorResetKey ? { ...current, documentLoaded: true } : current))
  }, [editorResetKey])
  useEffect(() => {
    if (!buildFrame.current) return
    const embed = createEmbed({
      target: buildFrame.current,
      companyIdentifier: COMPANY_IDENTIFIER,
      baseDomain: BASE_DOMAIN,
      logger: bridgeLogger,
    })
    // The React handle also accepts the two legacy argument shapes.
    embedRef.current = {
      ...embed.actions,
      selectTool: (input) =>
        embed.actions.selectTool(typeof input === 'object' && input !== null ? input : { tool: input }),
      submit: (input) =>
        embed.actions.submit('downloadCopy' in input ? input : { downloadCopy: input.downloadCopyOnDevice }),
    }
    const unsubscribe = embed.events.on('DOCUMENT_LOADED', handleDocumentLoaded)
    const unsubscribeSubmission = embed.events.on('SUBMISSION_SENT', announceSubmission)
    return () => {
      unsubscribe()
      unsubscribeSubmission()
      embed.lifecycle.dispose()
      embedRef.current = null
    }
  }, [embedRef, handleDocumentLoaded, announceSubmission])
  const handleEditorEvent = (event: EditorEvent): void => {
    switch (event.type) {
      case 'DOCUMENT_LOADED':
        handleDocumentLoaded()
        return
      case 'SUBMISSION_SENT':
        announceSubmission()
        return
      case 'EDITOR_READY':
      case 'PAGE_FOCUSED':
        return
      default:
        event satisfies never
    }
  }
  // The same deep link opens inline Settings on mobile and the model dialog on desktop.
  const showTab = (tab: MobileTab): void => {
    if (tab === 'settings') {
      void navigate({ to: '/', search: (prev) => ({ ...prev, show: 'model' }) })
      return
    }
    if (show === 'model') {
      void navigate({ to: '/', search: ({ show: _show, ...rest }) => rest })
    }
    setEditor((current) => ({ ...current, tab }))
  }

  // WORKAROUND: the SimplePDF editor does not currently emit an outbound
  // FIELD_ADDED event when the user drops a field via the toolbar, so the
  // chat_pane's "new field added by the user" hint has to detect it via a
  // polling GET_FIELDS loop. To keep that loop narrow, we gate it on whether the
  // user's cursor is over the editor — pointerenter / pointerleave on the wrapper
  // around <EmbedPDF> fire on entry / exit of the editor's bounding box. Remove
  // this workaround if the editor starts emitting a FIELD_ADDED event.
  const [isCursorOverEditor, setIsCursorOverEditor] = useState(false)
  const handleEditorPointerEnter = useCallback((): void => setIsCursorOverEditor(true), [])
  const handleEditorPointerLeave = useCallback((): void => setIsCursorOverEditor(false), [])

  const handleLanguageChange = useCallback(
    (nextLang: string): void => {
      void navigate({
        to: '/',
        search: (prev) => ({
          form: prev.form,
          lang: nextLang,
          ...(prev.url !== undefined ? { url: prev.url } : {}),
        }),
      })
    },
    [navigate],
  )

  // First-load splash: open state seeded from the SSR loader (cookie read
  // server-side), so the modal markup is included or omitted directly in the
  // initial HTML. No localStorage round-trip, no hydration mismatch, no
  // flash of the modal on subsequent visits. Mobile viewports are gated via
  // CSS inside WelcomeModal (the modal renders in the DOM but is hidden
  // below lg via `hidden lg:flex`), so we don't need a JS viewport check.
  const [welcomeOpen, setWelcomeOpen] = useState<boolean>(!welcomeDismissed)

  const dismissWelcome = useCallback((): void => {
    writeWelcomeDismissedCookie()
    setWelcomeOpen(false)
  }, [])

  const handleOpenInfoFromWelcome = useCallback((): void => {
    dismissWelcome()
    void navigate({
      to: '/',
      search: (prev) => ({
        form: prev.form,
        lang: prev.lang,
        show: 'info' as const,
        ...(prev.url !== undefined ? { url: prev.url } : {}),
      }),
    })
  }, [dismissWelcome, navigate])

  return (
    <>
      <Layout
        locale={lang}
        tab={tab}
        notice={tab === 'chat' ? null : notice}
        onTabChange={showTab}
        editor={
          <div
            className="h-full w-full"
            onPointerEnter={handleEditorPointerEnter}
            onPointerLeave={handleEditorPointerLeave}
          >
            {creating ? (
              <iframe
                key={editorResetKey}
                ref={buildFrame}
                title="SimplePDF"
                className="block h-full w-full border-0"
                allow="clipboard-read; clipboard-write; web-share"
                referrerPolicy="no-referrer-when-downgrade"
                src={`${EDITOR_ORIGIN}/${editorRoute}/editor?loadingPlaceholder=true&loadingPlaceholderType=build`}
              />
            ) : (
              <EmbedPDF
                ref={embedRef}
                key={editorResetKey}
                mode="inline"
                companyIdentifier={COMPANY_IDENTIFIER}
                baseDomain={BASE_DOMAIN}
                locale={editorLocale}
                document={editorDocument}
                onEmbedEvent={handleEditorEvent}
                logger={bridgeLogger}
                className="h-full w-full"
              />
            )}
          </div>
        }
        chat={
          <ChatPane
            tools={tools}
            actions={actions}
            resetKey={editorResetKey}
            isReady={editor.documentLoaded}
            onNotice={setNotice}
            onViewPdf={() => showTab('pdf')}
            requiresUserUpload={requiresUserUpload}
            language={lang}
            onLanguageChange={handleLanguageChange}
            form={form}
            demoGate={demoGate}
            isCursorOverEditor={isCursorOverEditor}
            subscribeToSubmissions={subscribeToSubmissions}
          />
        }
      />
      <WelcomeModal open={welcomeOpen} onClose={dismissWelcome} onOpenInfo={handleOpenInfoFromWelcome} />
    </>
  )
}
