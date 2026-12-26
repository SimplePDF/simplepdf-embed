import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachEmbed } from '../src/bridge'
import { WEBMCP_TOOLS } from '../src/generated/webmcp-tools'
import { findPageDocuments, type OpenPageDocument, registerPageTools } from '../src/page-documents'

type RegisteredTool = {
  name: string
  execute: (input: unknown, options?: { signal: AbortSignal }) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>
}

const EDITOR_TOOL_NAMES: string[] = Object.values(WEBMCP_TOOLS).map(({ name }) => name)
// Set by vitest's jsdom environment.
declare const jsdom: { reconfigure: (settings: { url: string }) => void }

const PDF_BYTES = '%PDF-1.7\n'
const LIST_TOOL_NAME = 'simplepdf_embed_list_page_documents'
const OPEN_TOOL_NAME = 'simplepdf_embed_open_page_document'

// A real server per answer a customer's site gives; every request is recorded.
const site: { server: Server | null; origin: string; requests: string[]; isSignedIn: boolean; temporaryFailures: number } = {
  server: null,
  origin: '',
  requests: [],
  isSignedIn: false,
  temporaryFailures: 0,
}

const answer = (request: IncomingMessage, response: ServerResponse): void => {
  const { pathname } = new URL(request.url ?? '/', 'http://site.invalid')
  site.requests.push(`${request.method} ${pathname}`)
  const send = (status: number, contentType: string, body: string): void => {
    response.writeHead(status, { 'content-type': contentType })
    response.end(request.method === 'HEAD' ? undefined : body)
  }
  switch (pathname.replace(/^\/[^/]*\//, '/')) {
    case '/form.pdf':
      return send(200, 'application/pdf', PDF_BYTES)
    case '/octet-stream.pdf':
      return send(200, 'application/octet-stream', PDF_BYTES)
    case '/late-header.pdf':
      return send(200, 'text/plain', `\n\n${PDF_BYTES}`)
    case '/no-head.pdf':
      return request.method === 'HEAD' ? send(405, 'text/plain', '') : send(200, 'application/pdf', PDF_BYTES)
    case '/page.pdf':
      return send(200, 'text/html', '<!doctype html><title>Not a PDF</title>')
    case '/contract.pdf':
      return site.isSignedIn ? send(200, 'application/pdf', PDF_BYTES) : send(200, 'text/html', 'Sign in')
    case '/protected.pdf':
      return send(401, 'text/plain', '')
    case '/forbidden.pdf':
      return send(403, 'text/html', 'Blocked')
    case '/no-range.pdf':
      return request.method === 'HEAD' ? send(405, 'text/plain', '') : send(416, 'text/plain', '')
    case '/members.pdf':
      response.setHeader('location', 'redirected.pdf')
      return send(302, 'text/html', '')
    case '/hanging.pdf':
      return
    case '/recovering.pdf': {
      const isFailing = site.temporaryFailures > 0
      site.temporaryFailures -= isFailing && request.method === 'GET' ? 1 : 0
      return isFailing ? send(503, 'text/html', '') : send(200, 'application/pdf', PDF_BYTES)
    }
    default:
      return send(404, 'text/html', 'Not found')
  }
}

// Checks are cached per URL for the page's life: each test reads the site under a folder of its own.
const folder = { count: 0, url: '' }

beforeAll(async () => {
  const server = createServer(answer)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('The site has no TCP address')
  }
  site.server = server
  site.origin = `http://127.0.0.1:${address.port}`
  // Only the page's own site is asked.
  jsdom.reconfigure({ url: `${site.origin}/` })
})

afterAll(() => {
  site.server?.close()
})

beforeEach(() => {
  folder.count += 1
  folder.url = `${site.origin}/${folder.count}`
  site.requests.length = 0
})

const controllers: AbortController[] = []

afterEach(() => {
  for (const controller of controllers) {
    controller.abort()
  }
  controllers.length = 0
  document.body.innerHTML = ''
  Reflect.deleteProperty(document, 'modelContext')
  vi.useRealTimers()
})

