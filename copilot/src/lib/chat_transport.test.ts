import type { UIMessage } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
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
const RUNS_CREATE_CASES = { create: true, fill: false } satisfies Record<ChatMode, boolean>

// Each buildPdf result the hosted route receives, by tool call.
const SentRequest = z.object({
  messages: z.array(
    z.object({
      parts: z.array(
        z.object({
          toolCallId: z.string().optional(),
          output: z.object({ data: z.record(z.string(), z.unknown()) }).optional(),
        }),
      ),
    }),
  ),
})
const sentJobs = (body: unknown): Map<string, Record<string, unknown>> =>
  new Map(
    SentRequest.parse(body).messages.flatMap((message) =>
      message.parts.flatMap(({ toolCallId, output }): [string, Record<string, unknown>][] =>
        toolCallId === undefined || output === undefined ? [] : [[toolCallId, output.data]],
      ),
    ),
  )
const SentFindings = z.object({ findings: z.array(z.unknown()) })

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

  const createTest = it.runIf(RUNS_CREATE_CASES[getChatMode(TEST_FORM)])

  // Each job's report names its job, so a report sent on the wrong job shows.
  const jobLint = (jobId: string) =>
    ({
      coverage: 'complete',
      findings: [{ rule: 'blank_page', severity: 'warning', page: 1, hint: `${jobId}: page 1 is blank.` }],
    }) satisfies BuildLint
  const OMITTED_PREVIEW = { success: true, data: { image: 'omitted' } }
  const FAILED_PREVIEW = { success: false, error: { code: 'conflict:inspection_state_changed' } }
  const succeededJob = (jobId: string, preview: typeof OMITTED_PREVIEW | typeof FAILED_PREVIEW) => ({
    jobId,
    status: 'succeeded',
    pageCount: 1,
    warnings: [{ severity: 'warning', code: 'typst', message: `${jobId} warning` }],
    lint: jobLint(jobId),
    preview,
  })
  const withoutLint = ({ lint: _lint, ...job }: ReturnType<typeof succeededJob>) => job
  const buildPdfCall = (toolCallId: string, input: Record<string, string>, job: unknown): UIMessage => ({
    id: toolCallId,
    role: 'assistant',
    parts: [
      { type: 'tool-buildPdf', toolCallId, state: 'output-available', input, output: wrapToolData(job) },
    ],
  })
  const build = (jobId: string): UIMessage =>
    buildPdfCall(`build${jobId}`, { action: 'build', code: jobId }, succeededJob(jobId, OMITTED_PREVIEW))
  const status = (jobId: string): UIMessage =>
    buildPdfCall(`status${jobId}`, { action: 'status', jobId }, succeededJob(jobId, FAILED_PREVIEW))

  createTest("keeps the newer build's report when an older job's status arrives later", async () => {
    const messages = [build('A'), build('B'), status('A')]
    const original = JSON.stringify(messages)
    const sent = sentJobs(await sendHosted({ chatKey: TEST_FORM, messages }))
    expect(sent.get('buildA')).toEqual(withoutLint(succeededJob('A', OMITTED_PREVIEW)))
    expect(sent.get('buildB')).toEqual(succeededJob('B', OMITTED_PREVIEW))
    expect(sent.get('statusA')).toEqual(withoutLint(succeededJob('A', FAILED_PREVIEW)))
    expect(JSON.stringify(messages)).toBe(original)
  })

  createTest('sends one report across six revisions, stale polls and an unknown job', async () => {
    const messages = [
      ...['A', 'B', 'C', 'D', 'E'].map(build),
      buildPdfCall('buildF', { action: 'build', code: 'F' }, { jobId: 'F', status: 'running' }),
      status('F'),
      status('A'),
      status('unknown'),
    ]
    const original = JSON.stringify(messages)
    const body = await sendHosted({ chatKey: TEST_FORM, messages })
    expect(JSON.stringify(body).match(/"lint"/g)).toHaveLength(1)
    const sent = sentJobs(body)
    for (const jobId of ['A', 'B', 'C', 'D', 'E']) {
      expect(sent.get(`build${jobId}`)).toEqual(withoutLint(succeededJob(jobId, OMITTED_PREVIEW)))
    }
    expect(sent.get('buildF')).toEqual({ jobId: 'F', status: 'running' })
    expect(sent.get('statusF')).toEqual(succeededJob('F', FAILED_PREVIEW))
    for (const jobId of ['A', 'unknown']) {
      expect(sent.get(`status${jobId}`)).toEqual(withoutLint(succeededJob(jobId, FAILED_PREVIEW)))
    }
    expect(JSON.stringify(messages)).toBe(original)
  })

  // The route sees serialized UTF-8 bytes after the SDK adds its message envelope.
  createTest.each(['deepseek_v4_flash', 'anthropic_haiku_5_5'] satisfies DemoModel[])(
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
      const sentBody = await sendHosted({ chatKey: TEST_FORM, model, messages })
      const body = JSON.stringify(sentBody)
      const bytes = new TextEncoder().encode(body).byteLength
      expect(bytes).toBeLessThanOrEqual(CHAT_REQUEST_MAX_BYTES)
      expect(body).not.toContain('base64')
      const sent = sentJobs(sentBody).get('build')?.lint
      const n = SentFindings.parse(sent).findings.length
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
        const paddedBody = await sendHosted({
          chatKey: TEST_FORM,
          model,
          messages: padded(room - paddingBytes + delta),
        })
        expect(new TextEncoder().encode(JSON.stringify(paddedBody)).byteLength).toBeLessThanOrEqual(
          CHAT_REQUEST_MAX_BYTES,
        )
        return sentJobs(paddedBody).get('build')
      }
      expect((await sendPadded(0))?.lint).toEqual(empty)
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
