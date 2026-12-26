// Asks the page's own server whether a URL really is a PDF. Nothing is asked of another site, and no
// request carries the visitor's cookies: a link can be posted by anyone, and name any address.

const MAX_PARALLEL_CHECKS = 6
const CHECK_TIMEOUT_MS = 10_000
// Readers accept a PDF whose `%PDF-` starts anywhere in its first 1024 bytes.
const HEADER_BYTES = 1024
const TEMPORARY_STATUSES: readonly number[] = [408, 425, 429]

// `unknown`: the page cannot tell (another site's file, a sign-in, a server in trouble).
export type PageDocumentCheck = 'pdf' | 'not_pdf' | 'unknown'
type CheckOutcome = { check: PageDocumentCheck; isTemporary: boolean }

const waitingChecks: Array<() => void> = []
const slots = { free: MAX_PARALLEL_CHECKS }

const withSlot = async <TOutcome>(task: () => Promise<TOutcome>): Promise<TOutcome> => {
  if (slots.free === 0) {
    await new Promise<void>((resolve) => waitingChecks.push(resolve))
  } else {
    slots.free -= 1
  }
  try {
    return await task()
  } finally {
    const next = waitingChecks.shift()
    if (next === undefined) {
      slots.free += 1
    } else {
      next()
    }
  }
}

const isPDFContentType = (contentType: string | null): boolean =>
  contentType?.split(';')[0]?.trim().toLowerCase() === 'application/pdf'

const readHeader = async (body: ReadableStream<Uint8Array>): Promise<string> => {
  const reader = body.getReader()
  const decoder = new TextDecoder('latin1')
  const readFrom = async (header: string): Promise<string> => {
    if (header.length >= HEADER_BYTES) {
      return header
    }
    const { done, value } = await reader.read()
    return done ? header : readFrom(header + decoder.decode(value.subarray(0, HEADER_BYTES)))
  }
  const header = await readFrom('')
  // A server that ignores Range sends the whole file: stop it here.
  await reader.cancel().catch(() => {})
  return header.slice(0, HEADER_BYTES)
}

const checkFirstBytes = async (url: string, signal: AbortSignal): Promise<CheckOutcome> => {
  const response = await fetch(url, {
    credentials: 'omit',
    headers: { Range: `bytes=0-${HEADER_BYTES - 1}` },
    priority: 'low',
    signal,
  })
  if (TEMPORARY_STATUSES.includes(response.status) || response.status >= 500) {
    return { check: 'unknown', isTemporary: true }
  }
  if (response.status === 404 || response.status === 410) {
    // The file can be published later.
    return { check: 'not_pdf', isTemporary: true }
  }
  // A refusal (a firewall, a sign-in) says nothing about the file.
  if (!response.ok || response.body === null) {
    return { check: 'unknown', isTemporary: false }
  }
  const header = await readHeader(response.body)
  if (header.includes('%PDF-')) {
    return { check: 'pdf', isTemporary: false }
  }
  // A redirect to something else is most often a sign-in page.
  return { check: response.redirected ? 'unknown' : 'not_pdf', isTemporary: false }
}

const requestCheck = async (url: string): Promise<CheckOutcome> => {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
  try {
    if (/^https?:/i.test(url)) {
      const response = await fetch(url, {
        method: 'HEAD',
        credentials: 'omit',
        priority: 'low',
        signal: controller.signal,
      })
      if (response.ok && isPDFContentType(response.headers.get('content-type'))) {
        return { check: 'pdf', isTemporary: false }
      }
    }
    return await checkFirstBytes(url, controller.signal)
  } catch {
    return { check: 'unknown', isTemporary: controller.signal.aborted }
  } finally {
    clearTimeout(timeoutId)
  }
}

const checksByUrl = new Map<string, Promise<PageDocumentCheck>>()

const isOnThisSite = (url: string): boolean => {
  try {
    return new URL(url).origin === window.location.origin
  } catch {
    return false
  }
}

// One check per URL for the page's life; a temporary answer is asked again the next time.
/** @internal Shared with @simplepdf/web-embed-pdf; not part of the consumer contract. */
export const checkPageDocument = (url: string): Promise<PageDocumentCheck> => {
  if (!isOnThisSite(url)) {
    return Promise.resolve('unknown')
  }
  const [checkedUrl = url] = url.split('#')
  const known = checksByUrl.get(checkedUrl)
  if (known !== undefined) {
    return known
  }
  const pending = withSlot(() => requestCheck(checkedUrl)).then(({ check, isTemporary }) => {
    if (isTemporary) {
      checksByUrl.delete(checkedUrl)
    }
    return check
  })
  checksByUrl.set(checkedUrl, pending)
  return pending
}
