import { describe, expect, it } from 'vitest'
import { chat, convertSchemaToJsonSchema } from '@tanstack/ai'
import { fakeText } from '@tanstack/ai/testing'
import { createSimplePDFTools, simplePDFToolDefinitions } from '../src/tanstack-ai'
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
      expect(schema?.type).toBe('object')
      expect(schema?.anyOf).toBeUndefined()
    }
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

  // OpenAI strict mode sends `null` for every optional field it leaves out; the SDK schema
  // rejects `null`, so the call only reaches the editor because TanStack's chat loop strips
  // those nulls before validating. Runs the real loop (TanStack's own scripted model): a
  // TanStack release that stops repairing them fails here instead of in a customer's chat.
  it('reaches the editor when a strict-mode model sends null for an omitted optional field', async () => {
    const embed = makeEmbedStub()
    const model = fakeText()
    model.setResponses([
      { toolCalls: [{ name: 'deleteFields', input: { fieldIds: null, page: 2 } }] },
      { text: 'Done.' },
    ])
    const stream = chat({
      adapter: model,
      threadId: 'strict-null-repair',
      messages: [{ role: 'user', content: 'Delete the fields on page 2.' }],
      tools: createSimplePDFTools({ embed }),
    })
    for await (const chunk of stream) {
      if (chunk.type === 'RUN_ERROR') {
        throw new Error(`chat run failed: ${JSON.stringify(chunk)}`)
      }
    }
    expect(embed.actions.deleteFields).toHaveBeenCalledWith({ page: 2 })
  })

  // The chat loop validates against the advertised schema before the tool runs: a schema that
  // drops the unknown key hands the tool an empty input, which deletes every field.
  it('returns a misspelled key to the model instead of deleting every field', async () => {
    const embed = makeEmbedStub()
    const model = fakeText()
    model.setResponses([
      { toolCalls: [{ name: 'deleteFields', input: { field_ids: ['a'] } }] },
      { text: 'Done.' },
    ])
    const results: string[] = []
    for await (const chunk of chat({
      adapter: model,
      threadId: 'misspelled-key',
      messages: [{ role: 'user', content: 'Delete the first field.' }],
      tools: createSimplePDFTools({ embed }),
    })) {
      if (chunk.type === 'TOOL_CALL_RESULT') {
        results.push(JSON.stringify(chunk))
      }
    }
    expect(results.join()).toMatch(/Unrecognized key.*field_ids/)
    expect(embed.actions.deleteFields).not.toHaveBeenCalled()
  })
})
