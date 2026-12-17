import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachEmbed } from '../src/bridge'
import { type BridgeLogger, NOOP_LOGGER } from '../src/logger'
import type { BatchSetFieldValuesInput, BuildPdfInput, DeleteFieldsInput } from '../src/types'

const EDITOR_ORIGIN = 'https://tenant.simplepdf.com'

type Posted = { type: string; request_id: string; data: unknown }
type Harness = Pick<ReturnType<typeof attachEmbed>, 'embed' | 'loadDocumentAtMount' | 'markEditorReloading'> & {
  posted: Posted[]
  reply: (message: unknown) => void
  lastRequestId: () => string
  contentWindow: Window
  iframe: HTMLIFrameElement
}

const harnesses: Harness[] = []

const replyResult = (harness: Harness, requestId: string, result: unknown): void =>
  harness.reply({ type: 'REQUEST_RESULT', data: { request_id: requestId, result } })

const NO_DOCUMENT_RESULT = { success: false, error: { code: 'bad_request:no_document_loaded', message: 'No document' } }

// The editor answers the bridge's first readiness probe unless `booting` keeps it
// silent (an iframe still loading).
const makeHarness = (options?: { booting?: boolean; logger?: BridgeLogger }): Harness => {
  const iframe = document.createElement('iframe')
  document.body.appendChild(iframe)
  const contentWindow = iframe.contentWindow
  if (contentWindow === null) {
    throw new Error('jsdom iframe has no contentWindow')
  }
  const posted: Posted[] = []
  vi.spyOn(contentWindow, 'postMessage').mockImplementation((message: unknown) => {
    if (typeof message === 'string') {
      posted.push(JSON.parse(message))
    }
  })
  const { embed, loadDocumentAtMount, markEditorReloading } = attachEmbed({ getIframe: () => iframe, editorOrigin: EDITOR_ORIGIN, logger: options?.logger ?? NOOP_LOGGER })
  const reply = (message: unknown): void => {
    window.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(message), origin: EDITOR_ORIGIN, source: contentWindow }),
    )
  }
  const lastRequestId = (): string => {
    const last = posted[posted.length - 1]
    if (last === undefined) {
      throw new Error('no message posted')
    }
    return last.request_id
  }
  const harness: Harness = { embed, loadDocumentAtMount, markEditorReloading, posted, reply, lastRequestId, contentWindow, iframe }
  harnesses.push(harness)
  if (options?.booting !== true) {
    replyResult(harness, lastRequestId(), NO_DOCUMENT_RESULT)
  }
  return harness
}

const postedActions = (harness: Harness): Posted[] => harness.posted.filter((message) => message.type !== 'GET_FIELDS')
const probeCount = (harness: Harness): number => harness.posted.filter((message) => message.type === 'GET_FIELDS').length

