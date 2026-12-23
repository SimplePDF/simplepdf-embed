import type {
  LanguageModelV4FinishReason,
  LanguageModelV4StreamPart,
  LanguageModelV4ToolCall,
} from '@ai-sdk/provider'
import type { SimplePDFToolName } from '@simplepdf/embed/ai-sdk'
import type { LanguageModelMiddleware } from 'ai'
import { z } from 'zod'
import type { ByokProviderId } from '../byok/providers'

// How each AI SDK 7 adapter reports a call, where that differs from what a chat needs.
type CallReporting = {
  // The adapter holds every call until the stream ends: a dropped connection loses a complete one.
  heldUntilEnd: boolean
  // Local servers cut a call without saying so: arguments that are not JSON mean a cut call.
  cutWithoutNotice: boolean
  // The adapter reports an unfinished call like a finished one: only the raw event has its status.
  hidesUnfinishedCalls: boolean
  // What a call whose arguments never arrived looks like.
  missingArguments: 'blank' | 'replaced_by_empty_object' | 'means_no_arguments'
}

const CALL_REPORTING: Record<ByokProviderId, CallReporting> = {
  anthropic: {
    heldUntilEnd: false,
    cutWithoutNotice: false,
    hidesUnfinishedCalls: false,
    missingArguments: 'means_no_arguments',
  },
  custom: {
    heldUntilEnd: true,
    cutWithoutNotice: true,
    hidesUnfinishedCalls: false,
    missingArguments: 'blank',
  },
  deepseek: {
    heldUntilEnd: true,
    cutWithoutNotice: false,
    hidesUnfinishedCalls: false,
    missingArguments: 'blank',
  },
  google: {
    heldUntilEnd: false,
    cutWithoutNotice: false,
    hidesUnfinishedCalls: false,
    missingArguments: 'replaced_by_empty_object',
  },
  mistral: {
    heldUntilEnd: true,
    cutWithoutNotice: false,
    hidesUnfinishedCalls: false,
    missingArguments: 'blank',
  },
  openai: {
    heldUntilEnd: false,
    cutWithoutNotice: false,
    hidesUnfinishedCalls: true,
    missingArguments: 'blank',
  },
}

// Without arguments, this tool deletes every field of the document.
const DELETES_EVERYTHING_WITHOUT_ARGUMENTS = 'deleteFields' satisfies SimplePDFToolName

const UnfinishedOpenAiCall = z.object({
  type: z.literal('response.output_item.done'),
  item: z.object({
    type: z.literal('function_call'),
    call_id: z.string(),
    status: z.enum(['in_progress', 'incomplete']),
  }),
})

const parseArguments = (text: string): { value: unknown } | null => {
  try {
    return { value: JSON.parse(text) }
  } catch {
    return null
  }
}

// `{}` is left to the end of the stream: some servers send it before the real arguments.
const isCompleteWithArguments = (text: string): boolean => {
  if (!text.trimEnd().endsWith('}')) return false
  const parsed = parseArguments(text)
  return typeof parsed?.value === 'object' && parsed.value !== null && Object.keys(parsed.value).length > 0
}

const areArgumentsMissing = ({
  input,
  streamed,
  missingArguments,
}: {
  input: string
  streamed: string
  missingArguments: CallReporting['missingArguments']
}): boolean => {
  switch (missingArguments) {
    case 'blank':
      return input.trim() === ''
    case 'replaced_by_empty_object':
      return streamed.trim() === ''
    case 'means_no_arguments':
      return false
    default:
      missingArguments satisfies never
      return true
  }
}

// The SDK reads blank arguments as `{}`.
const hasNoArguments = (text: string): boolean => {
  if (text.trim() === '') return true
  const parsed = parseArguments(text)
  return typeof parsed?.value === 'object' && parsed.value !== null && Object.keys(parsed.value).length === 0
}

const finishedNormally = (finishReason: LanguageModelV4FinishReason['unified']): boolean => {
  switch (finishReason) {
    case 'stop':
    case 'tool-calls':
      return true
    case 'content-filter':
    case 'error':
    case 'interrupted':
    case 'length':
    case 'other':
      return false
    default:
      finishReason satisfies never
      return false
  }
}

