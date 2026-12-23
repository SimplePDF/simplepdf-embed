import { DefaultChatTransport, type UIMessage } from 'ai'
import type { DemoGate } from '../routes/index'
import type { ChatRequestBody } from './api_envelope'
import { describeDestination, fetchForLiveTurn, type TurnController } from './chat_turn'
import { type FormId, getChatMode } from './demo/forms'
import { toolResultCapabilities, withoutRejectedCallsOfOtherMode } from './tools/definitions'
import { prepareBuildHistory } from './tools/tool_output'

export const createChatTransport = ({
  turns,
  getLanguageLabel,
  getForm,
  getDemoGate,
  fetchHosted,
}: {
  turns: TurnController
  getLanguageLabel: () => string
  getForm: () => FormId
  getDemoGate: () => DemoGate
  fetchHosted: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
}): DefaultChatTransport<UIMessage> =>
  new DefaultChatTransport({
    api: '/api/chat',
    prepareSendMessagesRequest: ({ messages, trigger, messageId }) => {
      const turn = turns.current()
      const form = turn?.form ?? getForm()
      const mode = getChatMode(form)
      const history = withoutRejectedCallsOfOtherMode(messages, { mode })
      const envelope = { language_label: getLanguageLabel(), form, trigger, messageId }
      const target = (() => {
        switch (mode) {
          case 'fill':
            return null
          case 'create':
            return turn && describeDestination({ destination: turn.destination, demoGate: getDemoGate() })
          default:
            return mode satisfies never
        }
      })()
      const body: ChatRequestBody = {
        ...envelope,
        messages: prepareBuildHistory(history, {
          ...toolResultCapabilities(target?.provider ?? null),
          hostedEnvelope: target && !target.browserDirect ? envelope : undefined,
        }),
      }
      return { body }
    },
    // The hosted route's demo entitlement is config-gated server-side (no
    // `?share=` token rides on the request).
    fetch: fetchForLiveTurn({ turns, fetchHosted }),
  })
