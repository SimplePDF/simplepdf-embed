import { createServer, type RequestListener, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildEditorDomain, buildEditorURL, createEmbed, EmbedConfigError, encodeContext } from '../src/mount'
import { WEBMCP_TOOLS } from '../src/generated/webmcp-tools'
import type { Embed } from '../src/types'

// Recover the document URL from ?open= the same way the editor does. Kept here so this test pins the
// CONTRACT both sides rely on - the SDK builds the ?open value and the editor reads it back - not just
// the SDK half.
const recoverDocumentUrlFromOpen = (requestUrl: string): string | null => {
  const queryStart = requestUrl.indexOf('?')
  if (queryStart === -1) return null
  const match = requestUrl.slice(queryStart + 1).match(/(?:^|&)open=(.*)$/)
  if (match === null) return null
  const rawOpenValue = match[1]
  const firstSegment = rawOpenValue.split('&')[0]
  const decode = (value: string): string => {
    try {
      return decodeURIComponent(value)
    } catch {
      return value
    }
  }
  // No raw ? in the value: it is a single query param, so a + is an encoded space. A raw ? means the
  // URL carries its own query, which is kept verbatim.
  const documentUrl = firstSegment.includes('?') ? decode(rawOpenValue) : decode(firstSegment.replace(/\+/g, ' '))
  return documentUrl === '' ? null : documentUrl
}

describe(buildEditorURL.name, () => {
  const openFallbackRoundTrip = (documentUrl: string): string | null => {
    const editorUrl = buildEditorURL({
      editorOrigin: 'https://acme.simplepdf.com',
      locale: undefined,
      encodedContext: null,
      hasDocumentUrl: false,
      openFallbackUrl: documentUrl,
    })
    const { pathname, search } = new URL(editorUrl)
    return recoverDocumentUrlFromOpen(`${pathname}${search}`)
  }

  it.each([
    'https://cdn.example.com/report.pdf',
    // A space in the consumer's URL is encoded as + by URLSearchParams; the editor must restore it.
    'https://cdn.example.com/my file.pdf',
    // A literal + is encoded as %2B (not +), so it survives as a literal +.
    'https://cdn.example.com/a+b.pdf',
    // The document URL carries its own query - the whole thing is percent-encoded, so it round-trips.
    'https://gen.example.com/doc?id=7&v=2',
    // A base64 ?context= (contains a literal +) in the document's OWN query.
    'https://gen.example.com/doc?context=eyJjdXN0b21lcklkIjoiY3VzXzlmMyIsImNpdHkiOiLQnNC+0YHQutCy0LAifQ==',
  ])('the ?open fallback URL round-trips through the editor parser: %s', (documentUrl) => {
    expect(openFallbackRoundTrip(documentUrl)).toBe(documentUrl)
  })

  it('encodes context so the submission decodes it back to the original object', () => {
    // Its base64 is unpadded and carries a '/', the shape a second percent-encoding corrupts
    const context = { customerId: 'cus_9f3', ref: 'invoice-42?>' }
    expect(btoa(JSON.stringify(context))).toMatch(/^[^=]*\/[^=]*$/)
    const editorUrl = buildEditorURL({
      editorOrigin: 'https://acme.simplepdf.com',
      locale: undefined,
      encodedContext: encodeContext(context),
      hasDocumentUrl: false,
      openFallbackUrl: 'https://cdn.example.com/f.pdf',
    })
    // The editor forwards the URL-decoded param verbatim; the submission base64-decodes it.
    const contextParam = new URL(editorUrl).searchParams.get('context')
    expect(contextParam).not.toBeNull()
    expect(JSON.parse(atob(contextParam ?? ''))).toEqual(context)
  })
})

describe(buildEditorDomain.name, () => {
  it('uses https for production base domains', () => {
    expect(buildEditorDomain({ companyIdentifier: 'acme', baseDomain: 'simplepdf.com' })).toBe('https://acme.simplepdf.com')
  })

  it('uses http for local/.nil base domains', () => {
    expect(buildEditorDomain({ companyIdentifier: 'acme', baseDomain: 'localhost:3000' })).toBe('http://acme.localhost:3000')
    expect(buildEditorDomain({ companyIdentifier: 'acme', baseDomain: 'acme.nil' })).toBe('http://acme.acme.nil')
  })
})

describe(encodeContext.name, () => {
  it('returns null for undefined context', () => {
    expect(encodeContext(undefined)).toBeNull()
  })

  it('returns null (does not throw) on a non-Latin1 context (btoa limitation)', () => {
    expect(encodeContext({ name: 'café 😀 日本' })).toBeNull()
  })
})

