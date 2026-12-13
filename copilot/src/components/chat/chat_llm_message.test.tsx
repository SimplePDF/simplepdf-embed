import type { UIMessage } from 'ai'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { REPLY_TIMEOUT } from '../../lib/chat_turn'
import { i18n, i18nReady } from '../../lib/i18n'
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
  const retry = render()
  expect(retry).toContain(i18n.t('toolInvocation.build.succeeded'))
  expect(retry).not.toContain(i18n.t('toolInvocation.build.layout'))
  expect(retry.match(/role="status"/g)).toHaveLength(1)

  // A later review reply can time out even after the PDF opened.
  message.metadata = REPLY_TIMEOUT
  const reviewed = render()
  expect(reviewed).toContain(i18n.t('toolInvocation.build.succeeded'))
  expect(reviewed).toContain(i18n.t('toolInvocation.build.replyTimeout'))
  expect(reviewed).not.toContain(i18n.t('toolInvocation.build.timeout'))
})
