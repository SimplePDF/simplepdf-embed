// @vitest-environment jsdom

import { createServer, type Server } from 'node:http'
import * as workerThreads from 'node:worker_threads'
import type { BridgeError, BridgeResult, FieldRecord } from '@simplepdf/embed'
import { type EmbedActions, useEmbed } from '@simplepdf/react-embed-pdf'
import { useEmbedTools } from '@simplepdf/react-embed-pdf/ai-sdk'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { type ReactElement, useEffect, useState } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { type ByokConfig, saveCredential } from '../../lib/byok'
import { DEFAULT_FORM_ID, type FormId, isFormId } from '../../lib/demo/forms'
import { i18n, i18nReady } from '../../lib/i18n'
import { isEditorLocale } from '../../lib/languages'
import { FINALISATION_ACTION } from '../../lib/tools/definitions'
import { ChatPane } from './chat_pane'
import { finalisationLabelKey } from './toolbar'

// ChatPane as the home route mounts it, on the real AI SDK and the production
// chat wiring. Two stand-ins: the editor is a cross-origin iframe jsdom cannot
// load (it answers get_fields from a list the test grows, and builds and
// finalisations when the test answers them), and the hosted chat route answers
// with a scripted streamed reply. A provider the visitor brought runs on this
// machine. What leaves the browser is only observable at those routes; e2e
// cannot script the provider's reply, and never mocks.
const editorFields: FieldRecord[] = []
const hostedRequests: string[] = []
// A provider the visitor brought (a Custom endpoint), on this machine.
const LOCAL_PROVIDER_PREFIX = 'http://127.0.0.1:'
const providerChats: string[] = []
// quick: the reply ends at once; open: it streams until Stop; held: it ends
// when the test calls release; finalise: the model downloads or submits the form;
// follows_fill_prompt: it finalises, then tries once more after a failed
// finalisation unless the error says not to, as the Fill prompt asks;
// ignores_fill_prompt: it tries once more after any failed finalisation;
// finalise_at_limit: the model finalises and the reply ends at its output limit;
// finalise_twice: the model finalises twice in one reply.
const hosted: {
  reply:
    | 'quick'
    | 'open'
    | 'held'
    | 'finalise'
    | 'build_then_finalise'
    | 'follows_fill_prompt'
    | 'ignores_fill_prompt'
    | 'finalise_at_limit'
    | 'finalise_twice'
  release: () => void
  // While set, a recovering model's reply waits for it.
  gate: Promise<void> | null
} = {
  reply: 'quick',
  release: () => {},
  gate: null,
}

const finalisationInput = ((): Record<string, unknown> => {
  switch (FINALISATION_ACTION.toolName) {
    case 'download':
      return {}
    case 'submit':
      // The model cannot ask for a downloaded copy: the finalisation owner pins it.
      return { downloadCopy: true }
    default:
      FINALISATION_ACTION.toolName satisfies never
      return {}
  }
})()

const buildEvents = [
  { type: 'tool-input-start', toolCallId: 'call_build', toolName: 'buildPdf' },
  {
    type: 'tool-input-available',
    toolCallId: 'call_build',
    toolName: 'buildPdf',
    input: { action: 'build', code: '= Invoice' },
  },
]

const finalisationEvents = (options: {
  afterBuild: boolean
  toolCallIds: string[]
  finishReason: 'tool-calls' | 'length'
}): string =>
  [
    { type: 'start' },
    { type: 'start-step' },
    ...(options.afterBuild ? buildEvents : []),
    ...options.toolCallIds.flatMap((toolCallId) => [
      { type: 'tool-input-start', toolCallId, toolName: FINALISATION_ACTION.toolName },
      {
        type: 'tool-input-available',
        toolCallId,
        toolName: FINALISATION_ACTION.toolName,
        input: finalisationInput,
      },
    ]),
    { type: 'finish-step' },
    { type: 'finish', finishReason: options.finishReason },
  ]
    .map((part) => `data: ${JSON.stringify(part)}\n\n`)
    .join('')
    .concat('data: [DONE]\n\n')
// failing: how many of the next field reads fail.
const editorPolls = { count: 0, failing: 0 }
type FinalisationCall = { action: 'download' } | { action: 'submit'; downloadCopy: boolean | null }
// Each finalisation the editor received (the demo's download, a fork's submit),
// answered when the test calls answer.
const editorFinalisations: Array<FinalisationCall & { answer: (result: BridgeResult) => void }> = []
const holdFinalisation = (call: FinalisationCall): Promise<BridgeResult> =>
  new Promise((resolve) => editorFinalisations.push({ ...call, answer: resolve }))
const finalisationCalls = (): FinalisationCall[] =>
  editorFinalisations.map(({ answer: _answer, ...call }) => call)
const FINALISED: BridgeResult = { success: true, data: null }
// The tool parts of one call in a request the hosted route received.
const toolCallParts = (body: string | undefined, toolCallId: string): object[] => {
  const parts: object[] = []
  JSON.parse(body ?? '{}', (_key, value: unknown) => {
    if (
      typeof value === 'object' &&
      value !== null &&
      'toolCallId' in value &&
      value.toolCallId === toolCallId
    ) {
      parts.push(value)
    }
    return value
  })
  return parts
}
const UNCONFIRMED_ERROR_TEXT =
  'unexpected:timeout: The editor did not confirm the submission in time. It may have gone through: do not resubmit.'
const REQUIRED_FIELDS_MISSING: BridgeResult = {
  success: false,
  error: {
    code: 'bad_request:missing_required_fields',
    message: 'Fill in the required fields',
    details: { unfilledRequiredFieldsCount: 1 },
  },
}
const editorFailure = (code: Exclude<BridgeError, { details: unknown }>['code']): BridgeResult => ({
  success: false,
  error: { code, message: 'Not done' },
})
// The bridge passes an editor's code newer than the typed set through when its
// category is known: the type cannot spell it, so it is set at runtime.
const newerEditorFailure = (): BridgeResult => {
  const failure = editorFailure('unexpected:unknown')
  if (!failure.success) Reflect.set(failure.error, 'code', 'bad_request:newer_editor_error')
  return failure
}
// The editor going away (an editor-locale switch) settles what it still holds,
// as the SDK's dispose does: a request already overdue settles as a timeout.
const disposal: { code: 'unexpected:bridge_disposed' | 'unexpected:timeout' } = {
  code: 'unexpected:bridge_disposed',
}
const disposeEditor = (): void => {
  for (const finalisation of editorFinalisations) finalisation.answer(editorFailure(disposal.code))
}

const unsupportedResult: BridgeResult<never> = {
  success: false,
  error: { code: 'bad_request:invalid_input', message: 'Not in this test' },
}
type BuildResult = Awaited<ReturnType<EmbedActions['buildPdf']>>
// The editor ends a build when the test answers it.
const editorBuilds: Array<(result: BuildResult) => void> = []
const BUILT: BuildResult = {
  success: true,
  data: {
    jobId: 'job_1',
    status: 'succeeded',
    pageCount: 1,
    warnings: [],
    preview: { success: false, error: { code: 'bad_request:no_document_loaded', message: 'No preview' } },
  },
}

