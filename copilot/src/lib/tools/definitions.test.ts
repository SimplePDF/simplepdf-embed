import { convertToModelMessages, type UIMessage } from 'ai'
import { describe, expect, it } from 'vitest'
import { CHAT_MODES, type ChatMode, ChatRequestSchema } from '../../server/tools'
import { CLAUDE_HAIKU_5_5, type ModelTarget, PROVIDER_ENTRIES } from '../byok/providers'
import { bindImages } from './build_images'
import {
  buildCopilotToolDefinitions,
  FINALISATION_ACTION,
  isCopilotToolName,
  pinCopilotFlags,
  withoutRejectedCallsOfOtherMode,
} from './definitions'
import { type BuildLint, wrapToolData } from './tool_output'

const CLAUDE: ModelTarget = { provider: 'anthropic', model: CLAUDE_HAIKU_5_5.id }
const [MISTRAL_MODEL_ID] = PROVIDER_ENTRIES.flatMap((entry) =>
  entry.id === 'mistral' && 'models' in entry ? entry.models.map((model) => model.id) : [],
)

describe('copilot tool catalogue', () => {
  const toolNames = (mode: ChatMode): string[] =>
    Object.keys(buildCopilotToolDefinitions({ target: CLAUDE, mode }))

  it('gives a fill entry exactly its form tools and the finalisation tool, never the builder', () => {
    expect(toolNames('fill')).toEqual([
      'batchSetFieldValues',
      'deleteFields',
      'deletePages',
      'detectFields',
      'focusField',
      'getDocumentContent',
      'getFields',
      'goTo',
      'movePage',
      'rotatePage',
      'selectTool',
      'setFieldValue',
      FINALISATION_ACTION.toolName,
    ])
  })

  it('gives the Create entry only the builder, its guide, page navigation and the finalisation tool', () => {
    expect(toolNames('create')).toEqual([
      'buildPdf',
      'getDocumentation',
      'goTo',
      FINALISATION_ACTION.toolName,
    ])
  })

  it('every definition carries a description + input schema', () => {
    for (const mode of CHAT_MODES) {
      for (const definition of Object.values(buildCopilotToolDefinitions({ target: CLAUDE, mode }))) {
        expect(typeof definition.description).toBe('string')
        expect(definition.inputSchema).toBeDefined()
      }
    }
  })

  it('isCopilotToolName allows only the current mode catalogue', () => {
    for (const mode of CHAT_MODES) {
      for (const name of toolNames(mode)) {
        expect(isCopilotToolName(name, { mode })).toBe(true)
      }
    }
    expect(isCopilotToolName('buildPdf', { mode: 'fill' })).toBe(false)
    expect(isCopilotToolName('setFieldValue', { mode: 'create' })).toBe(false)
    expect(isCopilotToolName('createField', { mode: 'fill' })).toBe(false)
    expect(isCopilotToolName('getAnnotatedPage', { mode: 'create' })).toBe(false)
    expect(isCopilotToolName('loadDocument', { mode: 'fill' })).toBe(false)
    expect(isCopilotToolName(42, { mode: 'fill' })).toBe(false)
  })
})