describe(attachEmbed.name, () => {
  afterEach(() => {
    for (const harness of harnesses) {
      harness.embed.lifecycle.dispose()
    }
    harnesses.length = 0
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('posts the SCREAMING_SNAKE wire type and correlates the reply by request_id', async () => {
    const harness = makeHarness()
    const promise = harness.embed.actions.getFields()
    const request = harness.posted[harness.posted.length - 1]
    expect(request?.type).toBe('GET_FIELDS')
    replyResult(harness, harness.lastRequestId(), { success: true, data: { fields: [] } })
    await expect(promise).resolves.toEqual({ success: true, data: { fields: [] } })
  })

  it('normalizes a void success ({ success: true }) to { success: true, data: null }', async () => {
    const harness = makeHarness()
    const promise = harness.embed.actions.goTo({ page: 2 })
    replyResult(harness, harness.lastRequestId(), { success: true })
    await expect(promise).resolves.toEqual({ success: true, data: null })
  })

  it('posts an empty documentation input when called without arguments', async () => {
    const harness = makeHarness()
    const pending = harness.embed.actions.getDocumentation()
    expect(harness.posted.at(-1)).toMatchObject({ type: 'GET_DOCUMENTATION', data: {} })
    replyResult(harness, harness.lastRequestId(), { success: true, data: { kind: 'index', topics: [] } })
    expect(await pending).toEqual({ success: true, data: { kind: 'index', topics: [] } })
  })

  it.each(['conflict:editor_modified', 'not_found:job', 'resource:session_limit'])(
    'preserves the build error %s', async (code) => {
      const harness = makeHarness()
      const pending = harness.embed.actions.buildPdf({ action: 'status', jobId: 'job' })
      const result = { success: false, error: { code, message: 'Build request rejected' } }
      replyResult(harness, harness.lastRequestId(), result)
      expect(await pending).toEqual(result)
    }
  )

  it('forwards a typed editor error and camelCases its details payload', async () => {
    const harness = makeHarness()
    const promise = harness.embed.actions.submit({ downloadCopy: false })
    // The wire sends snake_case details; the SDK surfaces them camelCased.
    replyResult(harness, harness.lastRequestId(), {
      success: false,
      error: {
        code: 'bad_request:missing_required_fields',
        message: '2 required fields are unfilled',
        details: { unfilled_required_fields_count: 2 },
      },
    })
    const result = await promise
    expect(result.success).toBe(false)
    if (!result.success && result.error.code === 'bad_request:missing_required_fields') {
      expect(result.error.details).toEqual({ unfilledRequiredFieldsCount: 2 })
    }
  })

  it('transforms the camelCase request payload to snake_case on the wire', async () => {
    const harness = makeHarness()
    const promise = harness.embed.actions.setFieldValue({ fieldId: 'f1', value: 'hello_world' })
    const request = harness.posted[harness.posted.length - 1]
    expect(request?.type).toBe('SET_FIELD_VALUE')
    // KEY fieldId -> field_id; the opaque value (with underscores) is untouched.
    expect(request?.data).toEqual({ field_id: 'f1', value: 'hello_world' })
    replyResult(harness, harness.lastRequestId(), { success: true })
    await expect(promise).resolves.toEqual({ success: true, data: null })
  })

  it('returns unexpected:iframe_not_mounted when the iframe is gone', async () => {
    const { embed } = attachEmbed({ getIframe: () => null, editorOrigin: EDITOR_ORIGIN })
    const result = await embed.actions.getFields()
    expect(result).toEqual({
      success: false,
      error: { code: 'unexpected:iframe_not_mounted', message: 'Editor iframe is not mounted' },
    })
    embed.lifecycle.dispose()
  })

  it('times out with unexpected:timeout after the generous dead-iframe budget', async () => {
    vi.useFakeTimers()
    const harness = makeHarness()
    const promise = harness.embed.actions.getFields()
    await vi.advanceTimersByTimeAsync(60_001)
    const result = await promise
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe('unexpected:timeout')
    }
  })

  it('does not starve a request queued behind a slow one (resolves when replied within budget)', async () => {
    vi.useFakeTimers()
    const harness = makeHarness()
    const slow = harness.embed.actions.detectFields()
    const slowId = harness.lastRequestId()
    const fast = harness.embed.actions.getFields()
    const fastId = harness.lastRequestId()
    // 30s elapses (well under the 60s budget); the slow op is still in flight.
    await vi.advanceTimersByTimeAsync(30_000)
    replyResult(harness, fastId, { success: true, data: { fields: [] } })
    await expect(fast).resolves.toEqual({ success: true, data: { fields: [] } })
    replyResult(harness, slowId, { success: true, data: { detected_count: 1 } })
    await expect(slow).resolves.toEqual({ success: true, data: { detectedCount: 1 } })
  })

  it('rejects pending requests with unexpected:bridge_disposed on dispose', async () => {
    const harness = makeHarness()
    const promise = harness.embed.actions.getFields()
    harness.embed.lifecycle.dispose()
    await expect(promise).resolves.toEqual({
      success: false,
      error: { code: 'unexpected:bridge_disposed', message: 'Editor bridge was disposed' },
    })
  })

  it('returns unexpected:bridge_disposed for a call made after dispose (without posting)', async () => {
    const harness = makeHarness()
    harness.embed.lifecycle.dispose()
    const postedBefore = harness.posted.length
    const result = await harness.embed.actions.getFields()
    expect(result).toEqual({
      success: false,
      error: { code: 'unexpected:bridge_disposed', message: 'Editor bridge was disposed' },
    })
    expect(harness.posted.length).toBe(postedBefore)
  })

  it('returns unexpected:unknown when posting throws (dead contentWindow)', async () => {
    const harness = makeHarness()
    vi.spyOn(harness.contentWindow, 'postMessage').mockImplementation(() => {
      throw new Error('dead window')
    })
    // A dead contentWindow is an injected browser failure, not reproducible through a live host.
    for (const result of await Promise.all([
      harness.embed.actions.getFields(),
      harness.embed.actions.buildPdf({ action: 'build', code: 'Valid source' }),
      harness.embed.actions.getDocumentation(),
    ])) {
      expect(result).toMatchObject({ success: false, error: { code: 'unexpected:unknown' } })
    }
  })

  // Conversion would collapse job_id onto jobId and post a payload the caller never wrote.
  it('rejects a snake_case key on a strict SDK action without posting', async () => {
    const harness = makeHarness()
    const postedBefore = harness.posted.length
    const input: BuildPdfInput & { job_id: string } = { action: 'cancel', jobId: 'job', job_id: 'other' }
    await expect(harness.embed.actions.buildPdf(input)).resolves.toEqual({
      success: false,
      error: { code: 'bad_request:invalid_value', message: "'BUILD_PDF' takes camelCase keys (received 'job_id')" },
    })
    expect(harness.posted.length).toBe(postedBefore)
  })

  it('returns unexpected:malformed_result when the editor reply has no valid result', async () => {
    const harness = makeHarness()
    const promise = harness.embed.actions.getFields()
    replyResult(harness, harness.lastRequestId(), { nonsense: true })
    const result = await promise
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe('unexpected:malformed_result')
    }
  })

  it('delivers SUBMISSION_SENT to on(type) with the verbatim snake_case payload', () => {
    const harness = makeHarness()
    const listener = vi.fn()
    harness.embed.events.on('SUBMISSION_SENT', listener)
    harness.reply({ type: 'SUBMISSION_SENT', data: { document_id: 'doc_1', submission_id: 'sub_1' } })
    expect(listener).toHaveBeenCalledWith({ document_id: 'doc_1', submission_id: 'sub_1' })
  })

  it('delivers the EDITOR_READY and DOCUMENT_LOADED lifecycle events to on(type)', () => {
    const harness = makeHarness()
    const onReady = vi.fn()
    const onLoaded = vi.fn()
    harness.embed.events.on('EDITOR_READY', onReady)
    harness.embed.events.on('DOCUMENT_LOADED', onLoaded)
    harness.reply({ type: 'EDITOR_READY', data: {} })
    expect(onReady).toHaveBeenCalledWith({})
    harness.reply({ type: 'DOCUMENT_LOADED', data: { document_id: 'doc_9' } })
    expect(onLoaded).toHaveBeenCalledWith({ document_id: 'doc_9' })
  })

  it('keeps notifying handlers of the same event when one throws', () => {
    const harness = makeHarness()
    const second = vi.fn()
    harness.embed.events.on('SUBMISSION_SENT', () => {
      throw new Error('listener boom')
    })
    harness.embed.events.on('SUBMISSION_SENT', second)
    harness.reply({ type: 'SUBMISSION_SENT', data: { document_id: 'doc_1', submission_id: 'sub_1' } })
    expect(second).toHaveBeenCalledWith({ document_id: 'doc_1', submission_id: 'sub_1' })
  })

  it('drops a malformed SUBMISSION_SENT payload', () => {
    const harness = makeHarness()
    const listener = vi.fn()
    harness.embed.events.on('SUBMISSION_SENT', listener)
    harness.reply({ type: 'SUBMISSION_SENT', data: { document_id: 'doc_1' } })
    expect(listener).not.toHaveBeenCalled()
  })

  it('unsubscribes when the returned disposer is called', () => {
    const harness = makeHarness()
    const listener = vi.fn()
    const off = harness.embed.events.on('SUBMISSION_SENT', listener)
    off()
    harness.reply({ type: 'SUBMISSION_SENT', data: { document_id: 'doc_1', submission_id: 'sub_1' } })
    expect(listener).not.toHaveBeenCalled()
  })

  it('delivers PAGE_FOCUSED to on(type) verbatim (null previous_page allowed)', () => {
    const harness = makeHarness()
    const listener = vi.fn()
    harness.embed.events.on('PAGE_FOCUSED', listener)
    harness.reply({ type: 'PAGE_FOCUSED', data: { previous_page: null, current_page: 1, total_pages: 3 } })
    expect(listener).toHaveBeenCalledWith({ previous_page: null, current_page: 1, total_pages: 3 })
  })

  // A fast caller (an agent's first tool call) can beat the iframe's boot: a request
  // posted then reaches no listener and only ends at the 60s timeout.
  // EDITOR_READY is pushed only in some editor modes: a probe answer releases on its own,
  // within the 30s probe window or after it.
  it.each([
    { when: 'within the probe window', answeredAfterMs: 0 },
    { when: 'after the probe window', answeredAfterMs: 40_000 },
  ])('holds a request made while the editor boots and posts it at the first probe answer $when', async ({ answeredAfterMs }) => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const pending = harness.embed.actions.getDocumentation()
    await vi.advanceTimersByTimeAsync(answeredAfterMs)
    expect(postedActions(harness)).toEqual([])
    replyResult(harness, harness.lastRequestId(), NO_DOCUMENT_RESULT)
    const request = postedActions(harness)
    expect(request).toMatchObject([{ type: 'GET_DOCUMENTATION', data: {} }])
    replyResult(harness, request[0]?.request_id ?? '', { success: true, data: { kind: 'index', topics: [] } })
    expect(await pending).toEqual({ success: true, data: { kind: 'index', topics: [] } })
  })

  it('posts held requests in call order when EDITOR_READY arrives', () => {
    const harness = makeHarness({ booting: true })
    void harness.embed.actions.getDocumentation()
    void harness.embed.actions.buildPdf({ action: 'status', jobId: 'job' })
    expect(postedActions(harness)).toEqual([])
    harness.reply({ type: 'EDITOR_READY', data: {} })
    expect(postedActions(harness)).toMatchObject([
      { type: 'GET_DOCUMENTATION', data: {} },
      { type: 'BUILD_PDF', data: { action: 'status', job_id: 'job' } },
    ])
  })

  it('posts a held request once on DOCUMENT_LOADED, never again on later readiness signals', () => {
    const harness = makeHarness({ booting: true })
    const probe = harness.lastRequestId()
    void harness.embed.actions.getDocumentation()
    expect(postedActions(harness)).toEqual([])
    harness.reply({ type: 'DOCUMENT_LOADED', data: { document_id: 'doc_1' } })
    expect(postedActions(harness).map((message) => message.type)).toEqual(['GET_DOCUMENTATION'])
    harness.reply({ type: 'EDITOR_READY', data: {} })
    replyResult(harness, probe, NO_DOCUMENT_RESULT)
    harness.reply({ type: 'DOCUMENT_LOADED', data: { document_id: 'doc_2' } })
    expect(postedActions(harness).map((message) => message.type)).toEqual(['GET_DOCUMENTATION'])
  })

  it('never posts a held request into an editor that never answers: it times out unposted at 60s', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const onSettled = vi.fn()
    void harness.embed.actions.getDocumentation().then(onSettled)
    await vi.advanceTimersByTimeAsync(59_999)
    expect(onSettled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onSettled).toHaveBeenCalledWith({
      success: false,
      error: { code: 'unexpected:timeout', message: "Editor request 'GET_DOCUMENTATION' timed out after 60000ms" },
    })
    harness.reply({ type: 'EDITOR_READY', data: {} })
    expect(postedActions(harness)).toEqual([])
  })

  // The 60s budget is total, so the "timed out after 60000ms" message stays true for a held request.
  it('counts the time held against the request timeout', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const onSettled = vi.fn()
    void harness.embed.actions.getDocumentation().then(onSettled)
    await vi.advanceTimersByTimeAsync(40_000)
    replyResult(harness, harness.lastRequestId(), NO_DOCUMENT_RESULT)
    expect(postedActions(harness).map((message) => message.type)).toEqual(['GET_DOCUMENTATION'])
    await vi.advanceTimersByTimeAsync(19_999)
    expect(onSettled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onSettled).toHaveBeenCalledWith({
      success: false,
      error: { code: 'unexpected:timeout', message: "Editor request 'GET_DOCUMENTATION' timed out after 60000ms" },
    })
  })

  it('keeps probing past the probe window while a request is held, and stops once none is', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    void harness.embed.actions.getDocumentation()
    await vi.advanceTimersByTimeAsync(30_000)
    const countAtWindowEnd = probeCount(harness)
    await vi.advanceTimersByTimeAsync(29_000)
    expect(probeCount(harness)).toBeGreaterThan(countAtWindowEnd)
    await vi.advanceTimersByTimeAsync(2_000)
    const countAfterDeadline = probeCount(harness)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(probeCount(harness)).toBe(countAfterDeadline)
  })

  it('probes again for a request held after the probe window, ignoring replies to earlier probes', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const staleProbe = harness.lastRequestId()
    await vi.advanceTimersByTimeAsync(31_000)
    const countBeforeCall = probeCount(harness)
    void harness.embed.actions.getDocumentation()
    expect(probeCount(harness)).toBe(countBeforeCall + 1)
    const freshProbe = harness.lastRequestId()
    replyResult(harness, staleProbe, NO_DOCUMENT_RESULT)
    expect(postedActions(harness)).toEqual([])
    replyResult(harness, freshProbe, NO_DOCUMENT_RESULT)
    expect(postedActions(harness).map((message) => message.type)).toEqual(['GET_DOCUMENTATION'])
  })

  // A throttled tab can handle the readiness message before the overdue timeout callback.
  it('never posts a held request whose deadline passed before the editor answered, and logs it as held', async () => {
    vi.useFakeTimers()
    const info = vi.fn()
    const error = vi.fn()
    const harness = makeHarness({ booting: true, logger: { ...NOOP_LOGGER, info, error } })
    const pending = harness.embed.actions.getDocumentation()
    vi.setSystemTime(Date.now() + 60_000)
    harness.reply({ type: 'EDITOR_READY', data: {} })
    expect(postedActions(harness)).toEqual([])
    expect(await pending).toEqual({
      success: false,
      error: { code: 'unexpected:timeout', message: "Editor request 'GET_DOCUMENTATION' timed out after 60000ms" },
    })
    expect(error).toHaveBeenCalledWith('iframe.request_timed_out', expect.objectContaining({ held: true }))
    expect(info).not.toHaveBeenCalledWith('iframe.request_released', expect.anything())
  })

  it('times out a held request at its deadline when disposed before its timer ran', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const pending = harness.embed.actions.getDocumentation()
    vi.setSystemTime(Date.now() + 60_000)
    harness.embed.lifecycle.dispose()
    expect(await pending).toMatchObject({ success: false, error: { code: 'unexpected:timeout' } })
    expect(postedActions(harness)).toEqual([])
  })

  it('returns a fresh result object to each caller', async () => {
    const harness = makeHarness()
    harness.embed.lifecycle.dispose()
    const first = await harness.embed.actions.getFields()
    if (!first.success) {
      first.error.message = 'changed by the first caller'
    }
    expect(await harness.embed.actions.getFields()).toEqual({
      success: false,
      error: { code: 'unexpected:bridge_disposed', message: 'Editor bridge was disposed' },
    })
  })

  it('gives the mount document load its full timeout from the post when the editor already answered', async () => {
    vi.useFakeTimers()
    const slowSendLog = (event: string): void => {
      if (event === 'iframe.request_sent') {
        vi.advanceTimersByTime(200)
      }
    }
    const harness = makeHarness({ logger: { ...NOOP_LOGGER, info: slowSendLog } })
    const pending = harness.loadDocumentAtMount({ dataUrl: 'data:application/pdf;base64,AAAA' })
    const request = postedActions(harness)[0]
    await vi.advanceTimersByTimeAsync(59_900)
    replyResult(harness, request?.request_id ?? '', { success: true })
    expect(await pending).toEqual({ success: true, data: null })
  })

  // Serialization runs the caller's getters; one that disposes the embed must leave nothing behind.
  it('neither registers nor probes for a held request whose input getter disposed the embed', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const disposingInput = {
      get topic(): undefined {
        harness.embed.lifecycle.dispose()
        return undefined
      },
    }
    expect(await harness.embed.actions.getDocumentation(disposingInput)).toEqual({
      success: false,
      error: { code: 'unexpected:bridge_disposed', message: 'Editor bridge was disposed' },
    })
    const probesAtDispose = probeCount(harness)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(probeCount(harness)).toBe(probesAtDispose)
  })

  it('never posts a request whose input getter disposed the embed once the editor answered', async () => {
    const harness = makeHarness()
    const disposingInput = {
      get downloadCopy(): boolean {
        harness.embed.lifecycle.dispose()
        return false
      },
    }
    expect(await harness.embed.actions.submit(disposingInput)).toMatchObject({ success: false, error: { code: 'unexpected:bridge_disposed' } })
    expect(postedActions(harness)).toEqual([])
  })

  it('times out the mount document load 60s after it was posted when the editor never replies', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const onSettled = vi.fn()
    void harness.loadDocumentAtMount({ dataUrl: 'data:application/pdf;base64,AAAA' }).then(onSettled)
    await vi.advanceTimersByTimeAsync(40_000)
    replyResult(harness, harness.lastRequestId(), NO_DOCUMENT_RESULT)
    expect(postedActions(harness).map((message) => message.type)).toEqual(['LOAD_DOCUMENT'])
    await vi.advanceTimersByTimeAsync(59_999)
    expect(onSettled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onSettled).toHaveBeenCalledWith({
      success: false,
      error: { code: 'unexpected:timeout', message: "Editor request 'LOAD_DOCUMENT' timed out after 60000ms" },
    })
  })

  // A SUBMIT the previous page may have run must not run twice.
  it('settles a request posted to a reloaded editor at once with unexpected:editor_reloaded, never re-sending it', async () => {
    const harness = makeHarness()
    const pending = harness.embed.actions.submit({ downloadCopy: false })
    const submit = postedActions(harness)[0]
    expect(submit?.type).toBe('SUBMIT')
    harness.markEditorReloading()
    expect(await pending).toMatchObject({ success: false, error: { code: 'unexpected:editor_reloaded' } })
    replyResult(harness, submit?.request_id ?? '', { success: true })
    harness.reply({ type: 'DOCUMENT_LOADED', data: { document_id: 'doc_reloaded' } })
    harness.reply({ type: 'EDITOR_READY', data: {} })
    expect(postedActions(harness).map((message) => message.type)).toEqual(['SUBMIT'])
  })

  // A logger is consumer code: disposing on the first reload log must not change another lost request's outcome.
  it('settles every request lost to a reload as editor_reloaded before logging any of them', async () => {
    const disposeOnLostLog = vi.fn<BridgeLogger['warn']>((event): void => {
      if (event === 'iframe.request_lost_to_reload') {
        harness.embed.lifecycle.dispose()
      }
    })
    const harness = makeHarness({ logger: { ...NOOP_LOGGER, warn: disposeOnLostLog } })
    const documentation = harness.embed.actions.getDocumentation()
    const submit = harness.embed.actions.submit({ downloadCopy: false })
    harness.markEditorReloading()
    for (const result of await Promise.all([documentation, submit])) {
      expect(result).toMatchObject({ success: false, error: { code: 'unexpected:editor_reloaded' } })
    }
    expect(postedActions(harness).map((message) => message.type)).toEqual(['GET_DOCUMENTATION', 'SUBMIT'])
    const lostLogs = disposeOnLostLog.mock.calls.filter(([event]) => event === 'iframe.request_lost_to_reload')
    expect(lostLogs.map(([, payload]) => payload)).toMatchObject([{ type: 'GET_DOCUMENTATION' }, { type: 'SUBMIT' }])
  })

  it('times out a request already past its deadline when the editor reloads before its timer ran', async () => {
    vi.useFakeTimers()
    const warn = vi.fn<BridgeLogger['warn']>()
    // A slow logger: the clock moves on inside the first timeout log.
    const error = vi.fn<BridgeLogger['error']>((event): void => {
      if (event === 'iframe.request_timed_out' && error.mock.calls.length === 1) {
        vi.setSystemTime(Date.now() + 5_000)
      }
    })
    const harness = makeHarness({ logger: { ...NOOP_LOGGER, warn, error } })
    const documentation = harness.embed.actions.getDocumentation()
    const submit = harness.embed.actions.submit({ downloadCopy: false })
    vi.setSystemTime(Date.now() + 60_000)
    harness.markEditorReloading()
    for (const result of await Promise.all([documentation, submit])) {
      expect(result).toMatchObject({ success: false, error: { code: 'unexpected:timeout' } })
    }
    const timeoutLogs = error.mock.calls.filter(([event]) => event === 'iframe.request_timed_out')
    expect(timeoutLogs.map(([, payload]) => payload)).toMatchObject([
      { type: 'GET_DOCUMENTATION', elapsed_ms: 60_000 },
      { type: 'SUBMIT', elapsed_ms: 60_000 },
    ])
    expect(warn).not.toHaveBeenCalledWith('iframe.request_lost_to_reload', expect.anything())
  })

  // The old page stays live until the navigation commits: no answer it sends before the iframe's load may release a call.
  // Consumer code runs during the reload (the lost-request log, the old page's events still
  // reaching listeners), and an action it calls goes to the reloaded page.
  it("holds an action consumer code calls during the reload, from the lost-request log or the old page's readiness event, until the reloaded page loads and answers a probe", async () => {
    const calledDuringReload: ReturnType<Harness['embed']['actions']['getDocumentation']>[] = []
    const warn = vi.fn<BridgeLogger['warn']>((event): void => {
      if (event === 'iframe.request_lost_to_reload') {
        calledDuringReload.push(harness.embed.actions.getDocumentation())
      }
    })
    const info = vi.fn<BridgeLogger['info']>()
    const harness = makeHarness({ logger: { ...NOOP_LOGGER, warn, info } })
    void harness.embed.actions.submit({ downloadCopy: false })
    harness.embed.events.on('EDITOR_READY', () => {
      calledDuringReload.push(harness.embed.actions.getDocumentation())
    })
    harness.markEditorReloading()
    const probesAtReload = probeCount(harness)
    harness.reply({ type: 'EDITOR_READY', data: {} })
    expect(calledDuringReload).toHaveLength(2)
    expect(info.mock.calls.filter(([event]) => event === 'iframe.request_held_until_ready')).toHaveLength(2)
    expect(postedActions(harness).map((message) => message.type)).toEqual(['SUBMIT'])
    expect(probeCount(harness)).toBe(probesAtReload)
    harness.iframe.dispatchEvent(new Event('load'))
    replyResult(harness, harness.lastRequestId(), NO_DOCUMENT_RESULT)
    const released = postedActions(harness).slice(1)
    expect(released.map((message) => message.type)).toEqual(['GET_DOCUMENTATION', 'GET_DOCUMENTATION'])
    for (const request of released) {
      replyResult(harness, request.request_id, { success: true, data: { kind: 'index', topics: [] } })
    }
    expect(await Promise.all(calledDuringReload)).toEqual([
      { success: true, data: { kind: 'index', topics: [] } },
      { success: true, data: { kind: 'index', topics: [] } },
    ])
  })

  // The reloaded editor can report its document before its iframe's load event fires.
  it('releases held actions, and posts one a DOCUMENT_LOADED listener calls, on DOCUMENT_LOADED while the editor reloads', async () => {
    const harness = makeHarness()
    harness.markEditorReloading()
    const called = [harness.embed.actions.getDocumentation()]
    harness.embed.events.on('DOCUMENT_LOADED', () => {
      called.push(harness.embed.actions.getDocumentation({ topic: 'fields' }))
    })
    expect(postedActions(harness)).toEqual([])
    harness.reply({ type: 'DOCUMENT_LOADED', data: { document_id: 'doc_reloaded' } })
    const requests = postedActions(harness)
    expect(requests.map((message) => message.data)).toEqual([{}, { topic: 'fields' }])
    for (const request of requests) {
      replyResult(harness, request.request_id, { success: true, data: { kind: 'index', topics: [] } })
    }
    expect(await Promise.all(called)).toEqual([
      { success: true, data: { kind: 'index', topics: [] } },
      { success: true, data: { kind: 'index', topics: [] } },
    ])
  })

  it('ignores a reply to a probe sent before the reload, whether it arrives before or after the reloaded page loads', () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const firstProbe = harness.lastRequestId()
    vi.advanceTimersByTime(500)
    const secondProbe = harness.lastRequestId()
    void harness.embed.actions.submit({ downloadCopy: false })
    harness.markEditorReloading()
    replyResult(harness, firstProbe, NO_DOCUMENT_RESULT)
    harness.iframe.dispatchEvent(new Event('load'))
    replyResult(harness, secondProbe, NO_DOCUMENT_RESULT)
    expect(postedActions(harness)).toEqual([])
    replyResult(harness, harness.lastRequestId(), NO_DOCUMENT_RESULT)
    expect(postedActions(harness).map((message) => message.type)).toEqual(['SUBMIT'])
  })

  it.each([
    { editor: 'never answers', answer: (): void => {}, warnings: 1 },
    { editor: 'answered before the reload', answer: (harness: Harness): void => harness.reply({ type: 'EDITOR_READY', data: {} }), warnings: 0 },
  ])('warns 30 s after mount, through a reload, only when the editor $editor', ({ answer, warnings }) => {
    vi.useFakeTimers()
    const warn = vi.fn<BridgeLogger['warn']>()
    const harness = makeHarness({ booting: true, logger: { ...NOOP_LOGGER, warn } })
    vi.advanceTimersByTime(1_000)
    answer(harness)
    harness.markEditorReloading()
    vi.advanceTimersByTime(29_000)
    expect(warn.mock.calls.filter(([event]) => event === 'editor.ready_fallback_timeout')).toHaveLength(warnings)
  })

  it('does not warn that the editor never answered when it answers during a reload', () => {
    vi.useFakeTimers()
    const warn = vi.fn<BridgeLogger['warn']>()
    const harness = makeHarness({ booting: true, logger: { ...NOOP_LOGGER, warn } })
    harness.markEditorReloading()
    harness.reply({ type: 'EDITOR_READY', data: {} })
    vi.advanceTimersByTime(30_000)
    expect(warn).not.toHaveBeenCalledWith('editor.ready_fallback_timeout', expect.anything())
  })

  it('sends no probe when the reloaded page loads after the probe window with nothing held', () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    harness.markEditorReloading()
    vi.advanceTimersByTime(35_000)
    const probesBeforeLoad = probeCount(harness)
    harness.iframe.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(1_000)
    expect(probeCount(harness)).toBe(probesBeforeLoad)
  })

  it('stays down when disposed while the editor reloads', () => {
    vi.useFakeTimers()
    const harness = makeHarness()
    harness.markEditorReloading()
    harness.embed.lifecycle.dispose()
    const probesAtDispose = probeCount(harness)
    harness.iframe.dispatchEvent(new Event('load'))
    vi.advanceTimersByTime(5_000)
    expect(probeCount(harness)).toBe(probesAtDispose)
  })

  it('keeps a held request across an editor reload and posts it once the editor answers', async () => {
    const warn = vi.fn<BridgeLogger['warn']>()
    const harness = makeHarness({ booting: true, logger: { ...NOOP_LOGGER, warn } })
    const pending = harness.embed.actions.getDocumentation()
    harness.markEditorReloading()
    expect(postedActions(harness)).toEqual([])
    expect(warn).not.toHaveBeenCalledWith('iframe.request_lost_to_reload', expect.anything())
    harness.iframe.dispatchEvent(new Event('load'))
    harness.reply({ type: 'DOCUMENT_LOADED', data: { document_id: 'doc_reloaded' } })
    const request = postedActions(harness)
    expect(request.map((message) => message.type)).toEqual(['GET_DOCUMENTATION'])
    replyResult(harness, request[0]?.request_id ?? '', { success: true, data: { kind: 'index', topics: [] } })
    expect(await pending).toEqual({ success: true, data: { kind: 'index', topics: [] } })
  })

  it('counts the time spent serializing against the request timeout', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const calledAtMs = Date.now()
    const slowInput = {
      get topic(): undefined {
        vi.setSystemTime(calledAtMs + 200)
        return undefined
      },
    }
    const onSettled = vi.fn()
    void harness.embed.actions.getDocumentation(slowInput).then(onSettled)
    await vi.advanceTimersByTimeAsync(59_799)
    expect(onSettled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onSettled).toHaveBeenCalledWith(expect.objectContaining({ success: false, error: expect.objectContaining({ code: 'unexpected:timeout' }) }))
  })

  it('posts an action called from a DOCUMENT_LOADED listener at once', () => {
    const harness = makeHarness({ booting: true })
    const postedInListener: string[] = []
    harness.embed.events.on('DOCUMENT_LOADED', () => {
      void harness.embed.actions.getDocumentation()
      postedInListener.push(...postedActions(harness).map((message) => message.type))
    })
    harness.reply({ type: 'DOCUMENT_LOADED', data: { document_id: 'doc_1' } })
    expect(postedInListener).toEqual(['GET_DOCUMENTATION'])
  })

  // Overlapping held requests keep the probe running; its outstanding ids are bounded in memory.
  it('bounds the outstanding probe ids to one request lifetime, dropping a reply to an older probe', async () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    const oldProbe = harness.lastRequestId()
    void harness.embed.actions.getDocumentation()
    await vi.advanceTimersByTimeAsync(50_000)
    void harness.embed.actions.getDocumentation()
    await vi.advanceTimersByTimeAsync(20_000)
    replyResult(harness, oldProbe, NO_DOCUMENT_RESULT)
    expect(postedActions(harness)).toEqual([])
    replyResult(harness, harness.lastRequestId(), NO_DOCUMENT_RESULT)
    expect(postedActions(harness).map((message) => message.type)).toEqual(['GET_DOCUMENTATION'])
  })

  // An emptied deleteFields input means "delete every field in the document".
  it('posts the deleteFields input as it was at the call, even when mutated while held', () => {
    const harness = makeHarness({ booting: true })
    const input: DeleteFieldsInput = { page: 2 }
    void harness.embed.actions.deleteFields(input)
    delete input.page
    harness.reply({ type: 'EDITOR_READY', data: {} })
    expect(postedActions(harness)).toMatchObject([{ type: 'DELETE_FIELDS', data: { page: 2 } }])
  })

  it('posts nested array inputs as they were at the call, even when mutated while held', () => {
    const harness = makeHarness({ booting: true })
    const input: BatchSetFieldValuesInput = { updates: [{ fieldId: 'f1', value: 'Ada' }] }
    void harness.embed.actions.batchSetFieldValues(input)
    const firstUpdate = input.updates[0]
    if (firstUpdate !== undefined) {
      firstUpdate.value = 'Grace'
    }
    input.updates.push({ fieldId: 'f2', value: 'Lovelace' })
    harness.reply({ type: 'EDITOR_READY', data: {} })
    expect(postedActions(harness)).toMatchObject([
      { type: 'BATCH_SET_FIELD_VALUES', data: { updates: [{ field_id: 'f1', value: 'Ada' }] } },
    ])
  })

  it('resolves a held request with unexpected:bridge_disposed, unposted, when disposed while waiting', async () => {
    const harness = makeHarness({ booting: true })
    const pending = harness.embed.actions.getDocumentation()
    harness.embed.lifecycle.dispose()
    expect(await pending).toEqual({
      success: false,
      error: { code: 'unexpected:bridge_disposed', message: 'Editor bridge was disposed' },
    })
    expect(postedActions(harness)).toEqual([])
  })

  // A logger is consumer code: disposing from inside it must settle every request, and
  // nothing may be posted into the disposed bridge afterwards (a release is logged once posted).
  it.each([
    { event: 'iframe.request_held_until_ready', booting: true, postedBeforeDispose: [] },
    { event: 'iframe.request_released', booting: true, postedBeforeDispose: ['GET_DOCUMENTATION'] },
    { event: 'iframe.request_sent', booting: false, postedBeforeDispose: [] },
  ])('settles every request and posts nothing more when the logger disposes on $event', async ({ event, booting, postedBeforeDispose }) => {
    const disposeOn = (logged: string): void => {
      if (logged === event) {
        harness.embed.lifecycle.dispose()
      }
    }
    const logger: BridgeLogger = { ...NOOP_LOGGER, info: disposeOn }
    const harness = makeHarness({ booting, logger })
    const requests = [harness.embed.actions.getDocumentation(), harness.embed.actions.getDocumentation()]
    harness.reply({ type: 'EDITOR_READY', data: {} })
    for (const result of await Promise.all(requests)) {
      expect(result).toEqual({ success: false, error: { code: 'unexpected:bridge_disposed', message: 'Editor bridge was disposed' } })
    }
    expect(postedActions(harness).map((message) => message.type)).toEqual(postedBeforeDispose)
  })

  it('stops probing for good once a probe answer reports a loaded document, without a late warning', () => {
    vi.useFakeTimers()
    const warn = vi.fn()
    const harness = makeHarness({ booting: true, logger: { ...NOOP_LOGGER, warn } })
    replyResult(harness, harness.lastRequestId(), { success: true, data: { fields: [] } })
    expect(vi.getTimerCount()).toBe(0)
    const probesAtLoad = probeCount(harness)
    vi.advanceTimersByTime(31_000)
    expect(probeCount(harness)).toBe(probesAtLoad)
    expect(warn).not.toHaveBeenCalled()
  })

  it('stops the readiness probe loop at the end of the probe window when nothing is held (bounded probing)', () => {
    vi.useFakeTimers()
    const harness = makeHarness({ booting: true })
    // The editor never confirms readiness; probes fire every 500ms until the
    // 30s window ends, then stop.
    vi.advanceTimersByTime(30_000)
    const countAtWindowEnd = probeCount(harness)
    expect(countAtWindowEnd).toBeGreaterThan(1)
    vi.advanceTimersByTime(30_000)
    expect(probeCount(harness)).toBe(countAtWindowEnd)
  })

  it('a throwing logger never affects bridge behavior', async () => {
    const boom = () => {
      throw new Error('log boom')
    }
    const harness = makeHarness({ logger: { debug: boom, info: boom, warn: boom, error: boom } })
    const promise = harness.embed.actions.getFields()
    replyResult(harness, harness.lastRequestId(), { success: true, data: { fields: [] } })
    await expect(promise).resolves.toEqual({ success: true, data: { fields: [] } })
    // Disposal must not throw either.
    expect(() => harness.embed.lifecycle.dispose()).not.toThrow()
  })

  it('an async-rejecting logger never surfaces as an unhandled rejection', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const rejecting = () => Promise.reject(new Error('async log boom'))
    const harness = makeHarness({ logger: { debug: rejecting, info: rejecting, warn: rejecting, error: rejecting } })
    const promise = harness.embed.actions.getFields()
    replyResult(harness, harness.lastRequestId(), { success: true, data: { fields: [] } })
    await expect(promise).resolves.toEqual({ success: true, data: { fields: [] } })
    // Let any microtask-queued rejections flush.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unhandled).not.toHaveBeenCalled()
    process.off('unhandledRejection', unhandled)
  })

  it('ignores messages from a foreign origin', async () => {
    const harness = makeHarness()
    const promise = harness.embed.actions.getFields()
    window.dispatchEvent(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'REQUEST_RESULT',
          data: { request_id: harness.lastRequestId(), result: { success: true, data: { fields: [] } } },
        }),
        origin: 'https://evil.example.com',
        source: harness.contentWindow,
      }),
    )
    // The foreign-origin reply is ignored; the request stays pending until disposed.
    harness.embed.lifecycle.dispose()
    const result = await promise
    expect(result.success).toBe(false)
  })

  it('disposes idempotently, invoking onDispose exactly once', () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    const onDispose = vi.fn()
    const { embed } = attachEmbed({ getIframe: () => iframe, editorOrigin: EDITOR_ORIGIN, onDispose })
    embed.lifecycle.dispose()
    embed.lifecycle.dispose()
    expect(onDispose).toHaveBeenCalledTimes(1)
  })
})
