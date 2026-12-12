import type { BridgeError } from '@simplepdf/embed'
import type { UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import {
  keepLatestBuildPreview,
  omitOversizedPreviewImage,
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

const buildResultWithPreview = (imageBase64: string) => ({
  jobId: 'job_1',
  status: 'succeeded',
  pageCount: 1,
  warnings: [],
  preview: {
    success: true,
    data: {
      page: 1,
      imageDataUrl: `data:image/png;base64,${imageBase64}`,
      imageWidth: 860,
      imageHeight: 1216,
      badges: {},
    },
  },
})

const buildMessage = ({ id, imageBase64 }: { id: string; imageBase64: string }): UIMessage => ({
  id,
  role: 'assistant',
  parts: [
    {
      type: 'tool-buildPdf',
      toolCallId: id,
      state: 'output-available',
      input: { action: 'build', code: '= Invoice' },
      output: wrapToolData(buildResultWithPreview(imageBase64)),
    },
  ],
})

// Each request resends the whole conversation; without this a demo request outgrows
// the server's body cap after a few revisions.
describe(keepLatestBuildPreview.name, () => {
  it('keeps only the latest build preview image in the request', () => {
    const messages = [
      buildMessage({ id: 'first', imageBase64: 'FIRSTPNG' }),
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: 'Make the title blue' }] } satisfies UIMessage,
      buildMessage({ id: 'second', imageBase64: 'SECONDPNG' }),
    ]
    const sent = JSON.stringify(keepLatestBuildPreview(messages))
    expect(sent).not.toContain('FIRSTPNG')
    expect(sent).toContain('SECONDPNG')
    expect(sent.match(/"pageCount":1/g)).toHaveLength(2)
  })

  it('leaves a conversation without builds untouched', () => {
    const messages: UIMessage[] = [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Fill my form' }] },
    ]
    expect(keepLatestBuildPreview(messages)).toEqual(messages)
  })
})

describe(omitOversizedPreviewImage.name, () => {
  it('keeps a preview within the demo budget', () => {
    const job = buildResultWithPreview('A'.repeat(1000))
    expect(omitOversizedPreviewImage(job)).toBe(job)
  })

  it('drops the image of a preview above the demo budget, keeping its metadata', () => {
    const omitted = omitOversizedPreviewImage(buildResultWithPreview('A'.repeat(200 * 1024)))
    expect(JSON.stringify(omitted)).not.toContain('imageDataUrl')
    expect(omitted).toMatchObject({
      status: 'succeeded',
      preview: { success: true, data: { page: 1, imageWidth: 860 } },
    })
  })
})
