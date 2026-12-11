import { describe, expect, it } from 'vitest'
import { convertSchemaToJsonSchema, parseWithStandardSchema } from '@tanstack/ai'
import { createSimplePDFTools, simplePDFToolDefinitions } from '../src/tanstack-ai'
import { SIMPLEPDF_TOOLS } from '../src/tools'
import type { BridgeResult } from '../src/types'
import { makeEmbedStub } from './helpers'

describe('simplePDFToolDefinitions', () => {
  it('returns the 18 agentic operations as execute-less definitions (loadDocument excluded)', () => {
    const definitions = simplePDFToolDefinitions()
    expect(definitions).toHaveLength(18)
    expect(definitions.map((definition) => definition.name)).not.toContain('loadDocument')
    for (const definition of definitions) {
      expect(typeof definition.description).toBe('string')
      expect(definition.inputSchema).toBeDefined()
      const schema = convertSchemaToJsonSchema(definition.inputSchema)
      expect(schema).toEqual(convertSchemaToJsonSchema(SIMPLEPDF_TOOLS[definition.name].inputSchema))
      expect(schema?.type).toBe('object')
      expect(schema?.anyOf).toBeUndefined()
    }
  })
  // TanStack's OpenAI adapter sends every tool in strict mode, which turns each optional property into
  // a required one that also takes null, so the model sends null for every field it leaves out. TanStack
  // then validates the model's input against the tool schema as-is, and hands the browser tool the result.
  // CF: https://platform.openai.com/docs/guides/structured-outputs#all-fields-must-be-required
  it.each([
    {
      name: 'buildPdf',
      input: { action: 'status', jobId: 'job', code: null, fonts: null, name: null, assets: null },
      expected: { action: 'status', jobId: 'job' },
    },
    {
      name: 'buildPdf',
      input: {
        action: 'build',
        code: 'Hello',
        jobId: null,
        name: null,
        fonts: [{ family: 'Inter', weight: null }],
        assets: [{ path: 'wave.png', shader: { code: 'void main() {}', width: 8, height: 8, textures: null } }],
      },
      expected: {
        action: 'build',
        code: 'Hello',
        fonts: [{ family: 'Inter' }],
        assets: [{ path: 'wave.png', shader: { code: 'void main() {}', width: 8, height: 8 } }],
      },
    },
    { name: 'getDocumentation', input: { topic: null, query: null }, expected: {} },
    { name: 'setFieldValue', input: { fieldId: 'f1', value: null }, expected: { fieldId: 'f1', value: null } },
  ])('accepts the nulls OpenAI strict mode sends for omitted optional fields: $name $input', ({ name, input, expected }) => {
    const definition = simplePDFToolDefinitions().find((candidate) => candidate.name === name)
    expect(parseWithStandardSchema(definition?.inputSchema, input)).toEqual(expected)
  })
  // Only a declared optional property reads null as omitted; anything else still fails the tool schema.
  it.each([
    { name: 'getDocumentation', input: { unexpectedKey: null } },
    { name: 'buildPdf', input: { action: 'status', jobId: 'job', constructor: null } },
    { name: 'buildPdf', input: { action: 'build', code: 'Hello', assets: [{ path: 'a.png', dataUrl: 'data:,', shader: null }] } },
  ])('rejects nulls the schema does not declare: $name $input', ({ name, input }) => {
    const definition = simplePDFToolDefinitions().find((candidate) => candidate.name === name)
    expect(() => parseWithStandardSchema(definition?.inputSchema, input)).toThrow()
  })
})

describe('createSimplePDFTools', () => {
  it('produces a client tool for each of the 18 agentic operations', () => {
    const tools = createSimplePDFTools({ embed: makeEmbedStub() })
    expect(tools).toHaveLength(18)
    expect(tools.every((tool) => typeof tool.execute === 'function')).toBe(true)
  })

  it('binds each tool to the editor: a client call validates input + dispatches to the matching action', async () => {
    const embed = makeEmbedStub()
    const goTo = createSimplePDFTools({ embed }).find((tool) => tool.name === 'goTo')
    if (goTo === undefined || goTo.execute === undefined) {
      throw new Error('expected a goTo client tool with an execute')
    }
    await goTo.execute({ page: 2 })
    expect(embed.actions.goTo).toHaveBeenCalledWith({ page: 2 })
  })

  it('returns bad_request:invalid_input on schema-invalid input without dispatching', async () => {
    const embed = makeEmbedStub()
    const goTo = createSimplePDFTools({ embed }).find((tool) => tool.name === 'goTo')
    if (goTo === undefined || goTo.execute === undefined) {
      throw new Error('expected a goTo client tool with an execute')
    }
    const result: BridgeResult<unknown> = await goTo.execute({ page: 'not-a-number' })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe('bad_request:invalid_input')
    }
    expect(embed.actions.goTo).not.toHaveBeenCalled()
  })
})
