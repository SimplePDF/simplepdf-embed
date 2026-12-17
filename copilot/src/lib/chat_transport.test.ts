import type { UIMessage } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import { CALLS, TEST_FORM } from './chat_test_fixtures'
import { createChatTransport } from './chat_transport'
import { createSessionChat, createTurnController } from './chat_turn'
import { wrapToolData } from './tools/tool_output'

const otherModeToolType: `tool-${string}` = `tool-${CALLS.otherModeToolName}`

// What the hosted route receives, captured at the browser's fetch.
const sendHosted = async ({
  chatKey,
  messages,
}: {
  chatKey: string
  messages: UIMessage[]
}): Promise<unknown> => {
  const turns = createTurnController()
  const bodies: string[] = []
  const transport = createChatTransport({
    turns,
    getLanguageLabel: () => 'English',
    getForm: () => TEST_FORM,
    getDemoGate: () => ({ kind: 'demo', model: 'anthropic_haiku_5_5' }),
    fetchHosted: (_input, init) => {
      bodies.push(typeof init?.body === 'string' ? init.body : '')
      return Promise.resolve(new Response('{}', { status: 500 }))
    },
  })
  const chat = createSessionChat({
    chatKey,
    messages,
    transport,
    turns,
    executeToolCall: () => {},
    onError: () => {},
  })
  turns.start({ destination: { kind: 'hosted' }, form: TEST_FORM, chatKey, documentId: chatKey })
  void chat.sendMessage({ text: 'Create an invoice' })
  await vi.waitFor(() => expect(bodies).toHaveLength(1))
  return JSON.parse(bodies[0] ?? '{}')
}

describe('hosted chat request body', () => {
  // The chat key names the editor, a ?url= document's URL (and its recipient
  // link) included: it must never leave the browser.
  it('carries only what the route reads, and nothing derived from the chat key', async () => {
    const chatKey = 'https://demo.simplepdf.com/documents/example?link=private|en'
    const body = await sendHosted({ chatKey, messages: [] })
    // messageId is undefined on a new message, so JSON leaves it out.
    expect(Object.keys(body ?? {}).sort()).toEqual(['form', 'language_label', 'messages', 'trigger'])
    expect(JSON.stringify(body)).not.toContain('link=private')
  })

  // The rendered PDF cannot reveal whether the request replays signed
  // reasoning against a preview that is no longer in the conversation.
  it('omits stale Claude signatures after a second build replaces the first preview', async () => {
    const builds = ['PAGES', 'LAYOUT'].map(
      (step): UIMessage => ({
        id: step,
        role: 'assistant',
        parts: [
          {
            type: 'reasoning',
            text: 'check',
            providerMetadata: { anthropic: { signature: 'signed-' + step } },
          },
          {
            type: 'tool-buildPdf',
            toolCallId: step,
            state: 'output-available',
            input: { action: 'build', code: step },
            output: wrapToolData({
              status: 'succeeded',
              preview: { success: true, data: { imageDataUrl: `data:image/png;base64,${step}` } },
            }),
          },
        ],
      }),
    )
    const sent = JSON.stringify(await sendHosted({ chatKey: TEST_FORM, messages: builds }))
    expect(sent).toContain('base64,LAYOUT')
    expect(sent).not.toContain('base64,PAGES')
    expect(sent).not.toContain('signed-')
  })

  // A model calling a tool of the other mode leaves a rejected call that the
  // boundary would refuse on every later request.
  it("leaves out another mode's rejected call", async () => {
    const body = await sendHosted({
      chatKey: `${TEST_FORM}:en|en`,
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Create an invoice' }] },
        {
          id: 'a1',
          role: 'assistant',
          parts: [
            {
              type: otherModeToolType,
              toolCallId: 'call_1',
              state: 'output-error',
              input: {},
              errorText: 'Unknown tool',
            },
          ],
        },
      ],
    })
    expect(JSON.stringify(body)).not.toContain(otherModeToolType)
  })
})
