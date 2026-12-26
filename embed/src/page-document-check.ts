// Asks the page's own server whether a URL really is a PDF. Nothing is asked of another site, and no
// request carries the visitor's cookies: a link can be posted by anyone, and name any address.

const MAX_PARALLEL_CHECKS = 6
const CHECK_TIMEOUT_MS = 10_000
// Readers accept a PDF whose `%PDF-` starts anywhere in its first 1024 bytes.
const HEADER_BYTES = 1024
const TEMPORARY_STATUSES: readonly number[] = [408, 425, 429]

// `possible_pdf`: a PDF, or the page cannot tell (another site's file, a sign-in, a server in trouble).
export type PageDocumentCheck = 'not_pdf' | 'possible_pdf'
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

export const isPDFContentType = (contentType: string | null): boolean =>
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
    redirect: 'manual',
    headers: { Range: `bytes=0-${HEADER_BYTES - 1}` },
    priority: 'low',
    signal,
  })
  if (TEMPORARY_STATUSES.includes(response.status) || response.status >= 500) {
    return { check: 'possible_pdf', isTemporary: true }
  }
  if (response.status === 404 || response.status === 410) {
    // The file can be published later.
    return { check: 'not_pdf', isTemporary: true }
  }
  // A refusal (a firewall, a sign-in) says nothing about the file, nor does a redirect, not followed:
  // it can lead to another site.
  if (!response.ok || response.body === null) {
    return { check: 'possible_pdf', isTemporary: false }
  }
  const header = await readHeader(response.body)
  // A web page in place of the file can be a sign-in the visitor is about to pass.
  return header.includes('%PDF-')
    ? { check: 'possible_pdf', isTemporary: false }
    : { check: 'not_pdf', isTemporary: true }
}

const requestCheck = async (url: string): Promise<CheckOutcome> => {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
  try {
    if (/^https?:/i.test(url)) {
      const response = await fetch(url, {
        method: 'HEAD',
        credentials: 'omit',
        redirect: 'manual',
        priority: 'low',
        signal: controller.signal,
      })
      if (response.ok && isPDFContentType(response.headers.get('content-type'))) {
        return { check: 'possible_pdf', isTemporary: false }
      }
    }
    return await checkFirstBytes(url, controller.signal)
  } catch {
    return { check: 'possible_pdf', isTemporary: controller.signal.aborted }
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

// One check per URL for the page's life; a temporary answer is asked again the next time. Nothing is
// asked for a caller that stopped waiting.
export const checkPageDocument = (url: string, deadline: AbortSignal): Promise<PageDocumentCheck> => {
  if (!isOnThisSite(url)) {
    return Promise.resolve('possible_pdf')
  }
  const [checkedUrl = url] = url.split('#')
  const known = checksByUrl.get(checkedUrl)
  if (known !== undefined) {
    return known
  }
  const pending = withSlot(
    (): Promise<CheckOutcome> =>
      deadline.aborted ? Promise.resolve({ check: 'possible_pdf', isTemporary: true }) : requestCheck(checkedUrl),
  ).then(({ check, isTemporary }) => {
    if (isTemporary) {
      checksByUrl.delete(checkedUrl)
    }
    return check
  })
  checksByUrl.set(checkedUrl, pending)
  return pending
}
