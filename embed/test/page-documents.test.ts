import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachEmbed } from '../src/bridge'
import { WEBMCP_TOOLS } from '../src/generated/webmcp-tools'
import { findPageDocuments, type OpenPageDocument, registerPageTools } from '../src/page-documents'

type RegisteredTool = {
  name: string
  execute: (input: unknown) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>
}

const EDITOR_TOOL_NAMES: string[] = Object.values(WEBMCP_TOOLS).map(({ name }) => name)
const PDF_BYTES = '%PDF-1.7\n'
const LIST_TOOL_NAME = 'simplepdf_embed_list_page_documents'
const OPEN_TOOL_NAME = 'simplepdf_embed_open_page_document'

// A real server per answer a customer's site gives; every request is recorded.
const site: { server: Server | null; origin: string; requests: string[]; temporaryFailures: number } = {
  server: null,
  origin: '',
  requests: [],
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
    case '/protected.pdf':
      response.setHeader('www-authenticate', 'Basic')
      return send(401, 'text/plain', '')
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
    openDocument: () => Promise.resolve({ success: true, data: null }),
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
      { url: `${folder.url}/form.pdf`, name: 'form.pdf', label: 'Intake form', verified: true },
      { url: `${folder.url}/no-head.pdf`, name: 'no-head.pdf', label: 'Consent', verified: true },
      { url: `${folder.url}/form.pdf#page=2`, name: 'form.pdf', label: 'Preview', verified: true },
      { url: `${folder.url}/octet-stream.pdf`, name: 'octet-stream.pdf', label: null, verified: true },
      { url: `${folder.url}/late-header.pdf`, name: 'late-header.pdf', label: null, verified: true },
    ])
  })

  it('leaves out what is not a PDF and keeps, unverified, what the page cannot check', async () => {
    document.body.innerHTML = `
      <a href="${folder.url}/page.pdf">A web page</a>
      <a href="${folder.url}/missing.pdf">A dead link</a>
      <a href="${folder.url}/protected.pdf">Behind a sign-in</a>
      <a href="http://127.0.0.1:1/unreachable.pdf">Unreachable</a>
      <a href="https://acme.simplepdf.com/documents/d8d57ec7">A SimplePDF document</a>`

    expect((await findPageDocuments(document)).map(({ label, verified }) => ({ label, verified }))).toEqual([
      { label: 'Behind a sign-in', verified: false },
      { label: 'Unreachable', verified: false },
      { label: 'A SimplePDF document', verified: false },
    ])
  })

  // A credentialed request answered 401 opens the browser's sign-in dialog on the visitor.
  it('stops at a 401 instead of asking again with credentials', async () => {
    document.body.innerHTML = `<a href="${folder.url}/protected.pdf">Protected</a>`
    await findPageDocuments(document)
    expect(site.requests).toEqual([`HEAD /${folder.count}/protected.pdf`])
  })

  it('asks a server once per URL, and again only after a temporary failure', async () => {
    site.temporaryFailures = 1
    document.body.innerHTML = `
      <a href="${folder.url}/form.pdf">One</a><a href="${folder.url}/form.pdf#page=2">Two</a>
      <a href="${folder.url}/recovering.pdf">Recovering</a>`
    const verifiedOf = async (): Promise<boolean[]> =>
      (await findPageDocuments(document)).map(({ verified }) => verified)

    expect(await verifiedOf()).toEqual([true, true, false])
    expect(await verifiedOf()).toEqual([true, true, true])
    expect(site.requests.filter((request) => request.endsWith('/form.pdf'))).toHaveLength(1)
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
    expect(await callTool(tools, OPEN_TOOL_NAME, { id: pageDocument?.id })).toEqual({ success: true, data: null })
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

  it('withholds what the page excludes, the open tool with loadDocument, and everything when WebMCP is off', async () => {
    const { tools } = registerTools({ webMCP: { enabled: true, exclude: ['loadDocument', 'submit'] } })
    const withheld = ['simplepdf_embed_load_document', 'simplepdf_embed_submit']
    await vi.waitFor(() =>
      expect([...tools.keys()].sort()).toEqual(
        [LIST_TOOL_NAME, ...EDITOR_TOOL_NAMES.filter((name) => !withheld.includes(name))].sort(),
      ),
    )
    const { tools: noTools, hasModelContext } = registerTools({ webMCP: { enabled: false } })
    expect({ size: noTools.size, hasModelContext }).toEqual({ size: 0, hasModelContext: false })
  })

  it('takes no name an editor operation publishes', () => {
    expect(EDITOR_TOOL_NAMES.filter((name) => name === LIST_TOOL_NAME || name === OPEN_TOOL_NAME)).toEqual([])
  })
})