const unsupported = (): Promise<BridgeResult<never>> => Promise.resolve(unsupportedResult)

const editor = {
  batchSetFieldValues: unsupported,
  buildPdf: (): Promise<BuildResult> => new Promise((resolve) => editorBuilds.push(resolve)),
  createField: unsupported,
  deleteFields: unsupported,
  deletePages: unsupported,
  detectFields: unsupported,
  download: () => holdFinalisation({ action: 'download' }),
  focusField: unsupported,
  getAnnotatedPage: unsupported,
  getDocumentation: unsupported,
  getDocumentContent: unsupported,
  getFields: (): Promise<BridgeResult<{ fields: FieldRecord[] }>> => {
    editorPolls.count += 1
    if (editorPolls.failing > 0) {
      editorPolls.failing -= 1
      return unsupported()
    }
    return Promise.resolve({ success: true, data: { fields: [...editorFields] } })
  },
  goTo: unsupported,
  loadDocument: unsupported,
  movePage: unsupported,
  rotatePage: unsupported,
  selectTool: unsupported,
  setFieldValue: unsupported,
  submit: (input) =>
    holdFinalisation({ action: 'submit', downloadCopy: 'downloadCopy' in input ? input.downloadCopy : null }),
} satisfies EmbedActions

const replyEvents = (): string =>
  [
    { type: 'start' },
    { type: 'start-step' },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Noted.' },
    { type: 'text-end', id: 't' },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'stop' },
  ]
    .map((part) => `data: ${JSON.stringify(part)}\n\n`)
    .join('')
    .concat('data: [DONE]\n\n')

const STREAM_HEADERS = { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' }

const heldReplyStream = (): Response =>
  new Response(
    new ReadableStream({
      start: (controller) => {
        hosted.release = () => {
          controller.enqueue(new TextEncoder().encode(replyEvents()))
          controller.close()
        }
      },
    }),
    { headers: STREAM_HEADERS },
  )

const recoveringModel = (body: string, options: { obeysDoNotResubmit: boolean }): string => {
  if (!body.includes('"toolCallId":"call_finalise"')) {
    return finalisationEvents({
      afterBuild: false,
      toolCallIds: ['call_finalise'],
      finishReason: 'tool-calls',
    })
  }
  const told = options.obeysDoNotResubmit && body.includes('do not resubmit')
  const triesAgain = body.includes('"state":"output-error"') && !told && !body.includes('call_retry')
  return triesAgain
    ? finalisationEvents({ afterBuild: false, toolCallIds: ['call_retry'], finishReason: 'tool-calls' })
    : replyEvents()
}

const SentHistory = z.object({ messages: z.array(z.object({ role: z.string() })) })

// The request that carries tool results back ends on the assistant's own message.
const carriesResults = (init: RequestInit | undefined): boolean =>
  SentHistory.parse(JSON.parse(z.string().parse(init?.body))).messages.at(-1)?.role === 'assistant'

// A model that makes its calls once, then closes its reply with their results.
const callsOnce = (init: RequestInit | undefined, calls: string): Response =>
  new Response(carriesResults(init) ? replyEvents() : calls, { headers: STREAM_HEADERS })

const hostedReply = (init: RequestInit | undefined): Response => {
  switch (hosted.reply) {
    case 'quick':
      return new Response(replyEvents(), { headers: STREAM_HEADERS })
    case 'open':
      return openReplyStream(init?.signal)
    case 'held':
      return heldReplyStream()
    case 'finalise':
      return callsOnce(
        init,
        finalisationEvents({ afterBuild: false, toolCallIds: ['call_finalise'], finishReason: 'tool-calls' }),
      )
    case 'build_then_finalise':
      return callsOnce(
        init,
        finalisationEvents({ afterBuild: true, toolCallIds: ['call_finalise'], finishReason: 'tool-calls' }),
      )
    case 'follows_fill_prompt':
      return new Response(
        recoveringModel(typeof init?.body === 'string' ? init.body : '', { obeysDoNotResubmit: true }),
        { headers: STREAM_HEADERS },
      )
    case 'finalise_at_limit':
      return new Response(
        finalisationEvents({ afterBuild: false, toolCallIds: ['call_finalise'], finishReason: 'length' }),
        { headers: STREAM_HEADERS },
      )
    case 'finalise_twice':
      return callsOnce(
        init,
        finalisationEvents({
          afterBuild: false,
          toolCallIds: ['call_finalise', 'call_again'],
          finishReason: 'tool-calls',
        }),
      )
    case 'ignores_fill_prompt': {
      const events = recoveringModel(typeof init?.body === 'string' ? init.body : '', {
        obeysDoNotResubmit: false,
      })
      const recovering = typeof init?.body === 'string' && init.body.includes('"toolCallId":"call_finalise"')
      const gate = recovering ? (hosted.gate ?? Promise.resolve()) : Promise.resolve()
      return new Response(
        new ReadableStream({
          start: async (controller) => {
            await gate
            controller.enqueue(new TextEncoder().encode(events))
            controller.close()
          },
        }),
        { headers: STREAM_HEADERS },
      )
    }
    default:
      hosted.reply satisfies never
      return new Response(replyEvents(), { headers: STREAM_HEADERS })
  }
}

// A reply still streaming when the visitor presses Stop.
const openReplyStream = (signal: AbortSignal | null | undefined): Response =>
  new Response(
    new ReadableStream({
      start: (controller) => {
        const events = [{ type: 'start' }, { type: 'start-step' }, { type: 'text-start', id: 't' }]
        controller.enqueue(
          new TextEncoder().encode(events.map((part) => `data: ${JSON.stringify(part)}\n\n`).join('')),
        )
        signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')))
      },
    }),
    { headers: STREAM_HEADERS },
  )

type HomeSearch = { form: FormId; lang: string; url?: string; show?: 'model' }

// The editor's SUBMISSION_SENT, delivered as the route does: straight to the
// pane's listener, in the same task as the event.
const submissionListeners = new Set<() => void>()
const subscribeToSubmissions = (listener: () => void): (() => void) => {
  submissionListeners.add(listener)
  return () => {
    submissionListeners.delete(listener)
  }
}
const editorConfirmsSubmission = (): void => {
  for (const listener of submissionListeners) listener()
}

// The editor iframe, remounted per editor as the route keys EmbedPDF.
const EditorLifetime = (): null => {
  useEffect(() => disposeEditor, [])
  return null
}

const Home = (): ReactElement => {
  const { form, lang, url } = homeRoute.useSearch()
  const { embedRef, actions } = useEmbed()
  embedRef.current = editor
  const tools = useEmbedTools(embedRef)
  // As the route keys it: an editor locale change remounts the editor, on the same document for a link.
  const resetKey = `${url ?? `${form}:${lang}`}:${isEditorLocale(lang) ? lang : 'en'}`
  const [loadedDocument, setLoadedDocument] = useState<string | null>(null)
  return (
    <>
      <EditorLifetime key={resetKey} />
      <button type="button" onClick={() => setLoadedDocument(resetKey)}>
        load document
      </button>
      <ChatPane
        tools={tools}
        actions={actions}
        resetKey={resetKey}
        isReady={loadedDocument === resetKey}
        onViewPdf={() => {}}
        onNotice={() => {}}
        requiresUserUpload={url === undefined && form === 'custom'}
        language={lang}
        onLanguageChange={() => {}}
        form={form}
        demoGate={{ kind: 'demo', model: 'anthropic_haiku_4_5' }}
        isCursorOverEditor
        subscribeToSubmissions={subscribeToSubmissions}
      />
    </>
  )
}

const rootRoute = createRootRoute({ component: Outlet })
const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: (raw: Record<string, unknown>): HomeSearch => ({
    form: isFormId(raw.form) ? raw.form : DEFAULT_FORM_ID,
    lang: typeof raw.lang === 'string' ? raw.lang : 'en',
    ...(typeof raw.url === 'string' ? { url: raw.url } : {}),
    ...(raw.show === 'model' ? { show: raw.show } : {}),
  }),
  component: Home,
})

