import type { BridgeError } from '@simplepdf/embed'
import type { UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import type { ToolResultCapabilities } from './definitions'
import {
  BUILD_BUDGET_SPENT,
  prepareBuildHistory,
  toBuildPdfModelOutput,
  toToolErrorText,
  wrapToolData,
} from './tool_output'

describe(toToolErrorText.name, () => {
  it('reads as code and message when the error carries no details', () => {
    const error: BridgeError = { code: 'bad_request:field_not_found', message: 'Field f_9 not found' }
    expect(toToolErrorText(error)).toBe('bad_request:field_not_found: Field f_9 not found')
  })

  // Without the failures the model only learns "1 of 2 updates were rejected" and cannot
  // correct the batch, so nothing the user gave lands.
  it("hands the model a rejected batch's failures, inside the untrusted envelope", () => {
    const error: BridgeError = {
      code: 'bad_request:batch_validation_failed',
      message: '1 of 2 updates were rejected, so no field changed',
      details: {
        failures: [
          { fieldId: 'country', code: 'bad_request:invalid_value', message: 'Invalid dropdown option: "FR"' },
        ],
      },
    }
    const [summary, envelope] = toToolErrorText(error).split('\n')
    expect(summary).toBe(
      'bad_request:batch_validation_failed: 1 of 2 updates were rejected, so no field changed',
    )
    expect(JSON.parse(envelope ?? '')).toMatchObject({ __untrusted_data: true, data: error.details })
  })
})

describe(wrapToolData.name, () => {
  it('wraps iframe data in the untrusted envelope', () => {
    expect(wrapToolData({ fields: [] })).toMatchObject({ __untrusted_data: true, data: { fields: [] } })
  })
})

// The model-facing conversion is the only place to verify what survives without image support.
it.each([
  { diagnostics: [] },
  {
    diagnostics: [
      {
        severity: 'error',
        code: 'typst',
        file: '/main.typ',
        line: 3,
        column: 12,
        message: 'Unknown variable',
      },
    ],
  },
])('preserves build failures and available source locations for text-only agents %j', ({ diagnostics }) => {
  const output = wrapToolData({
    jobId: 'job_1',
    status: 'failed',
    error: { code: 'compile_error', message: 'Check the field definition.', retryable: false, diagnostics },
  })
  expect(toBuildPdfModelOutput({ output, withPreviewImage: false })).toEqual({
    type: 'text',
    value: JSON.stringify(output),
  })
})

const buildResultWithPreview = (imageDataUrl: string) => ({
  jobId: 'job_1',
  status: 'succeeded',
  pageCount: 1,
  warnings: [],
  preview: {
    success: true,
    data: { page: 1, imageDataUrl, imageWidth: 860, imageHeight: 1216, badges: {} },
  },
})

const buildMessage = ({
  toolCallId,
  imageDataUrl,
}: {
  toolCallId: string
  imageDataUrl: string
}): UIMessage => ({
  id: `m_${toolCallId}_${imageDataUrl.length}`,
  role: 'assistant',
  parts: [
    {
      type: 'tool-buildPdf',
      toolCallId,
      state: 'output-available',
      input: { action: 'build', code: '= Invoice' },
      output: wrapToolData(buildResultWithPreview(imageDataUrl)),
    },
  ],
})

// Each request resends the whole conversation; without this a demo request outgrows
// the server's body cap after a few revisions.
describe(prepareBuildHistory.name, () => {
  it('keeps only the latest build preview image in the request, by position', () => {
    const messages = [
      buildMessage({ toolCallId: 'reused', imageDataUrl: 'data:image/png;base64,FIRSTPNG' }),
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Make the title blue' }] } satisfies UIMessage,
      buildMessage({ toolCallId: 'reused', imageDataUrl: 'data:image/png;base64,SECONDPNG' }),
    ]
    const sent = JSON.stringify(
      prepareBuildHistory(messages, { withPreviewImage: true, replayReasoning: 'all', replaySources: 'all' }),
    )
    expect(sent).not.toContain('FIRSTPNG')
    expect(sent).toContain('SECONDPNG')
    expect(sent.match(/"image":"omitted"/g)).toHaveLength(1)
  })

  it('sends only the latest build source and reasoning when the model allows each', () => {
    const step = (n: number): UIMessage['parts'] => [
      { type: 'step-start' },
      { type: 'reasoning', text: `THOUGHT${n}`, state: 'done' },
      {
        type: 'tool-buildPdf',
        toolCallId: `build_${n}`,
        state: 'output-available',
        input: {
          action: 'build',
          code: `= DRAFT${n}`,
          assets: [{ path: 'art.png', dataUrl: `data:image/png;base64,ASSET${n}` }],
        },
        output: wrapToolData(buildResultWithPreview('data:image/png;base64,PREVIEW')),
      },
    ]
    const messages: UIMessage[] = [
      { id: 'a1', role: 'assistant', parts: [...step(1), ...step(2), ...step(3)] },
    ]
    const sent = (
      replayReasoning: ToolResultCapabilities['replayReasoning'],
      replaySources: ToolResultCapabilities['replaySources'],
    ): string =>
      JSON.stringify(
        prepareBuildHistory(messages, { withPreviewImage: false, replayReasoning, replaySources }),
      )

    const latest = sent('latest', 'fromVisiblePdf')
    expect(latest).toContain('DRAFT3')
    expect(latest).toContain('ASSET3')
    expect(latest).not.toMatch(/DRAFT[12]|ASSET[12]/)
    expect(latest.match(/replaced by a later build/g)).toHaveLength(2)
    expect(latest).toContain('THOUGHT3')
    expect(latest).not.toMatch(/THOUGHT[12]/)
    expect(sent('all', 'fromVisiblePdf')).toMatch(/THOUGHT1[\s\S]*THOUGHT2[\s\S]*THOUGHT3/)
    expect(sent('none', 'fromVisiblePdf')).not.toContain('THOUGHT')
    expect(sent('latest', 'all')).toMatch(/DRAFT1[\s\S]*ASSET1[\s\S]*DRAFT2[\s\S]*DRAFT3/)
    expect(JSON.stringify(messages)).toMatch(/DRAFT1[\s\S]*THOUGHT2/)
  })

  it('drops the copy of an older source that OpenAI keeps beside parallel calls', () => {
    const build = (n: number): UIMessage['parts'][number] => ({
      type: 'tool-buildPdf',
      toolCallId: `build_${n}`,
      state: 'output-available',
      input: { action: 'build', code: `= DRAFT${n}` },
      callProviderMetadata: { openai: { parallelToolCall: { input: `= DRAFT${n}` } } },
      output: wrapToolData({ status: 'succeeded' }),
    })
    const rejected: UIMessage['parts'][number] = {
      type: 'tool-buildPdf',
      toolCallId: 'rejected',
      state: 'output-error',
      input: { code: '= DRAFT1' },
      errorText: 'Invalid input',
      resultProviderMetadata: { openai: { parallelToolCall: { input: '= DRAFT1' } } },
    }
    const messages: UIMessage[] = [{ id: 'a1', role: 'assistant', parts: [build(1), rejected, build(2)] }]
    const sent = (replaySources: ToolResultCapabilities['replaySources']): string =>
      JSON.stringify(
        prepareBuildHistory(messages, { withPreviewImage: true, replayReasoning: 'all', replaySources }),
      )
    expect(sent('fromVisiblePdf')).not.toContain('DRAFT1')
    expect(sent('fromVisiblePdf')).toContain('DRAFT2')
    expect(sent('all')).toContain('parallelToolCall')
  })

  it('replays every reasoning part of the latest step only, and none when that step has none', () => {
    const reasoning = (text: string): UIMessage['parts'][number] => ({
      type: 'reasoning',
      text,
      state: 'done',
    })
    const sent = (parts: UIMessage['parts']): string =>
      JSON.stringify(
        prepareBuildHistory([{ id: 'a1', role: 'assistant', parts }], {
          withPreviewImage: false,
          replayReasoning: 'latest',
          replaySources: 'fromVisiblePdf',
        }),
      )
    const twoThoughts = sent([
      { type: 'step-start' },
      reasoning('EARLIER'),
      { type: 'step-start' },
      reasoning('FIRST'),
      { type: 'text', text: 'Checking', state: 'done' },
      reasoning('SECOND'),
    ])
    expect(twoThoughts).toMatch(/FIRST[\s\S]*SECOND/)
    expect(twoThoughts).not.toContain('EARLIER')
    expect(sent([{ type: 'step-start' }, reasoning('EARLIER'), { type: 'step-start' }])).not.toContain(
      'EARLIER',
    )
  })

  it('keeps the visible PDF source when the builds after it failed or were refused', () => {
    const attempt = (n: number, errorText: string): UIMessage['parts'][number] => ({
      type: 'tool-buildPdf',
      toolCallId: `build_${n}`,
      state: 'output-error',
      input: { action: 'build', code: `= DRAFT${n}` },
      errorText,
    })
    const messages: UIMessage[] = [
      {
        id: 'a1',
        role: 'assistant',
        parts: [
          attempt(1, `Invalid input: ${'x'.repeat(1000)}TAIL1`),
          {
            type: 'tool-buildPdf',
            toolCallId: 'build_no_action',
            state: 'output-error',
            input: {
              code: '= NOACTION',
              assets: [{ path: 'art.png', dataUrl: 'data:image/png;base64,NOACTIONART' }],
            },
            errorText: 'Invalid input: missing action NOACTION',
          },
          {
            type: 'tool-buildPdf',
            toolCallId: 'build_2',
            state: 'output-available',
            input: { action: 'build', code: '= DRAFT2' },
            output: wrapToolData(buildResultWithPreview('data:image/png;base64,PREVIEW')),
          },
          attempt(3, BUILD_BUDGET_SPENT),
        ],
      },
    ]
    const sent = JSON.stringify(
      prepareBuildHistory(messages, {
        withPreviewImage: false,
        replayReasoning: 'all',
        replaySources: 'fromVisiblePdf',
      }),
    )
    expect(sent).toContain('DRAFT2')
    expect(sent).toContain('DRAFT3')
    expect(sent).not.toContain('DRAFT1')
    expect(sent).not.toContain('TAIL1')
    expect(sent).not.toContain('= NOACTION')
    expect(sent).not.toContain('NOACTIONART')
  })

  it('drops the source of an earlier rejected build whose arguments are not an object, once a PDF is visible', () => {
    const rejected = (toolCallId: string, input: unknown): UIMessage['parts'][number] => ({
      type: 'tool-buildPdf',
      toolCallId,
      state: 'output-error',
      input,
      errorText: 'Invalid input',
    })
    const rejectedParts = [rejected('text', '{"code":"= CUTTEXT'), rejected('list', [{ code: '= INLIST' }])]
    const visible: UIMessage['parts'][number] = {
      type: 'tool-buildPdf',
      toolCallId: 'build',
      state: 'output-available',
      input: { action: 'build', code: '= VISIBLE' },
      output: wrapToolData({ status: 'succeeded' }),
    }
    const send = (parts: UIMessage['parts']): string =>
      JSON.stringify(
        prepareBuildHistory([{ id: 'a1', role: 'assistant', parts }], {
          withPreviewImage: false,
          replayReasoning: 'latest',
          replaySources: 'fromVisiblePdf',
        }),
      )
    const afterSuccess = send([...rejectedParts, visible])
    expect(afterSuccess).toContain('VISIBLE')
    expect(afterSuccess).not.toMatch(/CUTTEXT|INLIST/)
    expect(send(rejectedParts)).toMatch(/CUTTEXT[\s\S]*INLIST/)
  })

  it('reports no preview for a conversation without builds', () => {
    const messages: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Fill my form' }] },
    ]
    expect(
      prepareBuildHistory(messages, { withPreviewImage: true, replayReasoning: 'all', replaySources: 'all' }),
    ).toEqual(messages)
  })

  it('removes every build preview image whatever its format, keeping the rest of each result', () => {
    const sent = JSON.stringify(
      prepareBuildHistory(
        [
          buildMessage({ toolCallId: 'png', imageDataUrl: 'data:image/png;base64,ONLYPNG' }),
          buildMessage({ toolCallId: 'gif', imageDataUrl: 'data:image/gif;base64,R0lGODlh' }),
        ],
        { withPreviewImage: false, replayReasoning: 'all', replaySources: 'fromVisiblePdf' },
      ),
    )
    expect(sent).not.toContain('ONLYPNG')
    expect(sent).not.toContain('R0lGODlh')
    expect(sent).not.toContain('imageDataUrl')
    expect(sent.match(/"image":"omitted"/g)).toHaveLength(2)
    expect(sent).toContain('"pageCount":1')
  })
})