const registerTools = (
  overrides: Partial<Parameters<typeof registerPageTools>[0]>,
): { tools: Map<string, RegisteredTool>; hasModelContext: boolean } => {
  const tools = new Map<string, RegisteredTool>()
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool: (tool: RegisteredTool, { signal }: { signal: AbortSignal }) => {
        tools.set(tool.name, tool)
        signal.addEventListener('abort', () => tools.delete(tool.name), { once: true })
      },
    },
  })
  const controller = new AbortController()
  controllers.push(controller)
  const hasModelContext = registerPageTools({
    getEmbed: () => null,
    hasOtherEditor: false,
    openDocument: () => Promise.resolve({ success: true, data: null }),
    openEmptyEditor: () => Promise.reject(new Error('No empty editor in this test')),
    webMCP: { enabled: true },
    signal: controller.signal,
    ...overrides,
  })
  return { tools, hasModelContext }
}

const callTool = async (tools: Map<string, RegisteredTool>, name: string, input: unknown): Promise<unknown> => {
  const toolResult = await tools.get(name)?.execute(input)
  return JSON.parse(toolResult?.content[0]?.text ?? 'null')
}

describe('findPageDocuments', () => {
  it('returns links and PDFs shown in the page, named and labelled', async () => {
    document.body.innerHTML = `
      <a href="${folder.url}/form.pdf">  Intake
        form </a>
      <a href="${folder.url}/export" download="Invoice 42.pdf" aria-label="Your invoice">Get it</a>
      <a href="${folder.url}/no-head.pdf"><img alt="Consent" src="data:,"></a>
      <iframe src="${folder.url}/form.pdf#page=2" title="Preview"></iframe>
      <embed type="application/pdf" src="${folder.url}/octet-stream.pdf">
      <object data="${folder.url}/late-header.pdf"></object>
      <a href="${folder.url}/form.pdf" class="exclude-simplepdf">Print</a>
      <a class="simplepdf" href="javascript:void(0)">Open the editor</a>
      <iframe src="${folder.url}/viewer?file=form.pdf"></iframe>
      <a href="/about">About</a>`
    // /export answers 404 here: a link that leads nowhere is left out.
    expect((await findPageDocuments(document)).map(({ id: _id, ...pageDocument }) => pageDocument)).toEqual([
      { url: `${folder.url}/form.pdf`, name: 'form.pdf', label: 'Intake form' },
      { url: `${folder.url}/no-head.pdf`, name: 'no-head.pdf', label: 'Consent' },
      { url: `${folder.url}/form.pdf#page=2`, name: 'form.pdf', label: 'Preview' },
      { url: `${folder.url}/octet-stream.pdf`, name: 'octet-stream.pdf', label: null },
      { url: `${folder.url}/late-header.pdf`, name: 'late-header.pdf', label: null },
    ])
  })

  it('leaves out what is not a PDF and keeps what the page cannot check', async () => {
    document.body.innerHTML = `
      <a href="${folder.url}/page.pdf">A web page</a>
      <a href="${folder.url}/missing.pdf">A dead link</a>
      <a href="${folder.url}/protected.pdf">Behind a sign-in</a>
      <a href="${folder.url}/forbidden.pdf">Refused by a firewall</a>
      <a href="${folder.url}/no-range.pdf">No partial download</a>
      <a href="${folder.url}/members.pdf">Sent to a sign-in page</a>
      <a href="https://partner.example/form.pdf">On another site</a>
      <a href="https://acme.simplepdf.com/documents/d8d57ec7">A SimplePDF document</a>`

    expect((await findPageDocuments(document)).map(({ label }) => label)).toEqual([
      'Behind a sign-in',
      'Refused by a firewall',
      'No partial download',
      'Sent to a sign-in page',
      'On another site',
      'A SimplePDF document',
    ])
    // A redirect can lead to another site: it is not followed.
    expect(site.requests.some((request) => request.includes('redirected'))).toBe(false)
  })

  // Anyone can post a link: a request carrying the visitor's session would act on their behalf
  // (/logout#.pdf), and one to another site would report the visit.
  it('asks nothing of another site, and never sends the cookies of the visitor', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    document.body.innerHTML = `
      <a href="${folder.url}/logout#.pdf">Posted link</a>
      <a href="https://partner.example/form.pdf">Partner</a><a href="http://localhost:1/form.pdf">Local</a>`
    await findPageDocuments(document)

    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([`${folder.url}/logout`, `${folder.url}/logout`])
    expect(fetchSpy.mock.calls.every(([, options]) => options?.credentials === 'omit')).toBe(true)
    fetchSpy.mockRestore()
  })

  it('lists a document library whole without asking its server about each document', async () => {
    document.body.innerHTML = Array.from(
      { length: 200 },
      (_, index) => `<a href="${folder.url}/library-${index}/missing.pdf">Form ${index}</a>`,
    ).join('')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const pageDocuments = await findPageDocuments(document)

    expect(new Set(fetchSpy.mock.calls.map(([url]) => url)).size).toBe(50)
    expect(pageDocuments.length).toBeGreaterThanOrEqual(150)
    fetchSpy.mockRestore()

    // One it did not check turns out to be no PDF: the agent is not sent back to the same list.
    const { tools } = registerTools()
    expect(await callTool(tools, OPEN_TOOL_NAME, { id: pageDocuments.at(-1)?.id })).toMatchObject({
      error: { code: 'not_found:document', message: expect.stringContaining('leads to no PDF') },
    })
  })

  it('asks a server once per URL, and again only after a temporary failure', async () => {
    site.temporaryFailures = 1
    document.body.innerHTML = `
      <a href="${folder.url}/form.pdf">One</a><a href="${folder.url}/form.pdf#page=2">Two</a>
      <a href="${folder.url}/recovering.pdf">Recovering</a>`
    const countRequests = (path: string): number => site.requests.filter((request) => request.endsWith(path)).length

    expect(await findPageDocuments(document)).toHaveLength(3)
    const requestsWhileFailing = countRequests('/recovering.pdf')
    expect(await findPageDocuments(document)).toHaveLength(3)
    expect(countRequests('/recovering.pdf')).toBeGreaterThan(requestsWhileFailing)
    const requestsOnceRecovered = countRequests('/recovering.pdf')
    expect(await findPageDocuments(document)).toHaveLength(3)
    expect(countRequests('/recovering.pdf')).toBe(requestsOnceRecovered)
    expect(countRequests('/form.pdf')).toBe(1)
  })

  it('lists a PDF whose address showed a sign-in page before', async () => {
    site.isSignedIn = false
    document.body.innerHTML = `<a href="${folder.url}/contract.pdf">Contract</a>`
    expect(await findPageDocuments(document)).toHaveLength(0)

    site.isSignedIn = true
    expect(await findPageDocuments(document)).toHaveLength(1)
  })

  it('keeps the id of a document when others are added before it, and never gives one id twice', async () => {
    document.body.innerHTML = `<a href="${folder.url}/form.pdf">First</a><a href="${folder.url}/form.pdf">Second</a>`
    const before = await findPageDocuments(document)
    document.body.insertAdjacentHTML('afterbegin', `<a href="${folder.url}/no-head.pdf">New</a>`)
    const after = await findPageDocuments(document)

    expect(after.slice(1).map(({ id }) => id)).toEqual(before.map(({ id }) => id))
    expect(new Set(after.map(({ id }) => id)).size).toBe(3)
  })
})

