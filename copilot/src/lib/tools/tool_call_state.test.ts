import type { UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import { hasOutstandingToolCalls, settleAbandonedToolCalls } from './tool_call_state'

const userMessage: UIMessage = {
  id: 'u1',
  role: 'user',
  parts: [{ type: 'text', text: 'Create an invoice' }],
}

const pendingBuild: UIMessage = {
  id: 'a1',
  role: 'assistant',
  parts: [
    { type: 'tool-buildPdf', toolCallId: 'call_1', state: 'input-available', input: { code: '= Invoice' } },
  ],
}

const finishedBuild: UIMessage = {
  id: 'a1',
  role: 'assistant',
  parts: [
    {
      type: 'tool-buildPdf',
      toolCallId: 'call_1',
      state: 'output-available',
      input: { code: '= Invoice' },
      output: { status: 'succeeded' },
    },
  ],
}

// Sending while a build still runs produced AI_MissingToolResultsError: the late
// result landed on the new user message, leaving the build call without one.
describe(hasOutstandingToolCalls.name, () => {
  it('holds the chat while the last turn has a tool call without a result', () => {
    expect(hasOutstandingToolCalls([userMessage, pendingBuild])).toBe(true)
  })

  it('frees the chat once every tool call has its result', () => {
    expect(hasOutstandingToolCalls([userMessage, finishedBuild])).toBe(false)
    expect(hasOutstandingToolCalls([userMessage])).toBe(false)
    expect(hasOutstandingToolCalls([])).toBe(false)
  })
})

describe(settleAbandonedToolCalls.name, () => {
  it('gives an abandoned call an error result, so the conversation can continue', () => {
    const settled = settleAbandonedToolCalls([userMessage, pendingBuild], {
      reason: 'Cancelled: the user stopped this turn.',
    })
    expect(settled[1]?.parts[0]).toMatchObject({
      state: 'output-error',
      errorText: 'Cancelled: the user stopped this turn.',
    })
    expect(hasOutstandingToolCalls(settled)).toBe(false)
  })

  // Stopping while the arguments still streamed left a spinning card forever.
  it('drops a call whose arguments were still streaming', () => {
    const streaming: UIMessage = {
      id: 'a1',
      role: 'assistant',
      parts: [
        { type: 'text', text: 'Building' },
        { type: 'tool-buildPdf', toolCallId: 'call_1', state: 'input-streaming', input: { code: '= Inv' } },
      ],
    }
    const settled = settleAbandonedToolCalls([userMessage, streaming], { reason: 'x' })
    expect(settled[1]?.parts).toEqual([{ type: 'text', text: 'Building' }])
  })

  it('returns the very same messages when nothing is pending', () => {
    const messages = [userMessage, finishedBuild]
    expect(settleAbandonedToolCalls(messages, { reason: 'x' })).toBe(messages)
  })
})