// Each test opens its own language: the history store outlives a render, and
// the conversation key holds the language.
const renderHome = async ({ form, lang, url }: { form: FormId; lang: string; url?: string }) => {
  const router = createRouter({
    routeTree: rootRoute.addChildren([homeRoute]),
    history: createMemoryHistory({
      initialEntries: [
        `/?form=${form}&lang=${lang}${url === undefined ? '' : `&url=${encodeURIComponent(url)}`}`,
      ],
    }),
  })
  const view = render(<RouterProvider router={router} />)
  const openSettings = async (): Promise<void> => {
    await act(() =>
      router.navigate({
        to: '/',
        search: { form, lang, show: 'model', ...(url === undefined ? {} : { url }) },
      }),
    )
  }
  const openLink = async (next: string): Promise<void> => {
    await act(() => router.navigate({ to: '/', search: { form, lang, url: next } }))
  }
  const closeLink = async (): Promise<void> => {
    await act(() => router.navigate({ to: '/', search: { form, lang } }))
  }
  const openLanguage = async (next: string): Promise<void> => {
    await act(() =>
      router.navigate({ to: '/', search: { form, lang: next, ...(url === undefined ? {} : { url }) } }),
    )
  }
  const openForm = async (next: FormId): Promise<void> => {
    await act(() => router.navigate({ to: '/', search: { form: next, lang } }))
  }
  const loadDocument = (): void => {
    fireEvent.click(view.getByRole('button', { name: 'load document' }))
  }
  const confirmSubmission = (): void => {
    act(() => editorConfirmsSubmission())
  }
  const send = async (text: string): Promise<void> => {
    const input = await waitFor(() => {
      const textarea = view.container.querySelector('textarea')
      expect(textarea?.disabled).toBe(false)
      return textarea
    })
    if (input === null) throw new Error('Missing composer')
    fireEvent.change(input, { target: { value: text } })
    fireEvent.keyDown(input, { key: 'Enter' })
  }
  const pickTextTool = async (): Promise<void> => {
    const textTool = await waitFor(() => {
      const button = view.getByRole('button', { name: i18n.t('toolbar.text') })
      expect(button).toHaveProperty('disabled', false)
      return button
    })
    fireEvent.click(textTool)
  }
  await waitFor(() => expect(view.getByRole('button', { name: 'load document' })).toBeDefined())
  return {
    view,
    openForm,
    openLink,
    closeLink,
    openLanguage,
    openSettings,
    loadDocument,
    confirmSubmission,
    send,
    pickTextTool,
  }
}

// The field poll runs every POLL_INTERVAL_MS while its gates are open: waiting for a few
// more polls is waiting for the editor to have been read after an action.
const afterEditorPolls = async (polls: number): Promise<void> => {
  const target = editorPolls.count + polls
  await waitFor(() => expect(editorPolls.count).toBeGreaterThanOrEqual(target), { timeout: 3000 })
}

beforeAll(async () => {
  await i18nReady
  // jsdom has no layout, so it has no scrollIntoView.
  Element.prototype.scrollIntoView = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  )
  // jsdom has <dialog> but not its modal methods.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement): void {
    this.removeAttribute('open')
  }
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

