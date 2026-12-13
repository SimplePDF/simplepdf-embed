import { isToolUIPart, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai'
import type { ByokConfig } from './byok'
import { runByokStream } from './byok/transport'
import type { FormId } from './demo/forms'

// Where a turn's requests go: the provider the visitor configured in this browser,
// or the hosted Copilot server (/api/chat).
export type ChatDestination = { kind: 'byok'; config: ByokConfig } | { kind: 'hosted' }

// One visitor message and every request and tool call it leads to. The turn is
// the only owner of automatic continuation: once it ends (Stop, an editor or
// conversation switch, a credential change), nothing it started runs, reports
// back or sends again, and a later turn never inherits its destination.
export type ChatTurn = {
  destination: ChatDestination
  form: FormId
  toolCallIds: Set<string>
}

export type TurnController = {
  start: (turn: { destination: ChatDestination; form: FormId }) => ChatTurn
  end: () => void
  current: () => ChatTurn | null
}

export const createTurnController = (): TurnController => {
  const state: { live: ChatTurn | null } = { live: null }
  return {
    start: ({ destination, form }) => {
      const turn: ChatTurn = { destination, form, toolCallIds: new Set() }
      state.live = turn
      return turn
    },
    end: () => {
      state.live = null
    },
    current: () => state.live,
  }
}

const lastStepToolCallIds = (messages: UIMessage[]): string[] => {
  const last = messages.at(-1)
  if (last === undefined) {
    return []
  }
  const lastStepStart = last.parts.map((part) => part.type).lastIndexOf('step-start')
  return last.parts.slice(lastStepStart + 1).flatMap((part) => (isToolUIPart(part) ? [part.toolCallId] : []))
}

// The SDK's sendAutomaticallyWhen: the next step is sent only for tool calls of
// the live turn, so a stopped turn, a restored history or another chat's late
// results never send on their own.
export const continueWithinLiveTurn =
  (turns: TurnController) =>
  ({ messages }: { messages: UIMessage[] }): boolean => {
    const turn = turns.current()
    if (turn === null || !lastAssistantMessageIsCompleteWithToolCalls({ messages })) {
      return false
    }
    return lastStepToolCallIds(messages).every((toolCallId) => turn.toolCallIds.has(toolCallId))
  }

// The transport's fetch: a request goes to the live turn's destination, never to
// whatever is configured by the time it leaves, and without a live turn it is
// refused rather than sent anywhere.
export const fetchForLiveTurn =
  ({
    turns,
    fetchHosted,
  }: {
    turns: TurnController
    fetchHosted: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  }) =>
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const turn = turns.current()
    if (turn === null) {
      return Promise.resolve(
        new Response(JSON.stringify({ error: 'bad_request', message: 'No live turn' }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    const { destination } = turn
    switch (destination.kind) {
      case 'byok':
        return runByokStream({ config: destination.config, init })
      case 'hosted':
        return fetchHosted(input, init)
      default:
        destination satisfies never
        return fetchHosted(input, init)
    }
  }
