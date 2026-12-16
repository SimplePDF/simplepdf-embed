// @vitest-environment jsdom
import type { BridgeResult, FieldRecord } from '@simplepdf/embed'
import { useEmbed } from '@simplepdf/react-embed-pdf'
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
import { type ReactElement, useState } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_FORM_ID, type FormId, isFormId } from '../../lib/demo/forms'
import { i18n, i18nReady } from '../../lib/i18n'
import { ChatPane } from './chat_pane'

// ChatPane as the home route mounts it, on the real AI SDK and the production
// chat wiring. Two stand-ins: the editor is a cross-origin iframe jsdom cannot
// load (it answers get_fields from a list the test grows), and the hosted chat
// route answers with a scripted streamed reply. What leaves the browser is only
// observable at that route; e2e cannot script the provider's reply, and never
// mocks.
const editorFields: FieldRecord[] = []
const hostedRequests: string[] = []
// quick: the reply ends at once; open: it streams until Stop; held: it ends
// when the test calls release; submit: the model submits the form.
const hosted: { reply: 'quick' | 'open' | 'held' | 'submit'; release: () => void } = {
  reply: 'quick',
  release: () => {},
}

const submitEvents = (): string =>
  [
    { type: 'start' },
    { type: 'start-step' },
    { type: 'tool-input-start', toolCallId: 'call_submit', toolName: 'submit' },
    {
      type: 'tool-input-available',
      toolCallId: 'call_submit',
      toolName: 'submit',
      input: { downloadCopy: false },
    },
    { type: 'finish-step' },
    { type: 'finish', finishReason: 'tool-calls' },
  ]
    .map((part) => `data: ${JSON.stringify(part)}\n\n`)
    .join('')
    .concat('data: [DONE]\n\n')
// failing: how many of the next field reads fail.
const editorPolls = { count: 0, failing: 0 }
// The editor answers a submission when the test releases it.
const editorSubmits: Array<() => void> = []

const unsupported = (): Promise<BridgeResult<never>> =>
  Promise.resolve({
    success: false,
    error: { code: 'bad_request:invalid_input', message: 'Not in this test' },
  })

const editor = {
  batchSetFieldValues: unsupported,
  buildPdf: unsupported,
  createField: unsupported,
  deleteFields: unsupported,
  deletePages: unsupported,
  detectFields: unsupported,
  download: unsupported,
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
  submit: (): Promise<BridgeResult> =>
    new Promise((resolve) => editorSubmits.push(() => resolve({ success: true, data: null }))),
}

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

const hostedReply = (signal: AbortSignal | null | undefined): Response => {
  switch (hosted.reply) {
    case 'quick':
      return new Response(replyEvents(), { headers: STREAM_HEADERS })
    case 'open':
      return openReplyStream(signal)
    case 'held':
      return heldReplyStream()
    case 'submit':
      return new Response(submitEvents(), { headers: STREAM_HEADERS })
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
    { headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } },
  )

type HomeSearch = { form: FormId; lang: string; url?: string }

const Home = (): ReactElement => {
  const { form, lang, url } = homeRoute.useSearch()
  const { embedRef, actions } = useEmbed()
  embedRef.current = editor
  const tools = useEmbedTools(embedRef)
  const resetKey = url ?? `${form}:${lang}`
  const [loadedDocument, setLoadedDocument] = useState<string | null>(null)
  return (
    <>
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
  }),
  component: Home,
})

// Each test opens its own language: the history store outlives a render, and
// the conversation key holds the language.
const renderHome = async ({ form, lang }: { form: FormId; lang: string }) => {
  const router = createRouter({
    routeTree: rootRoute.addChildren([homeRoute]),
    history: createMemoryHistory({ initialEntries: [`/?form=${form}&lang=${lang}`] }),
  })
  const view = render(<RouterProvider router={router} />)
  const openForm = async (next: FormId): Promise<void> => {
    await act(() => router.navigate({ to: '/', search: { form: next, lang } }))
  }
  const loadDocument = (): void => {
    fireEvent.click(view.getByRole('button', { name: 'load document' }))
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
  return { view, openForm, loadDocument, send, pickTextTool }
}

// The field poll runs every 200 ms while its gates are open: waiting for a few
// more polls is waiting for the editor to have been read after an action.
const afterEditorPolls = async (polls: number): Promise<void> => {
  const target = editorPolls.count + polls
  await waitFor(() => expect(editorPolls.count).toBeGreaterThanOrEqual(target), { timeout: 3000 })
}

beforeAll(async () => {
  await i18nReady
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  )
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
  editorPolls.count = 0
  editorPolls.failing = 0
  editorSubmits.length = 0
  vi.spyOn(window, 'fetch').mockImplementation((_input, init) => {
    hostedRequests.push(typeof init?.body === 'string' ? init.body : '')
    return Promise.resolve(hostedReply(init?.signal))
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

describe('Submit', () => {
  const submitButton = (home: Awaited<ReturnType<typeof renderHome>>): HTMLElement =>
    home.view.getByRole('button', { name: i18n.t('toolbar.submit') })

  it('sends one submission for a double click', async () => {
    const home = await renderHome({ form: 'w4', lang: 'nl' })
    home.loadDocument()
    await waitFor(() => expect(submitButton(home)).toHaveProperty('disabled', false))
    fireEvent.click(submitButton(home))
    fireEvent.click(submitButton(home))
    await waitFor(() => expect(editorSubmits).toHaveLength(1))
    act(() => editorSubmits[0]?.())
    await waitFor(() => expect(submitButton(home)).toHaveProperty('disabled', false))
    expect(editorSubmits).toHaveLength(1)
  })

  it("sends one submission for a click while the model's submit is still running", async () => {
    const home = await renderHome({ form: 'i9', lang: 'pt' })
    home.loadDocument()
    hosted.reply = 'submit'
    await home.send('Submit it')
    await waitFor(() => expect(editorSubmits).toHaveLength(1))
    hosted.reply = 'quick'
    fireEvent.click(submitButton(home))
    act(() => editorSubmits[0]?.())
    await waitFor(() => expect(hostedRequests).toHaveLength(2))
    expect(editorSubmits).toHaveLength(1)
  })
})
