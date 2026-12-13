import type { UIMessage } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import { createChatTransport } from './chat_transport'
import { createSessionChat, createTurnController } from './chat_turn'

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
    getForm: () => 'create',
    getDemoGate: () => ({ kind: 'demo', model: 'anthropic_haiku_4_5' }),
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
  turns.start({ destination: { kind: 'hosted' }, form: 'create', chatKey })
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

  // A Create model calling getFields leaves a rejected call that the boundary
  // would refuse on every later request.
  it("leaves out another mode's rejected call", async () => {
    const body = await sendHosted({
      chatKey: 'create:en|en',
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Create an invoice' }] },
        {
          id: 'a1',
          role: 'assistant',
          parts: [
            {
              type: 'tool-getFields',
              toolCallId: 'call_1',
              state: 'output-error',
              input: {},
              errorText: 'Unknown tool',
            },
          ],
        },
      ],
    })
    expect(JSON.stringify(body)).not.toContain('tool-getFields')
  })
})
