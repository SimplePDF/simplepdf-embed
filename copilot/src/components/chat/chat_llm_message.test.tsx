import type { UIMessage } from 'ai'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { REPLY_TIMEOUT } from '../../lib/chat_turn'
import { i18n, i18nReady } from '../../lib/i18n'
import { settleAbandonedToolCalls } from '../../lib/tools/tool_call_state'
import { wrapToolData } from '../../lib/tools/tool_output'
import { ChatLLMMessage } from './chat_llm_message'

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
  expect(render()).not.toContain('private source')
  expect(render(true)).not.toContain(i18n.t('toolInvocation.build.layout'))
  expect(render(true)).toContain(i18n.t('toolInvocation.build.reviewing'))
  message.metadata = REPLY_TIMEOUT
  expect(render()).toContain(i18n.t('toolInvocation.build.layout'))
  expect(render()).toContain(i18n.t('toolInvocation.build.replyTimeout'))
  message.metadata = undefined
  message.parts.push({
    type: 'tool-getDocumentation',
    toolCallId: 'guide',
    state: 'output-available',
    input: {},
    output: {},
  })
  message.parts.push({
    type: 'tool-buildPdf',
    toolCallId: 'retry',
    state: 'output-available',
    input: {},
    output: wrapToolData({ status: 'succeeded' }),
  })
  expect(render(true)).toContain(i18n.t('toolInvocation.build.progress'))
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