// Decides which calls of a reply reach the SDK, in the order the model made them. A
// dropped call stays streaming, and settleUnrunnableToolCalls ends it as cut off. Any
// other malformed call goes through: the SDK rejects it and the model corrects it.
export const guardToolCalls = (provider: ByokProviderId): LanguageModelMiddleware => {
  const { heldUntilEnd, cutWithoutNotice, hidesUnfinishedCalls, missingArguments } = CALL_REPORTING[provider]
  return {
    transformParams: async ({ params }) =>
      hidesUnfinishedCalls ? { ...params, includeRawChunks: true } : params,
    wrapStream: async ({ doStream }) => {
      const { stream, ...rest } = await doStream()
      const streamedCalls = new Map<string, { toolName: string; streamed: string }>()
      const releasedIds = new Set<string>()
      const unfinishedIds: string[] = []
      const heldCalls: Array<{ call: LanguageModelV4ToolCall; needsNormalFinish: boolean }> = []
      const deletionInputs: string[] = []

      const isDropped = ({
        id,
        toolName,
        input,
      }: {
        id: string
        toolName: string
        input: string
      }): boolean => {
        // A `parallel` call is split into calls named <id>_0, <id>_1...
        const isUnfinished = unfinishedIds.some((callId) => id === callId || id.startsWith(`${callId}_`))
        const isCut = cutWithoutNotice && parseArguments(input) === null
        const deletesEverythingByAccident =
          toolName === DELETES_EVERYTHING_WITHOUT_ARGUMENTS &&
          areArgumentsMissing({ input, streamed: streamedCalls.get(id)?.streamed ?? '', missingArguments })
        return isUnfinished || isCut || deletesEverythingByAccident
      }

      const deletesEverything = ({ toolName, input }: { toolName: string; input: string }): boolean =>
        toolName === DELETES_EVERYTHING_WITHOUT_ARGUMENTS && hasNoArguments(input)

      // Runs the calls an adapter holds as soon as they are complete, up to the first that is
      // not. `{}` is complete only once the model has moved on from the call.
      const releaseCompleteCalls = ({
        streamingId,
        controller,
      }: {
        streamingId: string | null
        controller: TransformStreamDefaultController<LanguageModelV4StreamPart>
      }): void => {
        if (!heldUntilEnd) return
        for (const [id, { toolName, streamed }] of streamedCalls) {
          if (releasedIds.has(id)) continue
          const isComplete =
            isCompleteWithArguments(streamed) ||
            (id !== streamingId &&
              streamed.trim() === '{}' &&
              !deletesEverything({ toolName, input: streamed }))
          if (!isComplete) return
          releasedIds.add(id)
          controller.enqueue({ type: 'tool-input-end', id })
          controller.enqueue({ type: 'tool-call', toolCallId: id, toolName, input: streamed })
        }
      }

      return {
        ...rest,
        stream: stream.pipeThrough(
          new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
            transform: (part, controller) => {
              switch (part.type) {
                case 'raw': {
                  const unfinished = UnfinishedOpenAiCall.safeParse(part.rawValue)
                  if (unfinished.success) unfinishedIds.push(unfinished.data.item.call_id)
                  return
                }
                case 'text-delta':
                  releaseCompleteCalls({ streamingId: null, controller })
                  controller.enqueue(part)
                  return
                case 'tool-input-start':
                  releaseCompleteCalls({ streamingId: null, controller })
                  streamedCalls.set(part.id, { toolName: part.toolName, streamed: '' })
                  controller.enqueue(part)
                  return
                case 'tool-input-delta': {
                  if (releasedIds.has(part.id)) return
                  controller.enqueue(part)
                  const call = streamedCalls.get(part.id)
                  if (call === undefined) return
                  streamedCalls.set(part.id, { ...call, streamed: call.streamed + part.delta })
                  releaseCompleteCalls({ streamingId: part.id, controller })
                  return
                }
                case 'tool-input-end':
                  if (!releasedIds.has(part.id)) controller.enqueue(part)
                  return
                case 'tool-call': {
                  const { toolCallId: id, toolName, input } = part
                  if (toolName === DELETES_EVERYTHING_WITHOUT_ARGUMENTS) deletionInputs.push(input)
                  if (releasedIds.has(id) || isDropped({ id, toolName, input })) return
                  // A cut can leave either one looking like a call that needs no arguments.
                  const needsNormalFinish =
                    deletesEverything(part) ||
                    areArgumentsMissing({
                      input,
                      streamed: streamedCalls.get(id)?.streamed ?? '',
                      missingArguments,
                    })
                  if (needsNormalFinish || heldCalls.length > 0) {
                    heldCalls.push({ call: part, needsNormalFinish })
                    return
                  }
                  controller.enqueue(part)
                  return
                }
                case 'finish': {
                  const isComplete = finishedNormally(part.finishReason.unified)
                  // An empty deletion beside one that names fields is a slip, or a server repeating the call.
                  const namesFieldsToDelete = deletionInputs.some((input) => !hasNoArguments(input))
                  for (const { call, needsNormalFinish } of heldCalls) {
                    if (needsNormalFinish && !isComplete) continue
                    if (deletesEverything(call) && namesFieldsToDelete) continue
                    controller.enqueue(call)
                  }
                  controller.enqueue(part)
                  return
                }
                default:
                  controller.enqueue(part)
              }
            },
          }),
        ),
      }
    },
  }
}
