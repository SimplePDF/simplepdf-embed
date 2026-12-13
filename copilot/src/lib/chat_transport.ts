import { DefaultChatTransport, type UIMessage } from 'ai'
import type { DemoGate } from '../routes/index'
import type { ChatRequest } from '../server/tools'
import { CHAT_REQUEST_MAX_BYTES } from './api_envelope'
import { describeDestination, fetchForLiveTurn, type TurnController } from './chat_turn'
import { type FormId, getChatMode } from './demo/forms'
import { monitoring } from './monitoring'
import { readsToolResultImages, withoutRejectedCallsOfOtherMode } from './tools/definitions'
import { dropBuildPreviews, jsonBytes, keepLatestBuildPreview } from './tools/tool_output'

// The request envelope: exactly what ChatRequestSchema reads plus the SDK's
// trigger and messageId. The chat id stays local: it names the editor (a ?url=
// document's URL included) and never leaves the browser.
type ChatRequestBody = ChatRequest & { trigger: string; messageId: string | undefined }

const prepareMessages = ({
  messages,
  form,
  turns,
  demoGate,
}: {
  messages: UIMessage[]
  form: FormId
  turns: TurnController
  demoGate: DemoGate
}): { messages: UIMessage[]; enforceRequestCap: boolean; keptPreview: boolean } => {
  const mode = getChatMode(form)
  const ownModeMessages = withoutRejectedCallsOfOtherMode(messages, { mode })
  switch (mode) {
    case 'fill':
      return { messages: dropBuildPreviews(ownModeMessages), enforceRequestCap: false, keptPreview: false }
    case 'create':
      break
    default:
      return mode satisfies never
  }
  const destination = turns.current()?.destination ?? null
  if (destination === null) {
    return { messages: dropBuildPreviews(ownModeMessages), enforceRequestCap: false, keptPreview: false }
  }
  const { provider, browserDirect } = describeDestination({ destination, demoGate })
  // Build previews leave the browser only for a provider that reads images, only
  // the latest one, and on the hosted route only within its size cap.
  if (provider === null || !readsToolResultImages(provider)) {
    return {
      messages: dropBuildPreviews(ownModeMessages),
      enforceRequestCap: !browserDirect,
      keptPreview: false,
    }
  }
  // Claude signs thinking against the exact preceding messages. Replacing
  // a page preview invalidates those signatures. Leave the local trace intact.
  const history =
    provider === 'anthropic'
      ? ownModeMessages.map((message) => ({
          ...message,
          parts: message.parts.filter((part) => part.type !== 'reasoning'),
        }))
      : ownModeMessages
  const latest = keepLatestBuildPreview(history)
  return { ...latest, enforceRequestCap: !browserDirect }
}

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
      const form = turns.current()?.form ?? getForm()
      const prepared = prepareMessages({ messages, form, turns, demoGate: getDemoGate() })
      const body: ChatRequestBody = {
        messages: prepared.messages,
        language_label: getLanguageLabel(),
        form,
        trigger,
        messageId,
      }
      if (!prepared.enforceRequestCap) return { body }
      let requestBytes = jsonBytes(body)
      if (prepared.keptPreview && requestBytes > CHAT_REQUEST_MAX_BYTES) {
        monitoring.warn('chat.preview_dropped_for_cap', { request_bytes: requestBytes })
        body.messages = dropBuildPreviews(body.messages)
        requestBytes = jsonBytes(body)
      }
      if (requestBytes > CHAT_REQUEST_MAX_BYTES) {
        body.messages = dropBuildPreviews(body.messages, requestBytes - CHAT_REQUEST_MAX_BYTES)
      }
      return { body }
    },
    // The hosted route's demo entitlement is config-gated server-side (no
    // `?share=` token rides on the request).
    fetch: fetchForLiveTurn({ turns, fetchHosted }),
  })
