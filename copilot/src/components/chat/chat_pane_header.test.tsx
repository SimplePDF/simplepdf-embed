// @vitest-environment jsdom
import { type Chat, useChat } from '@ai-sdk/react'
import { fireEvent, render, waitFor } from '@testing-library/react'
import type { UIMessage } from 'ai'
import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { createChatTransport } from '../../lib/chat_transport'
import { createSessionChat, createTurnController } from '../../lib/chat_turn'
import { DEFAULT_FORM_ID } from '../../lib/demo/forms'
import { ChatPaneHeader } from './chat_pane_header'
import { LanguagePicker } from './language_picker'

// A fast provider (DeepSeek) delivers a long reply in one network read: the SDK
// writes each chunk separately and ChatPane re-renders the header for every one,
// more than React's 50 nested updates.
const BURST_WORDS = 200
const CHAT_KEY = `${DEFAULT_FORM_ID}|en`

const event = (chunk: unknown): string => `data: ${JSON.stringify(chunk)}\n\n`

const burstReply = (): Response =>
  new Response(
    [
      event({ type: 'start' }),
      event({ type: 'start-step' }),
      event({ type: 'text-start', id: 'reply' }),
      ...Array.from({ length: BURST_WORDS }, (_, index) =>
        event({ type: 'text-delta', id: 'reply', delta: `w${index} ` }),
      ),
      event({ type: 'text-end', id: 'reply' }),
      event({ type: 'finish-step' }),
      event({ type: 'finish' }),
      'data: [DONE]\n\n',
    ].join(''),
    { headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } },
  )

const noop = (): void => {}

const ChatWithHeader = ({ chat }: { chat: Chat<UIMessage> }): ReactElement => {
  const { messages } = useChat({ chat })
  const replyText = messages
    .flatMap((message) => message.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])))
    .join('')
  return (
    <div>
      <ChatPaneHeader
        activeModelLabel={null}
        hasCustomInstructions={false}
        isReady
        chatStatusMessage=""
        isStreaming={false}
        onOpenModelPicker={noop}
        onStop={noop}
        language="en"
        onLanguageChange={noop}
      />
      <p data-testid="reply">{replyText}</p>
    </div>
  )
}

describe('the chat header under a streamed reply', () => {
  it('renders a reply whose chunks all arrive in one network read without an update loop', async () => {
    const turns = createTurnController()
    const chatErrors: string[] = []
    const chat = createSessionChat({
      chatKey: CHAT_KEY,
      messages: [],
      transport: createChatTransport({
        turns,
        getLanguageLabel: () => 'English',
        getForm: () => DEFAULT_FORM_ID,
        getDemoGate: () => ({ kind: 'demo', model: 'anthropic_haiku_4_5' }),
        fetchHosted: () => Promise.resolve(burstReply()),
      }),
      turns,
      executeToolCall: noop,
      onError: (error) => chatErrors.push(error.message),
    })
    const view = render(<ChatWithHeader chat={chat} />)
    turns.start({ destination: { kind: 'hosted' }, form: DEFAULT_FORM_ID, chatKey: CHAT_KEY })
    await chat.sendMessage({ text: 'Hello' })
    expect(chatErrors).toEqual([])
    await waitFor(() => expect(view.getByTestId('reply').textContent).toContain(`w${BURST_WORDS - 1}`))
  })

  it('opens the language picker on a fresh search with its input focused, and clears the search on close', () => {
    const view = render(<LanguagePicker value="en" onChange={noop} />)
    const trigger = view.getByRole('button', { name: /languagePicker\.label/ })
    fireEvent.click(trigger)
    const searchInput = view.getByPlaceholderText('languagePicker.search')
    expect(document.activeElement).toBe(searchInput)
    fireEvent.change(searchInput, { target: { value: 'fra' } })
    fireEvent.keyDown(searchInput, { key: 'Escape' })
    expect(view.queryByPlaceholderText('languagePicker.search')).toBeNull()
    fireEvent.click(trigger)
    expect(view.getByPlaceholderText('languagePicker.search')).toHaveProperty('value', '')
  })
})
