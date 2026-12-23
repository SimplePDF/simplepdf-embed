import type { UIMessage } from 'ai'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { REPLY_CUT_OFF, REPLY_INTERRUPTED, REPLY_STREAM_FAILED, REPLY_TIMEOUT } from '../../lib/chat_turn'
import { i18n, i18nReady } from '../../lib/i18n'
import { settleAbandonedToolCalls } from '../../lib/tools/tool_call_state'
import { BUILD_BUDGET_SPENT, wrapToolData } from '../../lib/tools/tool_output'
import { ChatLLMMessage } from './chat_llm_message'
import { cutOffStatus, replyNotice, toBlocks } from './chat_reply'

// A provider controls how many status polls and retries land in a single
// message. Exercise that sequence without depending on its timing.
it('shows only the latest build outcome and keeps editor diagnostics private', async () => {
  await i18nReady
  const message: UIMessage = { id: 'm', role: 'assistant', parts: [] }
  const render = (active = false) =>
    renderToStaticMarkup(<ChatLLMMessage message={message} active={active} />)
  for (const result of [
    { status: 'running' },
    { status: 'failed', error: { code: 'compile_error', message: 'private source' } },
  ]) {
    message.parts.push({
      type: 'tool-buildPdf',
      toolCallId: result.status,
      state: 'output-available',
      input: {},
      output: wrapToolData(result),
    })
  }
  expect(render()).toContain(i18n.t('toolInvocation.build.layout'))
  expect(replyNotice(message)).toBe('error')
  expect(render()).not.toContain('private source')
  expect(render(true)).not.toContain(i18n.t('toolInvocation.build.layout'))
  expect(render(true)).toContain(i18n.t('toolInvocation.build.reviewing'))
  message.metadata = REPLY_TIMEOUT
  expect(render()).toContain(i18n.t('toolInvocation.build.layout'))
  expect(render()).toContain(i18n.t('toolInvocation.build.replyTimeout'))
  message.metadata = undefined
  // The provider can start reading a guide before a running job is polled.
  message.parts.push({
    type: 'tool-buildPdf',
    toolCallId: 'initial',
    state: 'output-available',
    input: {},
    output: wrapToolData({ status: 'running' }),
  })
  message.parts.push({
    type: 'tool-getDocumentation',
    toolCallId: 'guide',
    state: 'output-available',
    input: {},
    output: {},
  })
  expect(render(true)).toContain(i18n.t('toolInvocation.names.buildPdf'))
  expect(render(true)).not.toContain(i18n.t('toolInvocation.build.unknown'))
  expect(render()).toContain(i18n.t('toolInvocation.build.unknown'))
  expect(render()).not.toContain('data-status="error"')
  expect(replyNotice(message)).toBe('info')
  message.parts.push({
    type: 'tool-buildPdf',
    toolCallId: 'retry',
    state: 'output-available',
    input: {},
    output: wrapToolData({ status: 'succeeded' }),
  })
  expect(render(true)).toContain(i18n.t('toolInvocation.names.buildPdf'))
  expect(render(true)).toContain('motion-safe:animate-spin')
  expect(render(true)).not.toContain(i18n.t('toolInvocation.build.succeeded'))
  expect(render()).toContain(i18n.t('toolInvocation.build.draft'))
  message.parts.push({ type: 'text', text: 'Here is January.', state: 'done' })
  const [stopped] = settleAbandonedToolCalls(
    [
      {
        ...message,
        parts: [
          ...message.parts,
          { type: 'tool-buildPdf', toolCallId: 'year', state: 'input-streaming', input: {} },
        ],
      },
    ],
    { reason: 'Cancelled' },
  )
  expect(renderToStaticMarkup(<ChatLLMMessage message={stopped} active={false} />)).toContain(
    i18n.t('toolInvocation.build.draft'),
  )
  message.parts.push(
    { type: 'tool-getDocumentation', toolCallId: 'forms', state: 'output-available', input: {}, output: {} },
    { type: 'step-start' },
  )
  expect(render()).toContain(i18n.t('toolInvocation.build.draft'))
  message.parts.push({ type: 'text', text: 'Your PDF is ready.' })
  expect(replyNotice(stopped)).toBeNull()
  expect(replyNotice(message)).toBe('info')
  const retry = render()
  expect(retry).toContain(i18n.t('toolInvocation.build.succeeded'))
  expect(retry).not.toContain(i18n.t('toolInvocation.build.layout'))
  expect(retry.match(/role="status"/g)).toHaveLength(1)

  // An interruption before the closing reply leaves the current draft visible.
  message.parts.pop()
  message.parts.push({ type: 'text', text: 'Your', state: 'streaming' })
  expect(render()).toContain(i18n.t('toolInvocation.build.draft'))
  message.parts.pop()
  message.parts.push({ type: 'text', text: 'Your', state: 'done' })
  message.metadata = REPLY_TIMEOUT
  const reviewed = render()
  expect(reviewed).toContain(i18n.t('toolInvocation.build.draft'))
  expect(reviewed).toContain(i18n.t('toolInvocation.build.replyTimeout'))
  expect(reviewed).not.toContain(i18n.t('toolInvocation.build.timeout'))
})