describe('registerPageTools', () => {
  it('lists the documents of the page as it is at the call, then opens the one asked for', async () => {
    const openDocument = vi.fn<OpenPageDocument>(() => Promise.resolve({ success: true, data: null }))
    const { tools } = registerTools({ openDocument })
    expect(await callTool(tools, LIST_TOOL_NAME, {})).toEqual({ success: true, data: { documents: [] } })

    document.body.innerHTML = `<a href="${folder.url}/form.pdf">Intake form</a>`
    const [pageDocument] = await findPageDocuments(document)
    expect(await callTool(tools, LIST_TOOL_NAME, {})).toEqual({ success: true, data: { documents: [pageDocument] } })
    expect(await callTool(tools, OPEN_TOOL_NAME, { id: pageDocument?.id })).toEqual({ success: true, data: {
      url: pageDocument?.url, name: 'form.pdf', label: 'Intake form', id: pageDocument?.id,
    } })
    expect(openDocument).toHaveBeenCalledExactlyOnceWith(pageDocument)
  })

  // The tool takes no address, so page content cannot talk an agent into opening one.
  it('opens nothing but a document on the page', async () => {
    const openDocument = vi.fn<OpenPageDocument>()
    const { tools } = registerTools({ openDocument })
    document.body.innerHTML = `<a href="${folder.url}/form.pdf">Intake form</a>`
    const [pageDocument] = await findPageDocuments(document)
    document.body.innerHTML = ''

    const refusals = [
      { input: { id: pageDocument?.id }, code: 'not_found:document' },
      { input: { id: `${folder.url}/form.pdf` }, code: 'not_found:document' },
      { input: { url: `${folder.url}/form.pdf` }, code: 'bad_request:invalid_input' },
      { input: { id: pageDocument?.id, url: `${folder.url}/form.pdf` }, code: 'bad_request:invalid_input' },
      { input: undefined, code: 'bad_request:invalid_input' },
    ]
    for (const { input, code } of refusals) {
      expect(await callTool(tools, OPEN_TOOL_NAME, input)).toMatchObject({ success: false, error: { code } })
    }
    expect(openDocument).not.toHaveBeenCalled()
  })

  // Opening discards the edits of the document on screen: a cancelled call must not get there.
  it('opens nothing once the call or the tools were withdrawn, and waits for no other link', async () => {
    const openDocument = vi.fn<OpenPageDocument>(() => Promise.resolve({ success: true, data: null }))
    const { tools } = registerTools({ openDocument })
    document.body.innerHTML = `
      <a href="${folder.url}/form.pdf">Intake form</a><a href="${folder.url}/hanging.pdf">Hangs</a>`
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const listing = findPageDocuments(document)
    await vi.advanceTimersByTimeAsync(5_000)
    const [form, hanging] = await listing
    vi.useRealTimers()

    const call = new AbortController()
    const cancelled = tools.get(OPEN_TOOL_NAME)?.execute({ id: hanging?.id }, { signal: call.signal })
    call.abort()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const openingForm = callTool(tools, OPEN_TOOL_NAME, { id: form?.id })
    expect(await openingForm).toMatchObject({ success: true, data: { label: 'Intake form' } })
    vi.useRealTimers()
    await expect(cancelled).rejects.toThrow()
    expect(openDocument).toHaveBeenCalledExactlyOnceWith(form)
  }, 15_000)

  it('answers a call the page withdrew its tools from, and opens nothing', async () => {
    document.body.innerHTML = `<a href="${folder.url}/form.pdf">Form</a>`
    const openDocument = vi.fn<OpenPageDocument>()
    const { tools } = registerTools({ openDocument })
    const [form] = await findPageDocuments(document)
    const openTool = tools.get(OPEN_TOOL_NAME)
    const answered = openTool?.execute({ id: form?.id })
    controllers.at(-1)?.abort()

    expect(JSON.parse((await answered)?.content[0]?.text ?? '')).toMatchObject({
      error: { code: 'unexpected:bridge_disposed' },
    })
    expect(openDocument).not.toHaveBeenCalled()
  })

  // Two copies of the package on one page: the script tag, and the SDK in the site's own bundle.
  it("leaves the editor tools to the site's own editor, and points them at the document open over it", async () => {
    vi.resetModules()
    const otherCopy = await import('../src/bridge')
    const attachReadyEditor = ({ attach, webMCP }: Pick<Parameters<typeof attachEmbed>[0], 'webMCP'> & {
      attach: typeof attachEmbed
    }) => {
      const iframe = document.body.appendChild(document.createElement('iframe'))
      const posted = vi.spyOn(iframe.contentWindow ?? window, 'postMessage').mockImplementation(() => {})
      const { embed } = attach({ getIframe: () => iframe, editorOrigin: 'https://tenant.simplepdf.com', webMCP })
      window.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({ type: 'EDITOR_READY', data: {} }),
          origin: 'https://tenant.simplepdf.com',
          source: iframe.contentWindow,
        }),
      )
      const hasReceived = (type: string): boolean => posted.mock.calls.some(([message]) => String(message).includes(type))
      return { embed, hasReceived }
    }
    const modal: { open: ReturnType<typeof attachEmbed>['embed'] | null } = { open: null }
    const { tools } = registerTools({
      getEmbed: () => modal.open,
      hasOtherEditor: true,
      webMCP: { enabled: true, exclude: ['submit'] },
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect([...tools.keys()]).toEqual([LIST_TOOL_NAME, OPEN_TOOL_NAME])

    const inline = attachReadyEditor({ attach: otherCopy.attachEmbed, webMCP: { enabled: true } })
    await vi.waitFor(() => expect(tools.size).toBe(EDITOR_TOOL_NAMES.length + 2))
    const inlineCall = callTool(tools, 'simplepdf_embed_get_fields', {})
    await vi.waitFor(() => expect(inline.hasReceived('GET_FIELDS')).toBe(true))

    const opened = attachReadyEditor({ attach: attachEmbed, webMCP: { enabled: false } })
    modal.open = opened.embed
    const modalCall = callTool(tools, 'simplepdf_embed_delete_pages', { pages: [1] })
    await vi.waitFor(() => expect(opened.hasReceived('DELETE_PAGES')).toBe(true))
    expect(inline.hasReceived('DELETE_PAGES')).toBe(false)
    // What the page withholds stays withheld on its own document, though the site's editor offers it.
    expect(await callTool(tools, 'simplepdf_embed_submit', { download_copy: false })).toMatchObject({
      error: { code: 'bad_request:event_not_allowed' },
    })
    expect(inline.hasReceived('SUBMIT')).toBe(false)
    opened.embed.lifecycle.dispose()
    inline.embed.lifecycle.dispose()
    await Promise.all([inlineCall, modalCall])
  })

  // An SDK published before 0.13.0 keeps its tools on its own document, outside the shared registry.
  it("does not answer success when the page's own editor holds the tools", async () => {
    document.body.innerHTML = `<a href="${folder.url}/form.pdf">Intake form</a>`
    const [pageDocument] = await findPageDocuments(document)
    const { tools } = registerTools({ hasOtherEditor: true })
    expect(await callTool(tools, OPEN_TOOL_NAME, { id: pageDocument?.id })).toMatchObject({
      success: false,
      error: { code: 'conflict:tools_held_by_page_editor' },
    })
  })

  it('answers when the document never loads', async () => {
    document.body.innerHTML = `<a href="${folder.url}/form.pdf">Intake form</a>`
    const [pageDocument] = await findPageDocuments(document)
    const { tools } = registerTools({ openDocument: () => new Promise(() => {}) })
    vi.useFakeTimers()
    const pendingResult = callTool(tools, OPEN_TOOL_NAME, { id: pageDocument?.id })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await pendingResult).toMatchObject({ success: false, error: { code: 'unexpected:timeout' } })
  })

  it('offers the editor tools before any editor is open, answering what to do first, then reaches the open editor', async () => {
    const iframe = document.body.appendChild(document.createElement('iframe'))
    const { embed } = attachEmbed({ getIframe: () => iframe, editorOrigin: 'https://tenant.simplepdf.com' })
    const editor: { open: typeof embed | null } = { open: null }
    const { tools } = registerTools({ getEmbed: () => editor.open })
    await vi.waitFor(() => expect(tools.size).toBe(EDITOR_TOOL_NAMES.length + 2))

    for (const name of ['simplepdf_embed_get_fields', 'simplepdf_embed_load_document']) {
      expect(await callTool(tools, name, { data_url: `${folder.url}/form.pdf` })).toMatchObject({
        success: false,
        error: { code: 'bad_request:no_document_loaded', message: expect.stringContaining(LIST_TOOL_NAME) },
      })
    }

    const posted = vi.spyOn(iframe.contentWindow ?? window, 'postMessage').mockImplementation(() => {})
    editor.open = embed
    window.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({ type: 'EDITOR_READY', data: {} }),
        origin: 'https://tenant.simplepdf.com',
        source: iframe.contentWindow,
      }),
    )
    const pendingResult = callTool(tools, 'simplepdf_embed_set_field_value', { field_id: 'f_1', value: 'Ada' })
    const request = posted.mock.calls.map(([message]) => String(message)).find((message) => message.includes('f_1'))
    expect(JSON.parse(request ?? '{}')).toMatchObject({ type: 'SET_FIELD_VALUE', data: { field_id: 'f_1', value: 'Ada' } })
    embed.lifecycle.dispose()
    expect(await pendingResult).toMatchObject({ success: false, error: { code: 'unexpected:bridge_disposed' } })
  })

  // The browser journey covers the build itself; two calls at once are a race it cannot hold open.
  it('opens one empty editor for the calls that create a PDF, and none when building is withheld', async () => {
    const opened = Promise.withResolvers<{ success: false; error: { code: 'unexpected:unknown'; message: string } }>()
    const openEmptyEditor = vi.fn(() => opened.promise)
    const { tools } = registerTools({ openEmptyEditor })
    await vi.waitFor(() => expect(tools.size).toBe(EDITOR_TOOL_NAMES.length + 2))
    const calls = ['simplepdf_embed_get_documentation', 'simplepdf_embed_build_pdf'].map((name) =>
      callTool(tools, name, { action: 'build', code: '= Form' }),
    )
    await vi.waitFor(() => expect(openEmptyEditor).toHaveBeenCalled())
    opened.resolve({ success: false, error: { code: 'unexpected:unknown', message: 'No room' } })
    for (const refusal of await Promise.all(calls)) {
      expect(refusal).toMatchObject({ success: false, error: { message: 'No room' } })
    }
    expect(openEmptyEditor).toHaveBeenCalledTimes(1)

    controllers.at(-1)?.abort()
    const { tools: withoutBuild } = registerTools({
      openEmptyEditor,
      webMCP: { enabled: true, exclude: ['buildPdf'] },
    })
    await vi.waitFor(() => expect(withoutBuild.size).toBe(EDITOR_TOOL_NAMES.length + 1))
    expect(await callTool(withoutBuild, 'simplepdf_embed_get_documentation', {})).toMatchObject({
      error: { code: 'bad_request:no_document_loaded', message: expect.not.stringContaining('build_pdf') },
    })
    expect(openEmptyEditor).toHaveBeenCalledTimes(1)
  })

  it('withholds what the page excludes, the open tool with loadDocument, and everything when WebMCP is off', async () => {
    const { tools } = registerTools({ webMCP: { enabled: true, exclude: ['loadDocument', 'submit'] } })
    const withheld = ['simplepdf_embed_load_document', 'simplepdf_embed_submit']
    await vi.waitFor(() =>
      expect([...tools.keys()].sort()).toEqual(
        [LIST_TOOL_NAME, ...EDITOR_TOOL_NAMES.filter((name) => !withheld.includes(name))].sort(),
      ),
    )
    expect(await callTool(tools, 'simplepdf_embed_get_fields', {})).toMatchObject({
      error: { code: 'bad_request:no_document_loaded', message: expect.not.stringContaining(OPEN_TOOL_NAME) },
    })
    const { tools: noTools, hasModelContext } = registerTools({ webMCP: { enabled: false } })
    expect({ size: noTools.size, hasModelContext }).toEqual({ size: 0, hasModelContext: false })
  })

  it('takes no name an editor operation publishes', () => {
    expect(EDITOR_TOOL_NAMES.filter((name) => name === LIST_TOOL_NAME || name === OPEN_TOOL_NAME)).toEqual([])
  })
})