// A rendered PDF cannot tell us whether local bytes also leaked into the
// model's retained tool call, or whether an unreferenced asset was bound.
it('binds local images and shader textures only in the editor request', () => {
  const logo = { path: 'image-1.png', dataUrl: 'data:image/png;base64,AAAA' }
  const texture = { path: 'image-2.jpg', dataUrl: 'data:image/jpeg;base64,BBBB' }
  const art = {
    path: 'art.png',
    shader: { textures: [texture.path], width: 1, height: 1, code: 'paint(() => 0)' },
  }
  const input = { action: 'build', code: '#image("image-1.png") #image("art.png")', assets: [art] }
  const images = [logo, texture, { ...logo, path: 'unused.png' }].map((asset) => ({
    ...asset,
    width: 1,
    height: 1,
    bytes: 3,
  }))
  expect(bindImages(input, images).assets).toEqual([art, logo, texture])
  expect(input.assets).toEqual([art])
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
  const lint = {
    coverage: 'partial',
    skipped: [
      {
        rule: 'low_contrast',
        reason: 'unknown_color',
        pages: [1],
        example: { x: 48, y: 100, width: 50, height: 12 },
      },
    ],
    findings: [
      {
        rule: 'widget_overlap',
        severity: 'error',
        page: 1,
        fieldBox: {
          x: 48,
          y: 212,
          width: 220,
          height: 28,
          regionMarker: { line: 19, column: 81, instance: 1 },
        },
        otherFieldBox: { x: 48, y: 237, width: 220, height: 28 },
        hint: 'Overlapping fields. Increase vertical separation by at least 3 pt.',
      },
      {
        rule: 'low_contrast',
        severity: 'warning',
        page: 1,
        textBox: { x: 25.138, y: 20.066, width: 32.582, height: 7.315 },
        foreground: '#FFFFFF',
        background: '#0099FF',
        ratio: 2.9998,
        minimum: 4.5,
        suggestion: { background: '#007ACC', ratio: 4.5106 },
        hint: 'Use the suggested background for at least 4.5:1 contrast. Check other uses before changing a shared color.',
      },
    ],
  } satisfies BuildLint
  const buildMessages = (imageDataUrl: string): UIMessage[] => [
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
          output: wrapToolData({
            jobId: 'job_1',
            lint,
            status: 'succeeded',
            pageCount: 1,
            warnings: [],
            preview: {
              success: true,
              data: { page: 1, imageDataUrl, imageWidth: 860, imageHeight: 1216, badges: {} },
            },
          }),
        },
      ],
    },
  ]
  const toolResultOutput = async ({
    target,
    imageDataUrl,
  }: {
    target: ModelTarget
    imageDataUrl: string
  }): Promise<unknown> => {
    const modelMessages = await convertToModelMessages(buildMessages(imageDataUrl), {
      tools: buildCopilotToolDefinitions({ target, mode: 'create' }),
    })
    const toolMessage = modelMessages.find((message) => message.role === 'tool')
    if (toolMessage === undefined || typeof toolMessage.content === 'string') {
      return null
    }
    const [part] = toolMessage.content
    return part?.type === 'tool-result' ? part.output : null
  }

  it('hands a vision provider the preview as an image with its media type, the rest as the enveloped result', async () => {
    for (const [imageDataUrl, mediaType, data] of [
      ['data:image/png;base64,iVBORw0KGgo', 'image/png', 'iVBORw0KGgo'],
      ['data:image/webp;base64,UklGRg', 'image/webp', 'UklGRg'],
    ] as const) {
      const output = await toolResultOutput({ target: CLAUDE, imageDataUrl })
      expect(output).toMatchObject({
        type: 'content',
        value: [
          { type: 'text', text: expect.stringContaining('"image":"attached"') },
          { type: 'file', mediaType, data: { type: 'data', data } },
        ],
      })
      expect(JSON.stringify(output)).not.toContain('data:image/')
      expect(output).toMatchObject({
        value: [{ type: 'text', text: expect.stringContaining(JSON.stringify(lint)) }, { type: 'file' }],
      })
      expect(JSON.stringify(output)).toContain('__untrusted_data')
    }
  })

  // The hosted route test covers the current Flash and Pro ids on the wire.
  it('hands DeepSeek Flash the preview as an image under its retired ids', async () => {
    for (const model of ['deepseek-chat', 'deepseek-reasoner']) {
      const output = await toolResultOutput({
        target: { provider: 'deepseek', model },
        imageDataUrl: 'data:image/png;base64,iVBORw0KGgo',
      })
      expect(output).toMatchObject({
        type: 'content',
        value: [
          { type: 'text' },
          { type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'iVBORw0KGgo' } },
        ],
      })
    }
  })

  it('leaves the image out for Mistral, whose tool-result vision is unverified', async () => {
    const output = await toolResultOutput({
      target: { provider: 'mistral', model: MISTRAL_MODEL_ID },
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgo',
    })
    expect(output).toMatchObject({ type: 'text', value: expect.stringContaining('"image":"omitted"') })
    expect(output).toMatchObject({ value: expect.stringContaining(JSON.stringify(lint)) })
    expect(JSON.stringify(output)).not.toContain('iVBORw0KGgo')
  })

  it('never passes an image in a format providers do not take, not even as text', async () => {
    const output = await toolResultOutput({
      target: CLAUDE,
      imageDataUrl: 'data:image/gif;base64,R0lGODlh',
    })
    expect(output).toMatchObject({ type: 'text', value: expect.stringContaining('"image":"omitted"') })
    expect(JSON.stringify(output)).not.toContain('R0lGODlh')
    expect(JSON.stringify(output)).not.toContain('imageDataUrl')
  })
})

// A Create model calling getFields leaves a rejected call; resent as is, every
// later request failed the boundary check and the session was dead.
describe(withoutRejectedCallsOfOtherMode.name, () => {
  const rejectedCall: UIMessage = {
    id: 'a1',
    role: 'assistant',
    parts: [
      {
        type: 'tool-getFields',
        toolCallId: 'call_1',
        state: 'output-error',
        input: {},
        errorText: 'Unknown tool',
      },
    ],
  }
  const succeededCall: UIMessage = {
    id: 'a1',
    role: 'assistant',
    parts: [
      {
        type: 'tool-getFields',
        toolCallId: 'call_1',
        state: 'output-available',
        input: {},
        output: { fields: [] },
      },
    ],
  }
  const user: UIMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Create an invoice' }] }

  it("drops another mode's rejected call so the history passes the boundary again", () => {
    const sent = withoutRejectedCallsOfOtherMode([user, rejectedCall], { mode: 'create' })
    expect(sent[1]?.parts).toEqual([])
    expect(ChatRequestSchema.safeParse({ messages: sent, form: 'create' }).success).toBe(true)
  })

  it("keeps another mode's successful result, which the boundary still refuses", () => {
    const sent = withoutRejectedCallsOfOtherMode([user, succeededCall], { mode: 'create' })
    expect(ChatRequestSchema.safeParse({ messages: sent, form: 'create' }).success).toBe(false)
  })
})