// The first PDF is still open in the editor when a rejected retry is followed by a call
// the reply never finished.
it.each([
  REPLY_CUT_OFF,
  REPLY_INTERRUPTED,
  REPLY_STREAM_FAILED,
  REPLY_TIMEOUT,
])('keeps the build that ran beside a rejected retry and an unfinished call (%s)', async (cutOff) => {
  await i18nReady
  const message: UIMessage = {
    id: 'cut',
    role: 'assistant',
    metadata: cutOff,
    parts: [
      {
        type: 'tool-buildPdf',
        toolCallId: 'built',
        state: 'output-available',
        input: { action: 'build', code: '= Invoice' },
        output: wrapToolData({ status: 'succeeded' }),
      },
      {
        type: 'tool-buildPdf',
        toolCallId: 'rejected',
        state: 'output-error',
        input: { action: 'build' },
        errorText: 'Invalid input',
      },
      {
        type: 'tool-buildPdf',
        toolCallId: 'unfinished',
        state: 'output-error',
        input: {},
        errorText: cutOff,
      },
    ],
  }
  const kinds = toBlocks(message).map((block) => (block.kind === 'build' ? block.status : block.kind))
  expect(kinds).toEqual(['succeeded', cutOffStatus(cutOff)])
})

// The executor refuses builds past the budget; the refusal never ran, so the last
// published PDF stays the reply's outcome.
it('keeps the last build outcome when a build past the budget is refused', async () => {
  await i18nReady
  const message: UIMessage = {
    id: 'budget',
    role: 'assistant',
    parts: [
      {
        type: 'tool-buildPdf',
        toolCallId: 'last',
        state: 'output-available',
        input: {},
        output: wrapToolData({ status: 'succeeded' }),
      },
      {
        type: 'tool-buildPdf',
        toolCallId: 'refused',
        state: 'output-error',
        input: { action: 'build', code: '= Again' },
        errorText: BUILD_BUDGET_SPENT,
      },
      { type: 'text', text: 'The calendar is ready apart from the artwork polish.', state: 'done' },
    ],
  }
  const html = renderToStaticMarkup(<ChatLLMMessage message={message} active={false} />)
  expect(html).toContain(i18n.t('toolInvocation.build.succeeded'))
  expect(html).not.toContain(i18n.t('toolInvocation.build.failed'))
  expect(replyNotice(message)).toBe('info')
})

// Only the provider chooses the order and targets of tool retries in a reply.
it('keeps the error badge until the failed field update itself succeeds', () => {
  const update = { type: 'tool-setFieldValue', input: { fieldId: 'a', value: 'yes' } } as const
  const message: UIMessage = {
    id: 'm',
    role: 'assistant',
    parts: [
      { ...update, toolCallId: 'first', state: 'output-error', errorText: 'Failed' },
      {
        ...update,
        toolCallId: 'second',
        input: { ...update.input, fieldId: 'b' },
        state: 'output-available',
        output: {},
      },
      { type: 'text', text: 'Updated one field.' },
    ],
  }
  expect(replyNotice(message)).toBe('error')
  const batch = {
    type: 'tool-batchSetFieldValues',
    input: { updates: [update.input, { fieldId: 'c', value: 'text' }] },
  } as const
  message.parts.push({ ...batch, toolCallId: 'batch', state: 'output-error', errorText: 'Rejected' })
  message.parts.push({
    ...update,
    input: { fieldId: 'a', value: 'checked' },
    toolCallId: 'retry',
    state: 'output-available',
    output: {},
  })
  expect(replyNotice(message)).toBe('error')
  message.parts.push({
    ...batch,
    input: { updates: [{ fieldId: 'c', value: 'fixed' }] },
    toolCallId: 'corrected',
    state: 'output-available',
    output: {},
  })
  expect(replyNotice(message)).toBe('info')
})