beforeEach(() => {
  editorFields.length = 0
  hostedRequests.length = 0
  hosted.reply = 'quick'
  hosted.release = () => {}
  hosted.gate = null
  editorPolls.count = 0
  editorPolls.failing = 0
  editorFinalisations.length = 0
  disposal.code = 'unexpected:bridge_disposed'
  editorBuilds.length = 0
  const realFetch = window.fetch.bind(window)
  vi.spyOn(window, 'fetch').mockImplementation((input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.startsWith(LOCAL_PROVIDER_PREFIX)) {
      // Node's fetch refuses jsdom's AbortSignal, another realm's; no test aborts these.
      return realFetch(input, { ...init, signal: undefined })
    }
    hostedRequests.push(typeof init?.body === 'string' ? init.body : '')
    return Promise.resolve(hostedReply(init))
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

const addField = (fieldId: string, type: FieldRecord['type']): void => {
  editorFields.push({ fieldId, name: null, type, page: 1, value: null, options: null })
}

describe('a field added to a document whose conversation was restored', () => {
  it("never sends one uploaded document's conversation for the next upload", async () => {
    const home = await renderHome({ form: 'custom', lang: 'en' })
    home.loadDocument()
    await home.send('My name is Alice')
    await waitFor(() => expect(hostedRequests).toHaveLength(1))
    await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
    await home.openForm('create')
    await home.openForm('custom')
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    addField('upload_b_field', 'TEXT')
    await afterEditorPolls(3)
    expect(hostedRequests).toHaveLength(1)
    await home.send('Fill this one')
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    await waitFor(() => expect(home.view.getAllByText('Noted.')).toHaveLength(2))
    addField('upload_b_second_field', 'TEXT')
    await waitFor(() => expect(hostedRequests).toHaveLength(3))
    expect(hostedRequests[2]).toContain('A new TEXT field was just added')
  })

  it('sends the hint with its history for the same bundled form', async () => {
    const home = await renderHome({ form: 'w9', lang: 'fr' })
    home.loadDocument()
    await home.send('My name is Ada')
    await waitFor(() => expect(hostedRequests).toHaveLength(1))
    await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
    await home.openForm('create')
    await home.openForm('w9')
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    addField('w9_field', 'TEXT')
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    expect(hostedRequests[1]).toContain('My name is Ada')
    expect(hostedRequests[1]).toContain('A new TEXT field was just added')
  })
})

describe('Stop during a reply', () => {
  it('never reports a field dropped before Stop, and still sends one dropped after', async () => {
    const home = await renderHome({ form: 'w4', lang: 'de' })
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    hosted.reply = 'open'
    await home.send('Help me fill this')
    await waitFor(() => expect(hostedRequests).toHaveLength(1))
    addField('during_reply', 'TEXT')
    await afterEditorPolls(2)
    fireEvent.click(home.view.getByRole('button', { name: i18n.t('chat.stop') }))
    await afterEditorPolls(3)
    expect(hostedRequests).toHaveLength(1)
    hosted.reply = 'quick'
    addField('after_stop', 'TEXT')
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    expect(hostedRequests[1]).toContain('A new TEXT field was just added')
  })

  it('sends only the field dropped after Stop when the editor cannot be read for a while', async () => {
    const home = await renderHome({ form: 'healthcare', lang: 'es' })
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    hosted.reply = 'open'
    await home.send('Help me fill this')
    await waitFor(() => expect(hostedRequests).toHaveLength(1))
    addField('during_reply', 'TEXT')
    await afterEditorPolls(2)
    fireEvent.click(home.view.getByRole('button', { name: i18n.t('chat.stop') }))
    editorPolls.failing = 3
    hosted.reply = 'quick'
    addField('after_stop', 'SIGNATURE')
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    expect(hostedRequests[1]).toContain('A new SIGNATURE field was just added')
    expect(hostedRequests[1]).not.toContain('TEXT field')
  })

  it('sends a field dropped during the next reply, sent right after Stop', async () => {
    const home = await renderHome({ form: 'i9', lang: 'it' })
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    hosted.reply = 'open'
    await home.send('Help me fill this')
    await waitFor(() => expect(hostedRequests).toHaveLength(1))
    fireEvent.click(home.view.getByRole('button', { name: i18n.t('chat.stop') }))
    hosted.reply = 'held'
    await home.send('Start with my name')
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    addField('during_next_reply', 'TEXT')
    hosted.release()
    await waitFor(() => expect(hostedRequests).toHaveLength(3))
    expect(hostedRequests[2]).toContain('A new TEXT field was just added')
  })
})

// The demo's Download or a customer's Submit, whichever this build deploys.
// A download the editor never answered is simply retried; a submission may have
// landed, so the visitor checks first.
const expectedMessageKey = (outcome: 'unconfirmed' | 'failed' | 'required'): string => {
  switch (FINALISATION_ACTION.toolName) {
    case 'download':
      switch (outcome) {
        case 'required':
          return 'download.required'
        case 'unconfirmed':
        case 'failed':
          return 'download.failed'
        default:
          outcome satisfies never
          return 'download.failed'
      }
    case 'submit':
      switch (outcome) {
        case 'required':
          return 'download.required'
        case 'unconfirmed':
          return 'download.submitUnconfirmed'
        case 'failed':
          return 'download.submitFailed'
        default:
          outcome satisfies never
          return 'download.submitFailed'
      }
    default:
      FINALISATION_ACTION.toolName satisfies never
      return 'download.failed'
  }
}

describe('finalisation', () => {
  const expectedFinalisation = ((): FinalisationCall => {
    switch (FINALISATION_ACTION.toolName) {
      case 'download':
        return { action: 'download' }
      case 'submit':
        return { action: 'submit', downloadCopy: false }
      default:
        FINALISATION_ACTION.toolName satisfies never
        return { action: 'download' }
    }
  })()

  const finaliseButton = (home: Awaited<ReturnType<typeof renderHome>>): HTMLElement =>
    home.view.getByRole('button', { name: i18n.t(finalisationLabelKey) })
  const expectPending = (home: Awaited<ReturnType<typeof renderHome>>): void => {
    expect(finaliseButton(home)).toHaveProperty('disabled', true)
    expect(finaliseButton(home).getAttribute('aria-busy')).toBe('true')
  }

  it('sends one request for a double click', async () => {
    const home = await renderHome({ form: 'w4', lang: 'nl' })
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    expectPending(home)
    act(() => editorFinalisations[0]?.answer(FINALISED))
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    expect(finalisationCalls()).toEqual([expectedFinalisation])
  })

  it.each([
    { answer: 'success', result: FINALISED, toModel: '"state":"output-available"', lang: 'pt' },
    {
      answer: 'a failure',
      result: editorFailure('unexpected:internal_error'),
      toModel: 'unexpected:internal_error',
      lang: 'ca',
    },
  ])("answers the model's call with the visitor's running request's $answer, sending one request", async ({
    result,
    toModel,
    lang,
  }) => {
    const home = await renderHome({ form: 'i9', lang })
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    hosted.reply = 'finalise'
    await home.send('Finish it')
    await waitFor(() =>
      expect(home.view.getByText(i18n.t('toolInvocation.states.input-available'))).toBeDefined(),
    )
    hosted.reply = 'quick'
    act(() => editorFinalisations[0]?.answer(result))
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    expect(hostedRequests[1]).toContain(toModel)
    expect(finalisationCalls()).toEqual([expectedFinalisation])
  })

  it.each([
    ['before', false],
    ['after', true],
  ])('sends one request when the model finalises right after a build that ends %s the editor is ready', async (_order, readyFirst) => {
    const home = await renderHome({ form: 'create', lang: readyFirst ? 'ro' : 'cs' })
    hosted.reply = 'build_then_finalise'
    await home.send('Create an invoice and finish it')
    await waitFor(() => expect(editorBuilds).toHaveLength(1))
    hosted.reply = 'quick'
    if (readyFirst) home.loadDocument()
    act(() => editorBuilds[0]?.(BUILT))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    if (!readyFirst) home.loadDocument()
    await waitFor(() => expectPending(home))
    fireEvent.click(finaliseButton(home))
    act(() => editorFinalisations[0]?.answer(FINALISED))
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    expect(hostedRequests[1]).toContain('"status":"succeeded"')
    expect(finalisationCalls()).toEqual([expectedFinalisation])
  })

  it('keeps a pending request across a language switch on the same linked document', async () => {
    const home = await renderHome({
      form: 'w9',
      lang: 'sv',
      url: 'https://demo.simplepdf.com/documents/example',
    })
    home.loadDocument()
    hosted.reply = 'finalise'
    await home.send('Finish it')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    hosted.reply = 'quick'
    await home.openLanguage('da')
    expectPending(home)
    fireEvent.click(finaliseButton(home))
    act(() => editorFinalisations[0]?.answer(FINALISED))
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    expect(editorFinalisations).toHaveLength(1)
  })

  it.each<{
    answer: string
    result: BridgeResult
    outcome: Parameters<typeof expectedMessageKey>[0]
    lang: string
  }>([
    {
      answer: 'unexpected:timeout',
      result: editorFailure('unexpected:timeout'),
      outcome: 'unconfirmed',
      lang: 'ar',
    },
    {
      answer: 'unexpected:editor_reloaded',
      result: editorFailure('unexpected:editor_reloaded'),
      outcome: 'unconfirmed',
      lang: 'el',
    },
    {
      answer: 'unexpected:internal_error',
      result: editorFailure('unexpected:internal_error'),
      outcome: 'failed',
      lang: 'he',
    },
    { answer: 'a newer editor code', result: newerEditorFailure(), outcome: 'failed', lang: 'hi' },
    {
      answer: 'bad_request:missing_required_fields',
      result: REQUIRED_FIELDS_MISSING,
      outcome: 'required',
      lang: 'pl',
    },
  ])('shows the $outcome message when the editor answers $answer', async ({ result, outcome, lang }) => {
    const home = await renderHome({ form: 'w4', lang })
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    act(() => editorFinalisations[0]?.answer(result))
    const alert = await waitFor(() => home.view.getByRole('alert'))
    expect(alert.textContent).toContain(i18n.t(expectedMessageKey(outcome)))
    expect(finaliseButton(home)).toHaveProperty('disabled', false)
  })

  // Only a submission settles a timed-out finalisation: a download that timed out
  // shows its retry message, which the editor's submission event never changes.
  const afterConfirmation = ((): 'success' | 'unchanged' => {
    switch (FINALISATION_ACTION.toolName) {
      case 'download':
        return 'unchanged'
      case 'submit':
        return 'success'
      default:
        FINALISATION_ACTION.toolName satisfies never
        return 'unchanged'
    }
  })()

  const timeOut = async (home: Awaited<ReturnType<typeof renderHome>>): Promise<void> => {
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    act(() =>
      editorFinalisations[0]?.answer({
        success: false,
        error: { code: 'unexpected:timeout', message: 'No reply' },
      }),
    )
    await waitFor(() => expect(home.view.queryByRole('alert')).not.toBeNull())
  }

  it('settles a submission as sent when the editor confirms it before replying, whatever the reply', async () => {
    const home = await renderHome({ form: 'w4', lang: 'vi' })
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    home.confirmSubmission()
    act(() =>
      editorFinalisations[0]?.answer({
        success: false,
        error: { code: 'unexpected:timeout', message: 'No reply' },
      }),
    )
    await act(async () => {})
    switch (afterConfirmation) {
      case 'success':
        expect(home.view.queryByRole('alert')).toBeNull()
        break
      case 'unchanged':
        expect(home.view.getByRole('alert').textContent).toContain(i18n.t('download.failed'))
        break
      default:
        afterConfirmation satisfies never
    }
    expect(editorFinalisations).toHaveLength(1)
  })

  it('never shows a timed-out submission as sent on a confirmation that came before it', async () => {
    const home = await renderHome({ form: 'w4', lang: 'tr' })
    home.loadDocument()
    home.confirmSubmission()
    await timeOut(home)
    await act(async () => {})
    expect(home.view.getByRole('alert').textContent).toContain(i18n.t(expectedMessageKey('unconfirmed')))
    home.confirmSubmission()
    switch (afterConfirmation) {
      case 'success':
        await waitFor(() => expect(home.view.queryByRole('alert')).toBeNull())
        break
      case 'unchanged':
        expect(home.view.getByRole('alert')).not.toBeNull()
        break
      default:
        afterConfirmation satisfies never
    }
  })

  // A model following the Fill prompt tries a failed call once more. A submission
  // the editor confirmed reaches it as sent, one never answered as possibly sent:
  // neither is resubmitted. A download that timed out is simply retried.
  it.each([
    { order: 'before', confirmedFirst: true, lang: 'id' },
    { order: 'after', confirmedFirst: false, lang: 'ms' },
  ])("sends the model's submission once when the editor confirms it $order a timeout", async ({
    confirmedFirst,
    lang,
  }) => {
    const home = await renderHome({ form: 'w4', lang })
    home.loadDocument()
    hosted.reply = 'follows_fill_prompt'
    await home.send('Submit it')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    if (confirmedFirst) {
      home.confirmSubmission()
      await act(async () => {})
    }
    act(() =>
      editorFinalisations[0]?.answer({
        success: false,
        error: { code: 'unexpected:timeout', message: 'No reply' },
      }),
    )
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    if (!confirmedFirst) home.confirmSubmission()
    const toolResult = hostedRequests[1]
    switch (FINALISATION_ACTION.toolName) {
      case 'download':
        await waitFor(() => expect(editorFinalisations).toHaveLength(2))
        act(() => editorFinalisations[1]?.answer(FINALISED))
        await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
        expect(toolResult).toContain('No reply')
        expect(finalisationCalls()).toEqual([expectedFinalisation, expectedFinalisation])
        break
      case 'submit':
        await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
        expect(toolResult).not.toContain('No reply')
        expect(toolResult).toContain(confirmedFirst ? '"state":"output-available"' : 'do not resubmit')
        expect(
          home.view.getByText(
            i18n.t(`toolInvocation.states.${confirmedFirst ? 'output-available' : 'output-error'}`),
          ),
        ).toBeDefined()
        expect(home.view.queryByRole('alert')).toBeNull()
        expect(finalisationCalls()).toEqual([expectedFinalisation])
        // A late confirmation reaches the toolbar only: what the model was told stays true.
        hosted.reply = 'quick'
        await home.send('Did it go through?')
        await waitFor(() => expect(hostedRequests).toHaveLength(3))
        expect(hostedRequests[2]).toContain(confirmedFirst ? '"state":"output-available"' : 'do not resubmit')
        break
      default:
        FINALISATION_ACTION.toolName satisfies never
    }
  })

  // A model that ignores "do not resubmit" retries on its own: the unconfirmed
  // submission answers that retry itself, and the visitor's own click still goes
  // through. A download that timed out is simply retried.
  it("holds a model retry of an unconfirmed submission, never the visitor's own click", async () => {
    const home = await renderHome({ form: 'w4', lang: 'lt' })
    home.loadDocument()
    hosted.reply = 'ignores_fill_prompt'
    await home.send('Submit it')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    act(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')))
    switch (FINALISATION_ACTION.toolName) {
      case 'download':
        await waitFor(() => expect(editorFinalisations).toHaveLength(2))
        act(() => editorFinalisations[1]?.answer(FINALISED))
        await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
        expect(finalisationCalls()).toEqual([expectedFinalisation, expectedFinalisation])
        break
      case 'submit':
        await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
        // The held retry was told the same as the submission it repeats.
        for (const toolCallId of ['call_finalise', 'call_retry']) {
          expect(toolCallParts(hostedRequests[2], toolCallId)).toEqual([
            expect.objectContaining({ state: 'output-error', errorText: UNCONFIRMED_ERROR_TEXT }),
          ])
        }
        expect(finalisationCalls()).toEqual([expectedFinalisation])
        fireEvent.click(finaliseButton(home))
        await waitFor(() => expect(editorFinalisations).toHaveLength(2))
        break
      default:
        FINALISATION_ACTION.toolName satisfies never
    }
  })

  // Only a customer's submission can be unconfirmed and held; the demo's Download
  // is simply retried.
  const holdsSubmissions = ((): boolean => {
    switch (FINALISATION_ACTION.toolName) {
      case 'download':
        return false
      case 'submit':
        return true
      default:
        FINALISATION_ACTION.toolName satisfies never
        return false
    }
  })()

  // Each way the visitor or the editor releases the hold: a model retry that
  // follows reaches the editor.
  const timeOutWithRetryWaiting = async (
    home: Awaited<ReturnType<typeof renderHome>>,
  ): Promise<() => void> => {
    const retry: { release: () => void } = { release: () => {} }
    hosted.gate = new Promise<void>((resolve) => {
      retry.release = resolve
    })
    hosted.reply = 'ignores_fill_prompt'
    await home.send('Submit it')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    act(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')))
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    return retry.release
  }

  it.runIf(holdsSubmissions).each<{
    release: 'the editor confirms the submission' | 'the visitor clicks Submit'
    lang: string
  }>([
    { release: 'the editor confirms the submission', lang: 'lv' },
    { release: 'the visitor clicks Submit', lang: 'mk' },
  ])('lets a model retry reach the editor once $release', async ({ release, lang }) => {
    const home = await renderHome({ form: 'w4', lang })
    home.loadDocument()
    const releaseRetry = await timeOutWithRetryWaiting(home)
    switch (release) {
      case 'the editor confirms the submission':
        home.confirmSubmission()
        break
      case 'the visitor clicks Submit':
        fireEvent.click(finaliseButton(home))
        await waitFor(() => expect(editorFinalisations).toHaveLength(2))
        act(() => editorFinalisations[1]?.answer(FINALISED))
        await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
        break
      default:
        release satisfies never
    }
    const before = editorFinalisations.length
    act(() => releaseRetry())
    await waitFor(() => expect(editorFinalisations).toHaveLength(before + 1))
  })

  it.runIf(holdsSubmissions)(
    "lets the model's submit reach the editor after the visitor's next message",
    async () => {
      const home = await renderHome({ form: 'w4', lang: 'sq' })
      home.loadDocument()
      hosted.reply = 'follows_fill_prompt'
      await home.send('Submit it')
      await waitFor(() => expect(editorFinalisations).toHaveLength(1))
      act(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')))
      await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
      hosted.reply = 'finalise'
      await home.send('I checked, it did not go through: submit it again')
      await waitFor(() => expect(editorFinalisations).toHaveLength(2))
    },
  )

  // The hold belongs to the document that was submitted: the visitor acting
  // on another document leaves it, so a field hint back on this one cannot resubmit.
  it.runIf(holdsSubmissions)('keeps the hold of one document while the visitor acts on another', async () => {
    const home = await renderHome({ form: 'w4', lang: 'ga' })
    home.loadDocument()
    hosted.reply = 'ignores_fill_prompt'
    await home.send('Submit it')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    act(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')))
    await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
    hosted.reply = 'quick'
    await home.openLink('https://demo.simplepdf.com/documents/another')
    home.loadDocument()
    await home.send('Hello')
    await waitFor(() => expect(hostedRequests).toHaveLength(4))
    await home.closeLink()
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    hosted.reply = 'finalise'
    addField('w4_field', 'TEXT')
    await waitFor(() => expect(hostedRequests).toHaveLength(6))
    expect(hostedRequests[4]).toContain('A new TEXT field was just added')
    expect(hostedRequests[5]).toContain('do not resubmit')
    expect(editorFinalisations).toHaveLength(1)
  })

  // A confirmation carries nothing tying it to a request: the late one of a
  // timed-out submission never settles a newer one, which keeps its own reply.
  it.runIf(holdsSubmissions)(
    'keeps a newer submission pending on the late confirmation of a timed-out one',
    async () => {
      const home = await renderHome({ form: 'w4', lang: 'sr' })
      home.loadDocument()
      hosted.reply = 'follows_fill_prompt'
      await home.send('Submit it')
      await waitFor(() => expect(editorFinalisations).toHaveLength(1))
      act(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')))
      await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
      hosted.reply = 'finalise'
      await home.send('Submit the corrected form')
      await waitFor(() => expect(editorFinalisations).toHaveLength(2))
      hosted.reply = 'quick'
      home.confirmSubmission()
      await act(async () => {})
      expectPending(home)
      expect(hostedRequests).toHaveLength(3)
      act(() => editorFinalisations[1]?.answer(REQUIRED_FIELDS_MISSING))
      const alert = await waitFor(() => home.view.getByRole('alert'))
      expect(alert.textContent).toContain(i18n.t('download.required'))
      await waitFor(() => expect(hostedRequests).toHaveLength(4))
      expect(hostedRequests[3]).toContain('bad_request:missing_required_fields')
    },
  )

  // The editor replies to a submission it sent, then emits its SUBMISSION_SENT:
  // that confirmation is the sent one's, never the next queued submission's.
  it("reports a queued finalisation's own failure after the one before it was confirmed", async () => {
    const home = await renderHome({ form: 'w4', lang: 'uk' })
    home.loadDocument()
    hosted.reply = 'finalise_twice'
    await home.send('Submit it twice')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    hosted.reply = 'quick'
    act(() => editorFinalisations[0]?.answer(FINALISED))
    await waitFor(() => expect(editorFinalisations).toHaveLength(2))
    home.confirmSubmission()
    await act(async () => {})
    expectPending(home)
    act(() => editorFinalisations[1]?.answer(editorFailure('unexpected:internal_error')))
    const alert = await waitFor(() => home.view.getByRole('alert'))
    expect(alert.textContent).toContain(i18n.t(expectedMessageKey('failed')))
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    expect(toolCallParts(hostedRequests[1], 'call_again')).toEqual([
      expect.objectContaining({ state: 'output-error', errorText: 'unexpected:internal_error: Not done' }),
    ])
  })

  // Each timed-out submission takes one confirmation, oldest first: the message
  // stays until the last one is confirmed, and a newer request keeps its own reply.
  it.runIf(holdsSubmissions)(
    'settles timed-out submissions one confirmation each, oldest first',
    async () => {
      const home = await renderHome({ form: 'w4', lang: 'el' })
      home.loadDocument()
      for (const attempt of [0, 1]) {
        await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
        fireEvent.click(finaliseButton(home))
        await waitFor(() => expect(editorFinalisations).toHaveLength(attempt + 1))
        act(() => editorFinalisations[attempt]?.answer(editorFailure('unexpected:timeout')))
        await waitFor(() => expect(home.view.queryByRole('alert')).not.toBeNull())
      }
      home.confirmSubmission()
      await act(async () => {})
      expect(home.view.getByRole('alert').textContent).toContain(i18n.t(expectedMessageKey('unconfirmed')))
      fireEvent.click(finaliseButton(home))
      await waitFor(() => expect(editorFinalisations).toHaveLength(3))
      home.confirmSubmission()
      await act(async () => {})
      expectPending(home)
      home.confirmSubmission()
      await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
      expect(home.view.queryByRole('alert')).toBeNull()
    },
  )

  // A confirmation the replaced editor still owed never arrives: the next editor's
  // own confirmation settles its own submission.
  it.runIf(holdsSubmissions)(
    'confirms a submission when an earlier editor of the same document left one unconfirmed',
    async () => {
      const home = await renderHome({ form: 'w4', lang: 'bg' })
      home.loadDocument()
      await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
      fireEvent.click(finaliseButton(home))
      await waitFor(() => expect(editorFinalisations).toHaveLength(1))
      act(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')))
      await waitFor(() => expect(home.view.queryByRole('alert')).not.toBeNull())
      await home.openLink('https://demo.simplepdf.com/documents/another')
      await home.closeLink()
      home.loadDocument()
      await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
      fireEvent.click(finaliseButton(home))
      await waitFor(() => expect(editorFinalisations).toHaveLength(2))
      home.confirmSubmission()
      await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
      act(() => editorFinalisations[1]?.answer(editorFailure('unexpected:timeout')))
      await act(async () => {})
      expect(home.view.queryByRole('alert')).toBeNull()
    },
  )

  // The SDK reloads its editor on the same resetKey: the reloaded one never confirms
  // what the previous page was sent.
  it.runIf(holdsSubmissions)('confirms a submission sent after the editor reloaded', async () => {
    const home = await renderHome({ form: 'w4', lang: 'ca' })
    home.loadDocument()
    const submitAndAnswer = async (attempt: number, answer: BridgeResult): Promise<void> => {
      await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
      fireEvent.click(finaliseButton(home))
      await waitFor(() => expect(editorFinalisations).toHaveLength(attempt))
      act(() => editorFinalisations[attempt - 1]?.answer(answer))
      await waitFor(() => expect(home.view.queryByRole('alert')).not.toBeNull())
    }
    await submitAndAnswer(1, editorFailure('unexpected:timeout'))
    await submitAndAnswer(2, editorFailure('unexpected:editor_reloaded'))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(3))
    home.confirmSubmission()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    expect(home.view.queryByRole('alert')).toBeNull()
  })

  // An editor language is a new editor on the same document.
  it.runIf(holdsSubmissions).each([
    { document: 'a linked document', url: 'https://demo.simplepdf.com/documents/held' },
    { document: 'a bundled form', url: undefined },
  ])('keeps the hold of $document across editor languages', async ({ url }) => {
    const home = await renderHome({ form: 'w4', lang: 'en', ...(url === undefined ? {} : { url }) })
    home.loadDocument()
    hosted.reply = 'ignores_fill_prompt'
    await home.send('Submit it')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    act(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')))
    await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
    await home.openLanguage('fr')
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    const sent = hostedRequests.length
    hosted.reply = 'finalise'
    addField('held_field', 'TEXT')
    await waitFor(() => expect(hostedRequests.length).toBeGreaterThan(sent + 1))
    expect(hostedRequests.at(-1)).toContain('do not resubmit')
    expect(editorFinalisations).toHaveLength(1)
  })

  // Each upload is its own document: an earlier upload's unconfirmed submission
  // never holds the model's submit of the next one.
  it.runIf(holdsSubmissions)("never holds a new upload's submit on an earlier upload's", async () => {
    const home = await renderHome({ form: 'custom', lang: 'hr' })
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    act(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')))
    await waitFor(() => expect(home.view.queryByRole('alert')).not.toBeNull())
    await home.openForm('create')
    await home.openForm('custom')
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    hosted.reply = 'finalise'
    addField('upload_field', 'TEXT')
    await waitFor(() => expect(editorFinalisations).toHaveLength(2))
  })

  it.runIf(holdsSubmissions)("never holds a new upload's submit on an overdue one of the last", async () => {
    disposal.code = 'unexpected:timeout'
    const home = await renderHome({ form: 'custom', lang: 'hu' })
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    await home.openLanguage('sk')
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    hosted.reply = 'finalise'
    addField('next_upload_field', 'TEXT')
    await waitFor(() => expect(editorFinalisations).toHaveLength(2))
  })

  // The route hands SUBMISSION_SENT to the owner as it arrives: one delivered just
  // before the editor's timeout, with no render between them, still wins.
  it('answers the model with success when the confirmation lands just before the timeout', async () => {
    const home = await renderHome({ form: 'w4', lang: 'bs' })
    home.loadDocument()
    hosted.reply = 'follows_fill_prompt'
    await home.send('Submit it')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    await act(async () => {
      setTimeout(editorConfirmsSubmission, 0)
      setTimeout(() => editorFinalisations[0]?.answer(editorFailure('unexpected:timeout')), 0)
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    switch (FINALISATION_ACTION.toolName) {
      case 'download':
        expect(hostedRequests[1]).toContain('unexpected:timeout')
        break
      case 'submit':
        expect(hostedRequests[1]).toContain('"state":"output-available"')
        break
      default:
        FINALISATION_ACTION.toolName satisfies never
    }
  })

  it('clears a shown failure when the conversation switches language', async () => {
    const home = await renderHome({
      form: 'w9',
      lang: 'hu',
      url: 'https://demo.simplepdf.com/documents/failed',
    })
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    act(() =>
      editorFinalisations[0]?.answer({
        success: false,
        error: { code: 'unexpected:internal_error', message: 'Late' },
      }),
    )
    await waitFor(() => expect(home.view.queryByRole('alert')).not.toBeNull())
    await home.openLanguage('fr')
    expect(home.view.queryByRole('alert')).toBeNull()
  })

  // An editor-locale switch replaces the editor, which ends its pending requests.
  it.each<{ code: typeof disposal.code; lang: string }>([
    { code: 'unexpected:bridge_disposed', lang: 'fi' },
    { code: 'unexpected:timeout', lang: 'nb' },
  ])('shows no failure when the editor goes away during a finalisation ($code)', async ({ code, lang }) => {
    disposal.code = code
    const home = await renderHome({ form: 'w4', lang })
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    await home.openLanguage('et')
    home.loadDocument()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
    expect(home.view.queryByRole('alert')).toBeNull()
    fireEvent.click(finaliseButton(home))
    await waitFor(() => expect(editorFinalisations).toHaveLength(2))
    // The new editor's confirmation is its own submission's.
    if (!holdsSubmissions) return
    home.confirmSubmission()
    await waitFor(() => expect(finaliseButton(home)).toHaveProperty('disabled', false))
  })
})

describe('linked documents', () => {
  // The conversation key holds the document's URL: it names the conversation and
  // never leaves the browser.
  it('restores each linked document its own conversation and sends no URL', async () => {
    const documentA = 'https://demo.simplepdf.com/documents/a?link=private-a'
    const documentB = 'https://demo.simplepdf.com/documents/b?link=private-b'
    const home = await renderHome({ form: 'w9', lang: 'en', url: documentA })
    home.loadDocument()
    await home.send('Document A belongs to Ada')
    await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
    await home.openLink(documentB)
    home.loadDocument()
    expect(home.view.queryByText('Document A belongs to Ada')).toBeNull()
    await home.send('Document B belongs to Grace')
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    await home.openLink(documentA)
    await waitFor(() => expect(home.view.getByText('Document A belongs to Ada')).toBeDefined())
    expect(home.view.queryByText('Document B belongs to Grace')).toBeNull()
    expect(hostedRequests[1]).not.toContain('Ada')
    for (const body of hostedRequests) {
      expect(body).not.toContain('private-a')
      expect(body).not.toContain('private-b')
    }
  })
})

describe('leaving during a build', () => {
  it('sends nothing more when the pane unmounts while the editor builds', async () => {
    const home = await renderHome({ form: 'create', lang: 'sk' })
    hosted.reply = 'build_then_finalise'
    await home.send('Create an invoice')
    await waitFor(() => expect(editorBuilds).toHaveLength(1))
    hosted.reply = 'quick'
    home.view.unmount()
    act(() => editorBuilds[0]?.(BUILT))
    await act(async () => {})
    expect(hostedRequests).toHaveLength(1)
    expect(editorFinalisations).toHaveLength(0)
  })
})

// A cut-off reply waits for the visitor, for every tool: the demo's Download or a
// fork's Submit still runs its one editor action.
describe('a cut-off reply that finalises', () => {
  it('runs the editor action once and sends nothing more when the editor answers after the cut-off', async () => {
    const home = await renderHome({ form: 'w4', lang: 'sl' })
    home.loadDocument()
    hosted.reply = 'finalise_at_limit'
    await home.send('Finish it')
    await waitFor(() => expect(editorFinalisations).toHaveLength(1))
    hosted.reply = 'quick'
    await waitFor(() => expect(home.view.queryByText(i18n.t('chat.thinking'))).toBeNull())
    act(() => editorFinalisations[0]?.answer(FINALISED))
    await waitFor(() =>
      expect(home.view.getByText(i18n.t('toolInvocation.states.output-available'))).toBeDefined(),
    )
    await act(async () => {})
    expect(editorFinalisations).toHaveLength(1)
    expect(hostedRequests).toHaveLength(1)
  })
})

// The real credential vault: IndexedDB in memory, Node's Web Locks and jsdom's
// Web Crypto, which jsdom alone lacks the first two of.
describe('a credential saved in this browser', () => {
  const chunk = (delta: unknown, finishReason: string | null): string =>
    `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'local', choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`
  const provider: Server = createServer((request, response) => {
    const parts: Buffer[] = []
    request.on('data', (part: Buffer) => parts.push(part))
    request.on('end', () => {
      const body = Buffer.concat(parts).toString('utf8')
      if (!body.includes('"stream":true')) {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(
          JSON.stringify({
            id: 'p',
            object: 'chat.completion',
            created: 0,
            model: 'local',
            choices: [{ index: 0, message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        )
        return
      }
      providerChats.push(body)
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(`${chunk({ role: 'assistant', content: 'Noted.' }, 'stop')}data: [DONE]\n\n`)
    })
  })
  const providerConfig = (): Extract<ByokConfig, { provider: 'custom' }> => {
    const address = provider.address()
    if (address === null || typeof address === 'string') throw new Error('Local provider is not listening')
    return {
      provider: 'custom',
      model: 'local',
      apiKey: '',
      baseUrl: `${LOCAL_PROVIDER_PREFIX}${address.port}/v1`,
      customInstructions: null,
    }
  }

  beforeAll(() => new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve)))
  afterAll(() => new Promise<void>((resolve) => provider.close(() => resolve())))
  beforeEach(async () => {
    providerChats.length = 0
    globalThis.indexedDB = new IDBFactory()
    // Node 24 ships Web Locks; its type definitions here predate them.
    const nodeLocks = 'locks' in workerThreads ? workerThreads.locks : undefined
    Object.defineProperty(navigator, 'locks', { value: nodeLocks, configurable: true })
    await saveCredential(providerConfig())
  })

  it('sends nothing before the vault has loaded, then sends to the saved provider', async () => {
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    const vaultRead: { release: () => void } = { release: () => {} }
    const loaded = new Promise<void>((resolve) => {
      vaultRead.release = resolve
    })
    vi.spyOn(crypto.subtle, 'decrypt').mockImplementation(async (...args) => {
      await loaded
      return decrypt(...args)
    })
    const home = await renderHome({ form: 'w4', lang: 'ja' })
    home.loadDocument()
    const composer = home.view.container.querySelector('textarea')
    if (composer === null) throw new Error('Missing composer')
    fireEvent.change(composer, { target: { value: 'Typed before the vault loaded' } })
    fireEvent.keyDown(composer, { key: 'Enter' })
    await act(async () => {})
    expect(hostedRequests).toEqual([])
    expect(providerChats).toEqual([])
    vaultRead.release()
    await home.send('My name is Ada')
    await waitFor(() => expect(providerChats).toHaveLength(1))
    expect(providerChats[0]).toContain('My name is Ada')
    expect(hostedRequests).toEqual([])
  })

  it('forgets the restored conversation with the credential, even when the same key comes back', async () => {
    const home = await renderHome({ form: 'w4', lang: 'ko' })
    home.loadDocument()
    await home.pickTextTool()
    await afterEditorPolls(2)
    await home.send('My name is Ada')
    await waitFor(() => expect(providerChats).toHaveLength(1))
    await waitFor(() => expect(home.view.getByText('Noted.')).toBeDefined())
    await home.openSettings()
    fireEvent.click(
      await waitFor(() => home.view.getByRole('button', { name: i18n.t('chat.modelPicker.forgetKey') })),
    )
    await waitFor(() =>
      expect(home.view.queryByRole('button', { name: i18n.t('chat.modelPicker.forgetKey') })).toBeNull(),
    )
    const config = providerConfig()
    fireEvent.click(
      home.view.getByRole('button', { name: new RegExp(`^${i18n.t('chat.modelPicker.providerCustom')}`) }),
    )
    const baseUrl = await waitFor(() => {
      const input = document.querySelector('#custom-base-url')
      if (!(input instanceof HTMLInputElement)) throw new Error('Missing base URL')
      return input
    })
    fireEvent.change(baseUrl, { target: { value: config.baseUrl } })
    const modelName = document.querySelector('#custom-model-name')
    if (!(modelName instanceof HTMLInputElement)) throw new Error('Missing model name')
    fireEvent.change(modelName, { target: { value: config.model } })
    fireEvent.click(home.view.getByRole('button', { name: i18n.t('chat.modelPicker.applyButton') }))
    await waitFor(() =>
      expect(home.view.queryByRole('button', { name: i18n.t('chat.modelPicker.applyButton') })).toBeNull(),
    )
    addField('after_forget', 'TEXT')
    await afterEditorPolls(3)
    expect(providerChats).toHaveLength(1)
    expect(hostedRequests).toEqual([])
  })
})
