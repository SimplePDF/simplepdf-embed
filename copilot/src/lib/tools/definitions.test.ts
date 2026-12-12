import { convertToModelMessages, type UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import { buildCopilotToolDefinitions, isCopilotToolName, pinCopilotFlags } from './definitions'
import { wrapToolData } from './tool_output'

describe('copilot tool catalogue', () => {
  const names = Object.keys(buildCopilotToolDefinitions({ provider: 'anthropic' }))

  it('never exposes createField, getAnnotatedPage or loadDocument', () => {
    expect(names).not.toContain('createField')
    expect(names).not.toContain('getAnnotatedPage')
    expect(names).not.toContain('loadDocument')
  })

  it('exposes exactly one finalisation tool (submit XOR download)', () => {
    const finalisation = names.filter((name) => name === 'submit' || name === 'download')
    expect(finalisation).toHaveLength(1)
  })

  it('exposes the core read/write tools the prompt drives', () => {
    expect(names).toEqual(
      expect.arrayContaining([
        'getFields',
        'getDocumentContent',
        'detectFields',
        'selectTool',
        'setFieldValue',
        'batchSetFieldValues',
        'focusField',
        'goTo',
        'buildPdf',
        'getDocumentation',
      ]),
    )
  })

  it('every definition carries a description + input schema', () => {
    for (const definition of Object.values(buildCopilotToolDefinitions({ provider: 'anthropic' }))) {
      expect(typeof definition.description).toBe('string')
      expect(definition.inputSchema).toBeDefined()
    }
  })

  it('isCopilotToolName allows the catalogue and rejects everything else', () => {
    for (const name of names) {
      expect(isCopilotToolName(name)).toBe(true)
    }
    expect(isCopilotToolName('createField')).toBe(false)
    expect(isCopilotToolName('getAnnotatedPage')).toBe(false)
    expect(isCopilotToolName('loadDocument')).toBe(false)
    expect(isCopilotToolName('not_a_tool')).toBe(false)
    expect(isCopilotToolName(42)).toBe(false)
  })
})

describe(pinCopilotFlags.name, () => {
  it('types text out and never downloads a copy on submit, whatever the model sends', () => {
    expect(pinCopilotFlags('setFieldValue', { fieldId: 'f_1', value: 'Jane', animate: false })).toEqual({
      fieldId: 'f_1',
      value: 'Jane',
      animate: true,
    })
    expect(pinCopilotFlags('submit', { downloadCopy: true })).toEqual({ downloadCopy: false })
  })

  it('passes every other tool input through unchanged', () => {
    const input = { updates: [{ fieldId: 'f_1', value: 'Jane' }] }
    expect(pinCopilotFlags('batchSetFieldValues', input)).toBe(input)
  })
})

// A successful build through the real AI SDK message conversion: no model call
// reveals what the provider receives, so the converted tool result is the observable.
describe('build preview in the model view', () => {
  const imageBase64 = 'iVBORw0KGgo'
  const buildResult = {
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
  }
  const messages: UIMessage[] = [
    { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Create an invoice' }] },
    {
      id: 'a1',
      role: 'assistant',
      parts: [
        {
          type: 'tool-buildPdf',
          toolCallId: 'call_1',
          state: 'output-available',
          input: { action: 'build', code: '= Invoice' },
          output: wrapToolData(buildResult),
        },
      ],
    },
  ]
  const toolResultOutput = async (provider: 'anthropic' | 'deepseek'): Promise<unknown> => {
    const modelMessages = await convertToModelMessages(messages, {
      tools: buildCopilotToolDefinitions({ provider }),
    })
    const toolMessage = modelMessages.find((message) => message.role === 'tool')
    if (toolMessage === undefined || typeof toolMessage.content === 'string') {
      return null
    }
    const [part] = toolMessage.content
    return part?.type === 'tool-result' ? part.output : null
  }

  it('hands a vision provider the preview as an image, the rest as the enveloped result', async () => {
    const output = await toolResultOutput('anthropic')
    expect(output).toMatchObject({
      type: 'content',
      value: [{ type: 'text' }, { type: 'image-data', data: imageBase64, mediaType: 'image/png' }],
    })
    expect(JSON.stringify(output)).not.toContain('data:image/png')
    expect(JSON.stringify(output)).toContain('__untrusted_data')
  })

  // These adapters would put the base64 PNG into the prompt as text.
  it('leaves the image out for a provider that cannot read tool-result images', async () => {
    const output = await toolResultOutput('deepseek')
    expect(output).toMatchObject({ type: 'text', value: expect.stringContaining('"pageCount":1') })
    expect(JSON.stringify(output)).not.toContain(imageBase64)
  })
})