describe(createEmbed.name, () => {
  const mounted: Embed[] = []

  afterEach(() => {
    for (const embed of mounted) {
      embed.lifecycle.dispose()
    }
    mounted.length = 0
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  // Defaults companyIdentifier so the document/target tests stay terse; pass companyIdentifier to override.
  const mount = (args: Omit<Parameters<typeof createEmbed>[0], 'companyIdentifier'> & { companyIdentifier?: string }): Embed => {
    const embed = createEmbed({ companyIdentifier: 'acme', ...args })
    mounted.push(embed)
    return embed
  }

  it('throws EmbedConfigError when the target selector matches nothing', () => {
    expect(() => mount({ target: '#missing' })).toThrow(EmbedConfigError)
  })

  it('throws EmbedConfigError for an invalid companyIdentifier', () => {
    document.body.innerHTML = '<div id="root"></div>'
    expect(() => mount({ target: '#root', companyIdentifier: 'Not A Label' })).toThrow(/DNS label/)
  })

  // Mount with a document source against a fresh root (most document tests only
  // care that construction does/doesn't throw synchronously).
  const mountWith = (doc: Parameters<typeof createEmbed>[0]['document']): Embed => {
    document.body.innerHTML = '<div id="root"></div>'
    return mount({ target: '#root', document: doc })
  }

  // --- Accepts (we don't gatekeep) -----------------------------------------

  it('accepts an http document url (mixed-content is the browser\'s gate, not ours)', () => {
    expect(() => mountWith({ url: 'http://example.com/a.pdf' })).not.toThrow()
  })

  it('accepts a credentialed document url (routes through the editor ?open loader)', () => {
    expect(() => mountWith({ url: 'https://user:pass@example.com/a.pdf' })).not.toThrow()
  })

  it('accepts a Blob via { file }', () => {
    const file = new File(['%PDF-1.4'], 'form.pdf', { type: 'application/pdf' })
    expect(() => mountWith({ file })).not.toThrow()
  })

  it('accepts a data URL via { dataUrl }', () => {
    expect(() => mountWith({ dataUrl: 'data:application/pdf;base64,AAAA' })).not.toThrow()
  })

  // --- Rejects with a message that names the right arm ----------------------

  it('rejects a non-http(s) url scheme', () => {
    expect(() => mountWith({ url: 'ftp://example.com/a.pdf' })).toThrow('http(s)')
  })

  it('tells you to use { file } when a Blob is passed to url', () => {
    const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => mountWith({ url: blob })).toThrow('document: { file }')
  })

  it('tells you to use { dataUrl } when a data URL is passed to url', () => {
    expect(() => mountWith({ url: 'data:application/pdf;base64,AAAA' })).toThrow('document: { dataUrl }')
  })

  it('tells you to use { file } when a blob: URL is passed to url', () => {
    expect(() => mountWith({ url: 'blob:https://example.com/abc' })).toThrow('document: { file }')
  })

  it('tells you to use a url/dataUrl when a string is passed to file', () => {
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => mountWith({ file: 'https://example.com/a.pdf' })).toThrow('document: { url }')
  })

  it('tells you to use { file } when a Blob is passed to dataUrl', () => {
    const blob = new Blob(['x'], { type: 'application/pdf' })
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => mountWith({ dataUrl: blob })).toThrow('document: { file }')
  })

  it('rejects a document with no source arm', () => {
    expect(() => mountWith({})).toThrow('exactly one source')
  })

  it('rejects a document with more than one source arm', () => {
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => mountWith({ url: 'https://x.com/a.pdf', dataUrl: 'data:application/pdf;base64,AAAA' })).toThrow(
      'exactly one source',
    )
  })

  it('accepts the reserved "embed" companyIdentifier (reserved-portal rejection is WEM-only)', () => {
    document.body.innerHTML = '<div id="root"></div>'
    expect(() => mount({ target: '#root', companyIdentifier: 'embed' })).not.toThrow()
  })

  it('mounts an iframe under the target with the locale + context in the URL', () => {
    document.body.innerHTML = '<div id="root"></div>'
    mount({ target: '#root', companyIdentifier: 'acme', locale: 'fr', context: { a: 1 } })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error('expected an iframe under the target')
    }
    const src = new URL(iframe.src)
    expect(src.origin).toBe('https://acme.simplepdf.com')
    expect(src.pathname).toBe('/fr/editor')
    expect(src.searchParams.get('context')).not.toBeNull()
  })

  it('navigates straight to a SimplePDF documents URL (preserving its query, appending context, bridging to its own subdomain)', () => {
    document.body.innerHTML = '<div id="root"></div>'
    mount({
      target: '#root',
      companyIdentifier: 'acme',
      context: { a: 1 },
      document: { url: 'https://demo.simplepdf.com/documents/abc-123?link=p-9' },
    })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error('expected an iframe under the target')
    }
    const src = new URL(iframe.src)
    // Bridges to the URL's own subdomain (demo), not the configured companyIdentifier (acme).
    expect(src.origin).toBe('https://demo.simplepdf.com')
    expect(src.pathname).toBe('/documents/abc-123')
    expect(src.searchParams.get('link')).toBe('p-9')
    expect(src.searchParams.get('context')).not.toBeNull()
    // It is a direct navigation, not the host-fetch /editor path.
    expect(src.searchParams.get('loadingPlaceholder')).toBeNull()
  })

  it('treats a /documents/ url off the base-domain family as a normal PDF url (builds /editor)', () => {
    document.body.innerHTML = '<div id="root"></div>'
    mount({ target: '#root', companyIdentifier: 'acme', document: { url: 'https://evil.com/documents/abc-123' } })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error('expected an iframe under the target')
    }
    const src = new URL(iframe.src)
    expect(src.origin).toBe('https://acme.simplepdf.com')
    expect(src.pathname).toBe('/en/editor')
  })

  it('does not direct-load a documents URL on a nested subdomain (one tenant label only)', () => {
    document.body.innerHTML = '<div id="root"></div>'
    mount({ target: '#root', companyIdentifier: 'acme', document: { url: 'https://a.b.simplepdf.com/documents/abc' } })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error('expected an iframe under the target')
    }
    // a.b.simplepdf.com is two labels above the base domain → not a tenant documents
    // URL → falls back to the configured tenant's /editor host-fetch path.
    expect(new URL(iframe.src).origin).toBe('https://acme.simplepdf.com')
    expect(new URL(iframe.src).pathname).toBe('/en/editor')
  })

  it('does not direct-load a documents URL at the apex base domain (a tenant subdomain is required)', () => {
    document.body.innerHTML = '<div id="root"></div>'
    mount({ target: '#root', companyIdentifier: 'acme', document: { url: 'https://simplepdf.com/documents/abc' } })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error('expected an iframe under the target')
    }
    expect(new URL(iframe.src).pathname).toBe('/en/editor')
  })

  it('does not direct-load a documents URL with extra path segments (anchored /documents/<id>)', () => {
    document.body.innerHTML = '<div id="root"></div>'
    mount({
      target: '#root',
      companyIdentifier: 'acme',
      document: { url: 'https://demo.simplepdf.com/documents/abc/extra' },
    })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error('expected an iframe under the target')
    }
    expect(new URL(iframe.src).pathname).toBe('/en/editor')
  })

  it('removes the iframe it created on dispose', () => {
    document.body.innerHTML = '<div id="root"></div>'
    const embed = createEmbed({ target: '#root', companyIdentifier: 'acme' })
    expect(document.querySelector('#root iframe')).not.toBeNull()
    embed.lifecycle.dispose()
    expect(document.querySelector('#root iframe')).toBeNull()
  })

  it('holds the initial LOAD_DOCUMENT, as given at mount, until the editor answers a readiness probe', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div id="root"></div>'
    const embedDocument = { dataUrl: 'data:application/pdf;base64,AAAA', name: 'first.pdf' }
    mount({ target: '#root', document: embedDocument })
    embedDocument.name = 'other.pdf'
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement) || iframe.contentWindow === null) {
      throw new Error('expected an iframe with a contentWindow')
    }
    const contentWindow = iframe.contentWindow
    const posted: { type: string; request_id: string; data: unknown }[] = []
    vi.spyOn(contentWindow, 'postMessage').mockImplementation((message: unknown) => {
      if (typeof message === 'string') {
        posted.push(JSON.parse(message))
      }
    })
    // Readiness reached with NO EDITOR_READY / DOCUMENT_LOADED event, only a probe answer.
    await vi.advanceTimersByTimeAsync(500)
    expect(posted.some((message) => message.type === 'LOAD_DOCUMENT')).toBe(false)
    const probe = posted.find((message) => message.type === 'GET_FIELDS')
    if (probe === undefined) {
      throw new Error('expected a readiness probe')
    }
    window.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'REQUEST_RESULT',
          data: { request_id: probe.request_id, result: { success: true, data: { fields: [] } } },
        }),
        origin: 'https://acme.simplepdf.com',
        source: contentWindow,
      }),
    )
    expect(posted.find((message) => message.type === 'LOAD_DOCUMENT')).toMatchObject({ data: { name: 'first.pdf' } })
  })

  // The mount's own load gets a fresh 60 s once posted; every other action's 60 s runs from the call.
  it('gives the initial LOAD_DOCUMENT its full timeout after a slow boot', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div id="root"></div>'
    const error = vi.fn()
    mount({
      target: '#root',
      document: { dataUrl: 'data:application/pdf;base64,AAAA' },
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error },
    })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement) || iframe.contentWindow === null) {
      throw new Error('expected an iframe with a contentWindow')
    }
    const contentWindow = iframe.contentWindow
    const posted: { type: string; request_id: string }[] = []
    vi.spyOn(contentWindow, 'postMessage').mockImplementation((message: unknown) => {
      if (typeof message === 'string') {
        posted.push(JSON.parse(message))
      }
    })
    const reply = (requestId: string, result: unknown): void => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({ type: 'REQUEST_RESULT', data: { request_id: requestId, result } }),
          origin: 'https://acme.simplepdf.com',
          source: contentWindow,
        }),
      )
    }
    await vi.advanceTimersByTimeAsync(40_000)
    const probe = posted.filter((message) => message.type === 'GET_FIELDS').at(-1)
    if (probe === undefined) {
      throw new Error('expected a readiness probe')
    }
    reply(probe.request_id, { success: false, error: { code: 'bad_request:no_document_loaded', message: 'No document' } })
    const loadDocument = posted.find((message) => message.type === 'LOAD_DOCUMENT')
    if (loadDocument === undefined) {
      throw new Error('expected LOAD_DOCUMENT once the editor answered')
    }
    await vi.advanceTimersByTimeAsync(40_000)
    reply(loadDocument.request_id, { success: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(error).not.toHaveBeenCalled()
  })

  // A host can build the embed off-DOM (a modal, a framework component) and insert it a task later.
  it.each([
    {
      target: 'a container',
      makeTarget: (): { target: HTMLElement; attach: () => void } => {
        const container = document.createElement('div')
        return { target: container, attach: () => document.body.appendChild(container) }
      },
    },
    {
      target: 'an existing iframe',
      makeTarget: (): { target: HTMLElement; attach: () => void } => {
        const iframe = document.createElement('iframe')
        iframe.src = 'https://acme.simplepdf.com/editor'
        return { target: iframe, attach: () => document.body.appendChild(iframe) }
      },
    },
  ])('loads the initial document when $target is inserted into the page after createEmbed', async ({ makeTarget }) => {
    vi.useFakeTimers()
    const { target, attach } = makeTarget()
    mount({ target, document: { dataUrl: 'data:application/pdf;base64,AAAA' } })
    await vi.advanceTimersByTimeAsync(0)
    attach()
    const iframe = target instanceof HTMLIFrameElement ? target : target.querySelector('iframe')
    if (iframe === null || iframe.contentWindow === null) {
      throw new Error('expected an iframe with a contentWindow once inserted')
    }
    const contentWindow = iframe.contentWindow
    const posted: { type: string; request_id: string }[] = []
    vi.spyOn(contentWindow, 'postMessage').mockImplementation((message: unknown) => {
      if (typeof message === 'string') {
        posted.push(JSON.parse(message))
      }
    })
    await vi.advanceTimersByTimeAsync(500)
    const probe = posted.find((message) => message.type === 'GET_FIELDS')
    if (probe === undefined) {
      throw new Error('expected a readiness probe once inserted')
    }
    window.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'REQUEST_RESULT',
          data: { request_id: probe.request_id, result: { success: false, error: { code: 'bad_request:no_document_loaded', message: 'No document' } } },
        }),
        origin: 'https://acme.simplepdf.com',
        source: contentWindow,
      }),
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(posted.some((message) => message.type === 'LOAD_DOCUMENT')).toBe(true)
  })

  it('loads the initial document even if the page modelContext accessor throws', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'modelContext', {
      configurable: true,
      get: () => {
        throw new Error('runtime broke')
      },
    })
    try {
      document.body.innerHTML = '<div id="root"></div>'
      mount({ target: '#root', document: { dataUrl: 'data:application/pdf;base64,AAAA' }, webMCP: { enabled: true } })
      const iframe = document.querySelector('#root iframe')
      if (!(iframe instanceof HTMLIFrameElement) || iframe.contentWindow === null) {
        throw new Error('expected an iframe with a contentWindow')
      }
      const contentWindow = iframe.contentWindow
      const posted: { type: string; request_id: string }[] = []
      vi.spyOn(contentWindow, 'postMessage').mockImplementation((message: unknown) => {
        if (typeof message === 'string') {
          posted.push(JSON.parse(message))
        }
      })
      await vi.advanceTimersByTimeAsync(500)
      answerEditorReady(iframe)
      expect(posted.some((message) => message.type === 'LOAD_DOCUMENT')).toBe(true)
    } finally {
      Reflect.deleteProperty(document, 'modelContext')
    }
  })

  it('does not report a failed load when disposed while the initial LOAD_DOCUMENT is held', async () => {
    document.body.innerHTML = '<div id="root"></div>'
    const error = vi.fn()
    const embed = mount({
      target: '#root',
      document: { dataUrl: 'data:application/pdf;base64,AAAA' },
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error },
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    embed.lifecycle.dispose()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(error).not.toHaveBeenCalled()
  })

  // The host fetch is held open by hand so the caller's load lands while it is in flight.
  type HostFetchOutcome = { response: Response } | { error: Error }
  const deferredFetch = (): { settle: (outcome: HostFetchOutcome) => void; signal: () => AbortSignal | undefined } => {
    const settlers: Array<(outcome: HostFetchOutcome) => void> = []
    const signals: AbortSignal[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
      if (init?.signal) {
        signals.push(init.signal)
      }
      return new Promise<Response>((resolve, reject) => {
        settlers.push((outcome) => ('response' in outcome ? resolve(outcome.response) : reject(outcome.error)))
      })
    })
    return { settle: (outcome) => settlers.forEach((settle) => settle(outcome)), signal: () => signals[0] }
  }

  const answerEditorReady = (iframe: HTMLIFrameElement): void => {
    window.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify({ type: 'EDITOR_READY', data: {} }), origin: 'https://acme.simplepdf.com', source: iframe.contentWindow }),
    )
  }

  type Posted = { type: string; request_id: string; data: unknown }
  // Mounts into #root and records every message posted to the editor iframe.
  const mountCapturingPosts = (args: Omit<Parameters<typeof mount>[0], 'target'>): { embed: Embed; iframe: HTMLIFrameElement; posted: Posted[] } => {
    document.body.innerHTML = '<div id="root"></div>'
    const embed = mount({ target: '#root', ...args })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement) || iframe.contentWindow === null) {
      throw new Error('expected an iframe with a contentWindow')
    }
    const posted: Posted[] = []
    vi.spyOn(iframe.contentWindow, 'postMessage').mockImplementation((message: unknown) => {
      if (typeof message === 'string') {
        posted.push(JSON.parse(message))
      }
    })
    return { embed, iframe, posted }
  }

  const loadedDataUrl = (posted: Posted[]): string =>
    JSON.stringify(posted.find((message) => message.type === 'LOAD_DOCUMENT') ?? null)

  const replyFromEditor = (iframe: HTMLIFrameElement, requestId: string | undefined, result: unknown): void => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({ type: 'REQUEST_RESULT', data: { request_id: requestId, result } }),
        origin: 'https://acme.simplepdf.com',
        source: iframe.contentWindow,
      }),
    )
  }

  // Resolves once every FileReader read started so far has finished.
  const fileReadsSettled = (): (() => Promise<void>) => {
    const reads: Array<Promise<void>> = []
    const readAsDataURL = FileReader.prototype.readAsDataURL
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader, blob: Blob) {
      reads.push(new Promise((resolve) => this.addEventListener('loadend', () => resolve(), { once: true })))
      readAsDataURL.call(this, blob)
    })
    return async () => {
      await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0))
      await Promise.all(reads)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  type FakeTool = { name: string; execute: (input: unknown) => Promise<unknown> }
  const registeredTools: FakeTool[] = []
  const installFakeModelContext = (): void => {
    registeredTools.length = 0
    Object.defineProperty(document, 'modelContext', { configurable: true, value: { registerTool: (tool: FakeTool) => registeredTools.push(tool) } })
  }

  const callers = [
    {
      caller: 'the loadDocument action',
      webMCP: false,
      loadOwnDocument: async (embed: Embed): Promise<void> => {
        void embed.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' })
      },
    },
    {
      caller: 'the load_document WebMCP tool',
      webMCP: true,
      loadOwnDocument: async (): Promise<void> => {
        const loadTool = (): FakeTool | undefined => registeredTools.find((tool) => tool.name === WEBMCP_TOOLS.loadDocument.name)
        await vi.waitFor(() => expect(loadTool()).toBeDefined())
        void loadTool()?.execute({ data_url: 'data:application/pdf;base64,BBBB' })
      },
    },
  ]
  const hostFetchOutcomes = [
    {
      outcome: 'resolves',
      readsTheDocument: true,
      hostFetch: (): HostFetchOutcome => ({ response: new Response('%PDF-1.4', { headers: { 'content-type': 'application/pdf' } }) }),
    },
    { outcome: 'fails', readsTheDocument: false, hostFetch: (): HostFetchOutcome => ({ error: new TypeError('Failed to fetch') }) },
  ]
  it.each(callers.flatMap((caller) => hostFetchOutcomes.map((hostFetchOutcome) => ({ ...caller, ...hostFetchOutcome }))))(
    'lets $caller supersede the initial document whose host fetch then $outcome',
    async ({ webMCP, loadOwnDocument, hostFetch, readsTheDocument }) => {
      const fetchControl = deferredFetch()
      const readsSettled = fileReadsSettled()
      if (webMCP) {
        installFakeModelContext()
      }
      try {
        const { embed, iframe, posted } = mountCapturingPosts({ document: { url: 'https://cdn.example.com/slow.pdf' }, webMCP: { enabled: webMCP } })
        const srcAtMount = iframe.src
        answerEditorReady(iframe)
        await loadOwnDocument(embed)
        expect(fetchControl.signal()?.aborted).toBe(true)
        fetchControl.settle(hostFetch())
        if (readsTheDocument) {
          await readsSettled()
        } else {
          await new Promise((resolve) => setTimeout(resolve, 0))
        }
        expect(posted.filter((message) => message.type === 'LOAD_DOCUMENT')).toMatchObject([{ data: { data_url: 'data:application/pdf;base64,BBBB' } }])
        expect(iframe.src).toBe(srcAtMount)
      } finally {
        Reflect.deleteProperty(document, 'modelContext')
      }
    },
  )

  // A link carries its file name percent-encoded; the editor shows, downloads and submits the name it is given
  it.each([
    { url: 'https://cdn.example.com/forms/Formul%C3%A1rio%20de%20inscri%C3%A7%C3%A3o.pdf?sig=a%2Fb', name: 'Formulário de inscrição.pdf' },
    { url: 'https://cdn.example.com/forms/100%zz.pdf', name: '100%zz.pdf' },
    { url: 'https://storage.example.com/v0/b/app/o/forms%2Fw9.pdf?alt=media', name: 'w9.pdf' },
  ])('names a url document $name, its link file name decoded', async ({ url, name }) => {
    const fetchControl = deferredFetch()
    const readsSettled = fileReadsSettled()
    const { iframe, posted } = mountCapturingPosts({ document: { url } })
    answerEditorReady(iframe)
    fetchControl.settle({ response: new Response('%PDF-1.4', { headers: { 'content-type': 'application/pdf' } }) })
    await readsSettled()
    expect(posted.filter((message) => message.type === 'LOAD_DOCUMENT')).toMatchObject([{ data: { name } }])
  })

  it.each([
    {
      caller: 'the getFields action',
      webMCP: false,
      callOther: async (embed: Embed): Promise<void> => {
        void embed.actions.getFields()
      },
    },
    {
      caller: 'the get_documentation WebMCP tool',
      webMCP: true,
      callOther: async (): Promise<void> => {
        const documentationTool = (): FakeTool | undefined => registeredTools.find((tool) => tool.name === WEBMCP_TOOLS.getDocumentation.name)
        await vi.waitFor(() => expect(documentationTool()).toBeDefined())
        void documentationTool()?.execute({})
      },
    },
  ])('leaves the initial document loading when $caller is called meanwhile', async ({ webMCP, callOther }) => {
    const fetchControl = deferredFetch()
    const readsSettled = fileReadsSettled()
    if (webMCP) {
      installFakeModelContext()
    }
    try {
      const { embed, iframe, posted } = mountCapturingPosts({ document: { url: 'https://cdn.example.com/slow.pdf' }, webMCP: { enabled: webMCP } })
      answerEditorReady(iframe)
      await callOther(embed)
      expect(fetchControl.signal()?.aborted).toBe(false)
      fetchControl.settle({ response: new Response('%PDF-1.4', { headers: { 'content-type': 'application/pdf' } }) })
      await readsSettled()
      await vi.waitFor(() => expect(posted.some((message) => message.type === 'LOAD_DOCUMENT')).toBe(true))
    } finally {
      Reflect.deleteProperty(document, 'modelContext')
    }
  })

  it('lets a caller loadDocument supersede the initial document of an existing <iframe> target', async () => {
    const fetchControl = deferredFetch()
    const readsSettled = fileReadsSettled()
    const target = document.createElement('iframe')
    target.src = 'https://acme.simplepdf.com/editor'
    document.body.appendChild(target)
    const embed = mount({ target, document: { url: 'https://cdn.example.com/slow.pdf' } })
    if (target.contentWindow === null) {
      throw new Error('expected a contentWindow')
    }
    const posted: { type: string; data: unknown }[] = []
    vi.spyOn(target.contentWindow, 'postMessage').mockImplementation((message: unknown) => {
      if (typeof message === 'string') {
        posted.push(JSON.parse(message))
      }
    })
    answerEditorReady(target)
    void embed.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' })
    expect(fetchControl.signal()?.aborted).toBe(true)
    fetchControl.settle({ response: new Response('%PDF-1.4', { headers: { 'content-type': 'application/pdf' } }) })
    await readsSettled()
    expect(posted.filter((message) => message.type === 'LOAD_DOCUMENT')).toMatchObject([{ data: { data_url: 'data:application/pdf;base64,BBBB' } }])
  })

  it.each([
    { timing: 'before the editor rejects it', reloadsInsideReplyLog: false },
    { timing: 'inside the log of its rejection', reloadsInsideReplyLog: true },
  ])('still reports a failure of an initial document that reached the editor when a caller reloads $timing', async ({ reloadsInsideReplyLog }) => {
    const error = vi.fn()
    const reload = (): void => {
      void embed.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' })
    }
    const info = (event: string): void => {
      if (reloadsInsideReplyLog && event === 'iframe.request_received') {
        reload()
      }
    }
    const { embed, iframe, posted } = mountCapturingPosts({
      document: { dataUrl: 'data:application/pdf;base64,AAAA' },
      logger: { debug: () => {}, info, warn: () => {}, error },
    })
    answerEditorReady(iframe)
    await vi.waitFor(() => expect(posted.some((message) => message.type === 'LOAD_DOCUMENT')).toBe(true))
    if (!reloadsInsideReplyLog) {
      reload()
    }
    replyFromEditor(iframe, posted.find((message) => message.type === 'LOAD_DOCUMENT')?.request_id, {
      success: false,
      error: { code: 'bad_request:failed_to_load_document', message: 'Unreadable PDF' },
    })
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith('load_document_failed', expect.objectContaining({ code: 'bad_request:failed_to_load_document' })))
  })

  it('still reports an initial document that timed out unposted when consumer code reloads inside the timeout log', async () => {
    vi.useFakeTimers()
    document.body.innerHTML = '<div id="root"></div>'
    const error = vi.fn((event: string): void => {
      if (event === 'iframe.request_timed_out') {
        void embed.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' })
      }
    })
    const embed = mount({
      target: '#root',
      document: { dataUrl: 'data:application/pdf;base64,AAAA' },
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error },
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(error).toHaveBeenCalledWith('load_document_failed', expect.objectContaining({ code: 'unexpected:timeout' }))
  })

  it('lets a caller load that fails before it is posted still supersede the initial document', async () => {
    const fetchControl = deferredFetch()
    const { embed, iframe, posted } = mountCapturingPosts({ document: { url: 'https://cdn.example.com/slow.pdf' } })
    const srcAtMount = iframe.src
    answerEditorReady(iframe)
    // A BigInt cannot be serialized, so this load is refused before it is posted.
    const unserializable = { dataUrl: 'data:application/pdf;base64,BBBB', unserializable: 123n }
    expect(await embed.actions.loadDocument(unserializable)).toMatchObject({ success: false, error: { code: 'unexpected:unknown' } })
    expect(fetchControl.signal()?.aborted).toBe(true)
    fetchControl.settle({ error: new TypeError('Failed to fetch') })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(posted.filter((message) => message.type === 'LOAD_DOCUMENT')).toEqual([])
    expect(iframe.src).toBe(srcAtMount)
  })

  it('posts only the caller document when it loads one while the initial load is held', async () => {
    const info = vi.fn()
    const { embed, iframe, posted } = mountCapturingPosts({
      document: { dataUrl: 'data:application/pdf;base64,AAAA' },
      logger: { debug: () => {}, info, warn: () => {}, error: () => {} },
    })
    await vi.waitFor(() => expect(info).toHaveBeenCalledWith('iframe.request_held_until_ready', expect.objectContaining({ type: 'LOAD_DOCUMENT' })))
    void embed.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' })
    answerEditorReady(iframe)
    expect(posted.filter((message) => message.type === 'LOAD_DOCUMENT')).toMatchObject([{ data: { data_url: 'data:application/pdf;base64,BBBB' } }])
  })

  // The caller's load cancels the ?open fallback, so nothing the editor already received is reported lost to a reload.
  it('leaves an action already sent and the caller load to their replies when the superseded host fetch then fails', async () => {
    const fetchControl = deferredFetch()
    const { embed, iframe, posted } = mountCapturingPosts({ document: { url: 'https://cdn.example.com/slow.pdf' } })
    answerEditorReady(iframe)
    const documentation = embed.actions.getDocumentation()
    const callerLoad = embed.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' })
    fetchControl.settle({ error: new TypeError('Failed to fetch') })
    await new Promise((resolve) => setTimeout(resolve, 0))
    replyFromEditor(iframe, posted.find((message) => message.type === 'GET_DOCUMENTATION')?.request_id, { success: true, data: { kind: 'index', topics: [] } })
    replyFromEditor(iframe, posted.find((message) => message.type === 'LOAD_DOCUMENT')?.request_id, { success: true })
    expect(await documentation).toEqual({ success: true, data: { kind: 'index', topics: [] } })
    expect(await callerLoad).toEqual({ success: true, data: null })
  })

  it('still reports an initial document that cannot be serialized when consumer code loads one inside the refusal log', async () => {
    const error = vi.fn()
    const loadOnRefusal = (event: string): void => {
      if (event === 'iframe.request_not_posted') {
        void embedRef.embed?.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' })
      }
    }
    const embedRef: { embed: Embed | null } = { embed: null }
    const initialDocument = { dataUrl: 'data:application/pdf;base64,AAAA', page: 1 }
    // An untyped JavaScript caller can pass a BigInt page, which JSON cannot serialize.
    Reflect.set(initialDocument, 'page', 1n)
    document.body.innerHTML = '<div id="root"></div>'
    embedRef.embed = mount({ target: '#root', document: initialDocument, logger: { debug: () => {}, info: () => {}, warn: loadOnRefusal, error } })
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith('load_document_failed', expect.objectContaining({ code: 'unexpected:unknown' })))
  })

  // Real local servers: vitest's fetch is Node's, so a host that stalls is reproduced for real.
  // Only setTimeout/clearTimeout are faked, which also drive the servers' own delays.
  describe('host document fetch deadline', () => {
    const servers: Server[] = []

    afterEach(() => {
      for (const server of servers) {
        server.closeAllConnections()
        server.close()
      }
      servers.length = 0
    })

    const serve = async (handler: RequestListener): Promise<string> => {
      const server = createServer(handler)
      servers.push(server)
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (address === null || typeof address === 'string') {
        throw new Error('expected a TCP address')
      }
      return `http://127.0.0.1:${address.port}/form.pdf`
    }

    // Lets real socket I/O complete between fake-timer steps.
    const settleIo = async (): Promise<void> => {
      for (const _round of Array.from({ length: 100 })) {
        await new Promise((resolve) => setImmediate(resolve))
      }
    }

    const mountWithUrl = (url: string): ReturnType<typeof mountCapturingPosts> => {
      const mounted = mountCapturingPosts({ document: { url } })
      answerEditorReady(mounted.iframe)
      return mounted
    }

    // Headers at once, first bytes at 20s, then nothing: the bytes must move the deadline to 50s.
    it.each([
      { stall: 'after its first bytes', sendsBody: true, fallbackAtMs: 50_000 },
      { stall: 'before its headers', sendsBody: false, fallbackAtMs: 30_000 },
    ])('falls back to the editor ?open loader when the host stalls $stall for 30s', async ({ sendsBody, fallbackAtMs }) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const url = await serve((_request, response) => {
        if (sendsBody) {
          response.writeHead(200, { 'content-type': 'application/pdf' })
          response.flushHeaders()
          setTimeout(() => response.write('%PDF-1.4'), 20_000)
        }
      })
      const { iframe } = mountWithUrl(url)
      for (const _step of Array.from({ length: (fallbackAtMs - 5_000) / 5_000 })) {
        await settleIo()
        await vi.advanceTimersByTimeAsync(5_000)
      }
      await settleIo()
      await vi.advanceTimersByTimeAsync(4_999)
      expect(recoverDocumentUrlFromOpen(iframe.src)).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      await settleIo()
      expect(recoverDocumentUrlFromOpen(iframe.src)).toBe(url)
    })

    it('reports a stalled host on an existing <iframe> target, which is never re-navigated', async () => {
      const url = await serve(() => {})
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const target = document.createElement('iframe')
      target.src = 'https://acme.simplepdf.com/editor'
      document.body.appendChild(target)
      const error = vi.fn()
      mount({ target, document: { url }, logger: { debug: () => {}, info: () => {}, warn: () => {}, error } })
      await settleIo()
      await vi.advanceTimersByTimeAsync(30_000)
      await settleIo()
      expect(error).toHaveBeenCalledWith('load_document_failed', expect.objectContaining({ code: 'unexpected:unknown' }))
      expect(target.src).toBe('https://acme.simplepdf.com/editor')
    })

    // Headers 25s in, then the body 25s after them: 50s in total, but never 30s without progress.
    it.each([
      { pace: 'late headers, then late bytes', writes: [{ atMs: 25_000, chunk: null }, { atMs: 50_000, chunk: '%PDF-1.4' }] },
      {
        pace: 'one chunk every 20s',
        writes: [
          { atMs: 0, chunk: null },
          { atMs: 20_000, chunk: '%PDF' },
          { atMs: 40_000, chunk: '-1.4' },
          { atMs: 60_000, chunk: ' %%EOF' },
        ],
      },
    ])('loads a host document that keeps making progress ($pace)', async ({ writes }) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const lastWriteAtMs = Math.max(...writes.map(({ atMs }) => atMs))
      const url = await serve((_request, response) => {
        for (const { atMs, chunk } of writes) {
          setTimeout(() => {
            if (chunk === null) {
              response.writeHead(200, { 'content-type': 'application/pdf' })
              response.flushHeaders()
            } else {
              response.write(chunk)
            }
            if (atMs === lastWriteAtMs) {
              response.end()
            }
          }, atMs)
        }
      })
      const { embed, iframe, posted } = mountWithUrl(url)
      for (const _step of Array.from({ length: lastWriteAtMs / 5_000 + 1 })) {
        await settleIo()
        await vi.advanceTimersByTimeAsync(5_000)
      }
      await vi.waitFor(() => expect(posted.some((message) => message.type === 'LOAD_DOCUMENT')).toBe(true))
      expect(recoverDocumentUrlFromOpen(iframe.src)).toBeNull()
      // Nothing of the host fetch outlives it: once the embed is gone, no timer is left.
      embed.lifecycle.dispose()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('never falls back for an initial document a caller has superseded while its host stalls', async () => {
      const url = await serve(() => {})
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { embed, iframe } = mountWithUrl(url)
      const srcAtMount = iframe.src
      await settleIo()
      void embed.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' })
      await vi.advanceTimersByTimeAsync(31_000)
      await settleIo()
      expect(iframe.src).toBe(srcAtMount)
    })
  })

  // A FileReader failure is injected: jsdom reads any Blob successfully.
  it('reports a document file that cannot be read instead of failing silently', async () => {
    vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      this.dispatchEvent(new ProgressEvent('error'))
    })
    const error = vi.fn()
    document.body.innerHTML = '<div id="root"></div>'
    mount({ target: '#root', document: { file: new Blob(['%PDF-1.4']) }, logger: { debug: () => {}, info: () => {}, warn: () => {}, error } })
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith('load_document_failed', expect.objectContaining({ code: 'unexpected:unknown' })))
  })

  // jsdom has no cross-origin fetch to fail for real, so the host-fetch failure (CORS) is injected.
  it('falls back to the editor ?open loader, with the URL given at mount, as soon as the host fetch fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    document.body.innerHTML = '<div id="root"></div>'
    const embedDocument = { url: 'https://cdn.example.com/form.pdf' }
    mount({ target: '#root', document: embedDocument })
    embedDocument.url = 'https://cdn.example.com/other.pdf'
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error('expected an iframe')
    }
    await vi.waitFor(() => expect(recoverDocumentUrlFromOpen(iframe.src)).toBe('https://cdn.example.com/form.pdf'))
  })

  // The host-fetch failure (CORS) is injected: jsdom cannot fail a cross-origin fetch.
  it('hands the editor the file fetchDocument reads, named after the URL, without the ?open loader', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    document.body.innerHTML = '<div id="root"></div>'
    const fetchDocument = vi.fn(() => Promise.resolve(new Blob(['%PDF-1.4'], { type: 'application/pdf' })))
    mount({ target: '#root', document: { url: 'https://cdn.example.com/form.pdf' }, fetchDocument })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement) || iframe.contentWindow === null) {
      throw new Error('expected an iframe with a contentWindow')
    }
    const postMessage = vi.spyOn(iframe.contentWindow, 'postMessage')
    answerEditorReady(iframe)
    await vi.waitFor(() => {
      const messages = postMessage.mock.calls.map(([message]) => String(message))
      const loadMessage = messages.find((message) => message.includes('LOAD_DOCUMENT'))
      expect(loadMessage).toContain(btoa('%PDF-1.4'))
      expect(loadMessage).toContain('form.pdf')
    })
    expect(fetchDocument).toHaveBeenCalledWith({ url: 'https://cdn.example.com/form.pdf', signal: expect.any(AbortSignal) })
    expect(new URL(iframe.src).searchParams.has('open')).toBe(false)
  })

  it.each([
    { end: 'the embed is disposed', endLoad: (embed: Embed) => embed.lifecycle.dispose() },
    {
      end: 'another document is loaded',
      endLoad: (embed: Embed) => void embed.actions.loadDocument({ dataUrl: 'data:application/pdf;base64,BBBB' }),
    },
  ])('aborts the signal of a pending fetchDocument when $end, and reports nothing', async ({ endLoad }) => {
    const warn = vi.fn()
    const signals: AbortSignal[] = []
    const fetchDocument = ({ signal }: { signal: AbortSignal }): Promise<Blob | null> => {
      signals.push(signal)
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
      })
    }
    document.body.innerHTML = '<div id="root"></div>'
    const logger = { debug: () => {}, info: () => {}, warn, error: () => {} }
    const embed = mount({ target: '#root', document: { url: 'https://cdn.example.com/form.pdf' }, fetchDocument, logger })
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    expect(signals[0]?.aborted).toBe(false)
    endLoad(embed)
    expect(signals[0]?.aborted).toBe(true)
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(warn).not.toHaveBeenCalledWith('fetch_document_failed', expect.anything())
  })

  it('leaves unread a file fetchDocument hands over after the embed is disposed', async () => {
    const readFile = vi.spyOn(FileReader.prototype, 'readAsDataURL')
    const files: Array<(file: Blob) => void> = []
    const { embed } = mountCapturingPosts({
      document: { url: 'https://cdn.example.com/form.pdf' },
      fetchDocument: () => new Promise((resolve) => files.push(resolve)),
    })
    await vi.waitFor(() => expect(files).toHaveLength(1))
    embed.lifecycle.dispose()
    files.forEach((resolve) => resolve(new Blob(['%PDF-1.4'])))
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(readFile).not.toHaveBeenCalled()
  })

  it.each([
    {
      failure: 'a rejection, without its message',
      fetchDocument: () => Promise.reject(new TypeError('https://cdn.example.com/form.pdf?signature=secret')),
      reason: 'TypeError',
    },
    { failure: 'a value that is not a Blob', fetchDocument: () => Promise.resolve(new Response('%PDF')), reason: 'not_a_blob' },
  ])('reports $failure from fetchDocument to the logger', async ({ fetchDocument, reason }) => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    const warn = vi.fn()
    document.body.innerHTML = '<div id="root"></div>'
    const logger = { debug: () => {}, info: () => {}, warn, error: () => {} }
    // @ts-expect-error a JavaScript caller can return anything
    mount({ target: '#root', document: { url: 'https://cdn.example.com/form.pdf' }, fetchDocument, logger })
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('fetch_document_failed', { reason }))
  })

  it.each([
    { outcome: 'has no file', fetchDocument: () => Promise.resolve(null) },
    { outcome: 'reads an empty file', fetchDocument: () => Promise.resolve(new Blob([])) },
    { outcome: 'rejects', fetchDocument: () => Promise.reject(new Error('refused')) },
    {
      outcome: 'reads a file over the cap',
      fetchDocument: () => Promise.resolve(Object.defineProperty(new Blob(['%PDF']), 'size', { value: 151 * 1024 * 1024 })),
    },
  ])('falls back to the editor ?open loader when fetchDocument $outcome', async ({ fetchDocument }) => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    document.body.innerHTML = '<div id="root"></div>'
    mount({ target: '#root', document: { url: 'https://cdn.example.com/form.pdf' }, fetchDocument })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement)) {
      throw new Error('expected an iframe')
    }
    await vi.waitFor(() => expect(recoverDocumentUrlFromOpen(iframe.src)).toBe('https://cdn.example.com/form.pdf'))
  })

  it.each([
    {
      reader: 'the page, leaving fetchDocument alone, when the page can',
      pageFetch: () => Promise.resolve(new Response('%PDF-page')),
      content: '%PDF-page',
      fetchDocumentCalls: 0,
    },
    {
      reader: 'fetchDocument when the page cannot',
      pageFetch: () => Promise.reject(new TypeError('Failed to fetch')),
      content: '%PDF-client',
      fetchDocumentCalls: 1,
    },
    {
      reader: 'fetchDocument when the site answers with its sign-in page',
      pageFetch: () => Promise.resolve(new Response('<title>Sign in</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } })),
      content: '%PDF-client',
      fetchDocumentCalls: 1,
    },
    {
      reader: 'fetchDocument when the site answers with nothing',
      pageFetch: () => Promise.resolve(new Response(new Uint8Array(), { headers: { 'content-type': 'application/pdf' } })),
      content: '%PDF-client',
      fetchDocumentCalls: 1,
    },
    {
      reader: 'the page when the site calls its PDF a web page',
      pageFetch: () => Promise.resolve(new Response('%PDF-page', { headers: { 'content-type': 'text/html' } })),
      content: '%PDF-page',
      fetchDocumentCalls: 0,
    },
    {
      reader: 'fetchDocument when the site answers with its sign-in page and sends its type twice',
      pageFetch: () => Promise.resolve(new Response('<title>Sign in</title>', { headers: [['content-type', 'text/html'], ['content-type', 'text/html']] })),
      content: '%PDF-client',
      fetchDocumentCalls: 1,
    },
  ])("reads a document of the page's own origin through $reader", async ({ pageFetch, content, fetchDocumentCalls }) => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(pageFetch)
    const fetchDocument = vi.fn(() => Promise.resolve(new Blob(['%PDF-client'])))
    const { iframe, posted } = mountCapturingPosts({
      document: { url: new URL('/form.pdf', window.location.href).href },
      fetchDocument,
    })
    answerEditorReady(iframe)
    await vi.waitFor(() => expect(loadedDataUrl(posted)).toContain(btoa(content)))
    expect(fetchDocument).toHaveBeenCalledTimes(fetchDocumentCalls)
  })

  // A comma in the type would end the data URL's header there, and the editor would read the rest as the file.
  it.each([
    { reader: 'the page', fetchDocument: undefined },
    { reader: 'fetchDocument', fetchDocument: () => Promise.resolve(new Blob(['%PDF-1.4'], { type: 'application/pdf, application/pdf' })) },
  ])('hands over a PDF whose site sends its type twice under one type, read by $reader', async ({ fetchDocument }) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('%PDF-1.4', { headers: [['content-type', 'application/pdf'], ['content-type', 'application/pdf']] }),
    )
    const { iframe, posted } = mountCapturingPosts({ document: { url: 'https://cdn.example.com/form.pdf' }, fetchDocument })
    answerEditorReady(iframe)
    await vi.waitFor(() => expect(loadedDataUrl(posted)).toContain(`"data:application/pdf;base64,${btoa('%PDF-1.4')}"`))
  })

  it('asks fetchDocument first for a document on another origin, up to 150 MB, and spares the page fetch', async () => {
    const pageFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('%PDF-page'))
    const largeFile = Object.defineProperty(new Blob(['%PDF-client']), 'size', { value: 150 * 1024 * 1024 })
    const { iframe, posted } = mountCapturingPosts({
      document: { url: 'https://cdn.example.com/form.pdf' },
      fetchDocument: () => Promise.resolve(largeFile),
    })
    answerEditorReady(iframe)
    await vi.waitFor(() => expect(loadedDataUrl(posted)).toContain(btoa('%PDF-client')))
    expect(pageFetch).not.toHaveBeenCalled()
  })

  it('lets the page read a document on another origin when fetchDocument has no file', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('%PDF-page'))
    const { iframe, posted } = mountCapturingPosts({
      document: { url: 'https://cdn.example.com/form.pdf' },
      fetchDocument: () => Promise.resolve(null),
    })
    answerEditorReady(iframe)
    await vi.waitFor(() => expect(loadedDataUrl(posted)).toContain(btoa('%PDF-page')))
  })

  // jsdom cannot fail a cross-origin fetch, so the failure is injected. The action must be
  // posted before it lands: EDITOR_READY and the call both run synchronously, ahead of the
  // rejection's microtask.
  it('settles an action already sent to the editor at once when the ?open fallback reloads it', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    document.body.innerHTML = '<div id="root"></div>'
    const embed = mount({ target: '#root', document: { url: 'https://cdn.example.com/cors-blocked.pdf' } })
    const iframe = document.querySelector('#root iframe')
    if (!(iframe instanceof HTMLIFrameElement) || iframe.contentWindow === null) {
      throw new Error('expected an iframe with a contentWindow')
    }
    answerEditorReady(iframe)
    const pending = embed.actions.getFields()
    await vi.waitFor(() => expect(recoverDocumentUrlFromOpen(iframe.src)).toBe('https://cdn.example.com/cors-blocked.pdf'))
    expect(await pending).toMatchObject({ success: false, error: { code: 'unexpected:editor_reloaded' } })
  })

  it('attaches to an existing <iframe> target instead of creating one, and leaves it on dispose', () => {
    document.body.innerHTML = '<iframe id="ed" src="https://acme.simplepdf.com/editor"></iframe>'
    const iframeCountBefore = document.querySelectorAll('iframe').length
    const embed = mount({ target: '#ed', companyIdentifier: 'acme' })
    // No new iframe is created: we bridge to the one you rendered.
    expect(document.querySelectorAll('iframe').length).toBe(iframeCountBefore)
    // dispose() must NOT remove an iframe the consumer owns.
    embed.lifecycle.dispose()
    expect(document.querySelector('#ed')).not.toBeNull()
  })

  it('rejects an attached iframe whose src origin does not match the companyIdentifier', () => {
    document.body.innerHTML = '<iframe id="ed" src="https://other.simplepdf.com/editor"></iframe>'
    expect(() => mount({ target: '#ed', companyIdentifier: 'acme' })).toThrow('https://other.simplepdf.com')
  })

  it('rejects a documents URL when attaching to an existing iframe (mount-only feature)', () => {
    document.body.innerHTML = '<iframe id="ed" src="https://demo.simplepdf.com/documents/abc"></iframe>'
    expect(() =>
      mount({ target: '#ed', companyIdentifier: 'acme', document: { url: 'https://demo.simplepdf.com/documents/abc' } }),
    ).toThrow(/documents URL/)
  })

  it('does not false-positive the origin guard when the iframe has no usable src', () => {
    for (const html of ['<iframe id="x"></iframe>', '<iframe id="x" src=""></iframe>', '<iframe id="x" src="about:blank"></iframe>']) {
      document.body.innerHTML = html
      expect(() => mount({ target: '#x', companyIdentifier: 'acme' })).not.toThrow()
    }
  })

  it('rejects a missing companyIdentifier', () => {
    // @ts-expect-error companyIdentifier is required; exercise the runtime guard for untyped JS callers
    expect(() => createEmbed({ target: '#root' })).toThrow(/companyIdentifier is required/)
  })

  it('rejects a non-element, non-string target with a clean error', () => {
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => createEmbed({ target: 123, companyIdentifier: 'acme' })).toThrow(/target must be/)
  })

  it('rejects a non-object document with a clean error', () => {
    document.body.innerHTML = '<div id="root"></div>'
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => mount({ target: '#root', document: null })).toThrow(/document must be an object/)
  })

  it('rejects a non-object args with a clean error', () => {
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => createEmbed(null)).toThrow(/config object/)
  })

  it('rejects a non-string baseDomain with a clean error', () => {
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => createEmbed({ target: '#root', companyIdentifier: 'acme', baseDomain: 123 })).toThrow(/baseDomain must be a string/)
  })

  it('rejects a fetchDocument that is not a function with a clean error', () => {
    // @ts-expect-error a JavaScript caller can pass anything
    expect(() => createEmbed({ target: '#root', companyIdentifier: 'acme', fetchDocument: 'form.pdf' })).toThrow(/fetchDocument must be a function/)
  })

  // Every malformed shape an untyped JS caller can produce fails loud: `exclude` is
  // the control that withholds irreversible operations, so it must never fail open.
  it.each([
    ['a bare boolean', true],
    ['an object without enabled', { exclude: ['submit'] }],
    ['a stringly-typed enabled', { enabled: 'true' }],
    ['a stringly-typed flag', 'false'],
    ['a number', 0],
    ['null', null],
    ['a string exclude', { enabled: true, exclude: 'submit' }],
    ['a non-string exclude entry', { enabled: true, exclude: ['submit', 7] }],
  ])('throws EmbedConfigError when webMCP is %s', (_label, webMCP) => {
    document.body.innerHTML = '<div id="root"></div>'
    const malformedArgs: unknown = { target: '#root', companyIdentifier: 'acme', webMCP }
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => createEmbed(malformedArgs)).toThrow(
      /webMCP must be \{ enabled: false \} or \{ enabled: true, exclude\?: MethodName\[\] \}/,
    )
  })

  it('throws EmbedConfigError when the exclude key itself is misspelled, so the typo cannot read as "nothing withheld"', () => {
    document.body.innerHTML = '<div id="root"></div>'
    const misspelledKey: unknown = { target: '#root', companyIdentifier: 'acme', webMCP: { enabled: true, exlude: ['submit'] } }
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => createEmbed(misspelledKey)).toThrow(/webMCP has no option exlude \(known: enabled, exclude\)/)
  })

  it('throws EmbedConfigError when exclude names no tool, so a misspelled name cannot register the operation it meant to withhold', () => {
    document.body.innerHTML = '<div id="root"></div>'
    const misspelled: unknown = { target: '#root', companyIdentifier: 'acme', webMCP: { enabled: true, exclude: ['sumbit'] } }
    // @ts-expect-error exercising the runtime guard for untyped JS callers
    expect(() => createEmbed(misspelled)).toThrow(/webMCP\.exclude names no tool: sumbit \(known: buildPdf, getDocumentation, batchSetFieldValues, createAnnotation, createField/)
  })
})
