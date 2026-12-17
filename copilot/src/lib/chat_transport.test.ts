import type { UIMessage } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import type { ChatMode } from '../server/tools'
import { CHAT_REQUEST_MAX_BYTES } from './api_envelope'
import { createChatTransport } from './chat_transport'
import { createSessionChat, createTurnController } from './chat_turn'
import type { DemoModel } from './demo/demo_model'
import { type FormId, getChatMode } from './demo/forms'
import { type BuildLint, wrapToolData } from './tools/tool_output'

// A single-form fork sets TEST_FORM to its own form id; the rejected call below
// is a tool of the other mode.
const TEST_FORM: FormId = 'create'
const OTHER_MODE_TOOL = { create: 'getFields', fill: 'buildPdf' } as const satisfies Record<ChatMode, string>
const otherModeToolType: `tool-${string}` = `tool-${OTHER_MODE_TOOL[getChatMode(TEST_FORM)]}`

// What the hosted route receives, captured at the browser's fetch.
const sendHosted = async ({
  chatKey,
  model = 'anthropic_haiku_5_5',
  messages,
}: {
  chatKey: string
  model?: DemoModel
  messages: UIMessage[]
}): Promise<unknown> => {
  const turns = createTurnController()
  const bodies: string[] = []
  const transport = createChatTransport({
    turns,
    getLanguageLabel: () => 'English',
    getForm: () => TEST_FORM,
    getDemoGate: () => ({ kind: 'demo', model }),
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
  turns.start({ destination: { kind: 'hosted' }, form: TEST_FORM, chatKey })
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

  const createTest = it.runIf(getChatMode(TEST_FORM) === 'create')
  createTest('retains one current report across revisions and stale polls', async () => {
    const lint = { coverage: 'complete', findings: [] } satisfies BuildLint
    const warnings = (jobId: string) => [{ severity: 'warning', code: 'typst', message: jobId + ' warning' }]
    const call = (jobId: string, action: 'build' | 'status', status: 'running' | 'succeeded'): UIMessage => ({
      id: action + jobId,
      role: 'assistant',
      parts: [
        {
          type: 'tool-buildPdf',
          toolCallId: action + jobId,
          state: 'output-available',
          input: action === 'build' ? { action, code: jobId } : { action, jobId },
          output: wrapToolData(
            status === 'running'
              ? { jobId, status }
              : {
                  jobId,
                  status,
                  pageCount: 1,
                  lint,
                  warnings: warnings(jobId),
                  preview:
                    action === 'status'
                      ? { success: false, error: { code: 'conflict:inspection_state_changed' } }
                      : { success: true, data: { image: 'omitted' } },
                },
          ),
        },
      ],
    })
    const messages = ['A', 'B', 'C', 'D', 'E'].map((id) => call(id, 'build', 'succeeded'))
    messages.push(
      call('F', 'build', 'running'),
      call('F', 'status', 'succeeded'),
      call('A', 'status', 'succeeded'),
      call('unknown', 'status', 'succeeded'),
    )
    const original = JSON.stringify(messages)
    const sent = await sendHosted({ chatKey: TEST_FORM, messages })
    expect(JSON.stringify(sent).match(/"lint"/g)).toHaveLength(1)
    for (const id of ['F', 'A', 'unknown']) {
      expect(sent).toMatchObject({
        messages: expect.arrayContaining([
          expect.objectContaining({
            parts: [
              expect.objectContaining({
                toolCallId: 'status' + id,
                output: wrapToolData({
                  jobId: id,
                  status: 'succeeded',
                  pageCount: 1,
                  warnings: warnings(id),
                  preview: { success: false, error: { code: 'conflict:inspection_state_changed' } },
                  ...(id === 'F' ? { lint } : {}),
                }),
              }),
            ],
          }),
        ]),
      })
    }
    expect(JSON.stringify(messages)).toBe(original)
  })

  // The route sees serialized UTF-8 bytes after the SDK adds its message envelope.
  createTest.each(['deepseek_v4_flash', 'anthropic_haiku_5_5'] as const)(
    'fits whole findings into the hosted request for %s',
    async (model) => {
      const findings: Extract<BuildLint, { coverage: 'partial' }>['findings'] = Array.from(
        { length: 2400 },
        (_, i) => ({
          rule: 'field_too_small',
          page: 1 + Math.floor(i / 100),
          severity: 'warning',
          fieldBox: { x: 10, y: i % 100, width: 40, height: 8 },
          hint: 'Field is 8 pt high. Allow at least 12 pt for its font.',
        }),
      )
      const lint = {
        coverage: 'partial',
        skipped: [{ rule: 'text_overlap', reason: 'work_limit', pages: [2] }],
        findings,
        omittedFindingCount: 7,
      } satisfies BuildLint
      const messages: UIMessage[] = [
        {
          id: 'build',
          role: 'assistant',
          parts: [
            {
              type: 'tool-buildPdf',
              toolCallId: 'build',
              state: 'output-available',
              input: { action: 'build', code: '月'.repeat(5000) },
              output: wrapToolData({
                status: 'succeeded',
                lint,
                preview: { success: true, data: { imageDataUrl: 'data:image/png;base64,AAAA' } },
              }),
            },
          ],
        },
      ]
      const original = JSON.stringify(messages)
      const body = JSON.stringify(await sendHosted({ chatKey: TEST_FORM, model, messages }))
      const bytes = new TextEncoder().encode(body).byteLength
      expect(bytes).toBeLessThanOrEqual(CHAT_REQUEST_MAX_BYTES)
      expect(body).not.toContain('base64')
      const sent = JSON.parse(body).messages[0].parts[0].output.data.lint
      const n = sent.findings.length
      expect(n).toBeGreaterThan(0)
      expect(n).toBeLessThan(findings.length)
      expect(bytes + JSON.stringify(findings[n]).length + 1).toBeGreaterThan(CHAT_REQUEST_MAX_BYTES)
      expect(sent).toEqual({
        ...lint,
        findings: findings.slice(0, n),
        omittedFindingCount: lint.omittedFindingCount + findings.length - n,
      })
      // Exercise both boundary cases with the same request envelope. Account
      // for the SDK's generated message id using the measured body above.
      const empty = { ...lint, findings: [], omittedFindingCount: lint.omittedFindingCount + findings.length }
      const room = CHAT_REQUEST_MAX_BYTES - bytes + JSON.stringify(sent).length - JSON.stringify(empty).length
      const padded = (extra: number): UIMessage[] => [
        { id: 'pad', role: 'user', parts: [{ type: 'text', text: 'a'.repeat(extra) }] },
        ...messages,
      ]
      const paddingBytes = JSON.stringify(padded(0)[0]).length + 1
      const sendPadded = async (delta: number) => {
        const result = JSON.stringify(
          await sendHosted({ chatKey: TEST_FORM, model, messages: padded(room - paddingBytes + delta) }),
        )
        expect(new TextEncoder().encode(result).byteLength).toBeLessThanOrEqual(CHAT_REQUEST_MAX_BYTES)
        return JSON.parse(result).messages[1].parts[0].output.data
      }
      expect((await sendPadded(0)).lint).toEqual(empty)
      expect(await sendPadded(1)).not.toHaveProperty('lint')
      expect(JSON.stringify(messages)).toBe(original)
    },
  )

  // The rendered PDF cannot reveal whether the request replays signed
  // reasoning against a preview that is no longer in the conversation.
  createTest('omits stale Claude signatures after a preview changes', async () => {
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
