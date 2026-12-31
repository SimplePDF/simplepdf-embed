import { describe, expect, it } from 'vitest'
import { isSimplePDFToolName, routeToolCall, SIMPLEPDF_TOOLS } from '../src/tools'
import { makeActionsStub } from './helpers'

describe(isSimplePDFToolName.name, () => {
  it('accepts agentic tool names', () => {
    expect(isSimplePDFToolName('getFields')).toBe(true)
    expect(isSimplePDFToolName('buildPdf')).toBe(true)
    expect(isSimplePDFToolName('getDocumentation')).toBe(true)
    expect(isSimplePDFToolName('goTo')).toBe(true)
    expect(isSimplePDFToolName('createField')).toBe(true)
  })

  it('rejects loadDocument (host/setup, not an agentic tool) and unknown names', () => {
    expect(isSimplePDFToolName('loadDocument')).toBe(false)
    expect(isSimplePDFToolName('not_a_tool')).toBe(false)
    expect(isSimplePDFToolName(42)).toBe(false)
  })
})

describe('SIMPLEPDF_TOOLS', () => {
  it('exposes the 18 agentic operations with descriptions + input schemas (loadDocument excluded)', () => {
    const names = Object.keys(SIMPLEPDF_TOOLS)
    expect(names).toHaveLength(18)
    expect(names).not.toContain('loadDocument')
    for (const definition of Object.values(SIMPLEPDF_TOOLS)) {
      expect(typeof definition.description).toBe('string')
      expect(definition.inputSchema).toBeDefined()
    }
  })

  it('carries each description on the tool only, so the model never receives it twice', () => {
    for (const definition of Object.values(SIMPLEPDF_TOOLS)) {
      expect(definition.inputSchema.description).toBeUndefined()
    }
  })
})

describe(routeToolCall.name, () => {
  it('refuses a write that names neither a value nor segments, and sends any other', async () => {
    const actions = makeActionsStub()
    const refused = { success: false, error: { code: 'bad_request:invalid_input' } }
    expect(await routeToolCall(actions, 'setFieldValue', { fieldId: 'f_1' })).toMatchObject(refused)
    expect(await routeToolCall(actions, 'setFieldValue', { fieldId: 'f_1', segments: null })).toMatchObject(refused)
    const updates = [{ fieldId: 'f_1', value: null }, { fieldId: 'f_2' }]
    expect(await routeToolCall(actions, 'batchSetFieldValues', { updates })).toMatchObject(refused)
    expect(actions.setFieldValue).not.toHaveBeenCalled()
    expect(actions.batchSetFieldValues).not.toHaveBeenCalled()

    await routeToolCall(actions, 'setFieldValue', { fieldId: 'f_1', segments: [{ text: 'Ring twice', bold: true }] })
    expect(actions.setFieldValue).toHaveBeenCalledWith({ fieldId: 'f_1', segments: [{ text: 'Ring twice', bold: true }] })
    await routeToolCall(actions, 'batchSetFieldValues', { updates: [{ fieldId: 'f_1', value: null }] })
    expect(actions.batchSetFieldValues).toHaveBeenCalledWith({ updates: [{ fieldId: 'f_1', value: null }] })
  })

  it('validates input against the tool schema, then dispatches to the matching action', async () => {
    const actions = makeActionsStub()
    await routeToolCall(actions, 'goTo', { page: 2 })
    expect(actions.goTo).toHaveBeenCalledWith({ page: 2 })
  })

  it('routes build actions and the documentation index with camelCase inputs', async () => {
    const actions = makeActionsStub()
    await routeToolCall(actions, 'buildPdf', {
      action: 'build',
      code: 'Hello',
    })
    expect(actions.buildPdf).toHaveBeenCalledWith({
      action: 'build',
      code: 'Hello',
    })
    await routeToolCall(actions, 'buildPdf', { action: 'status', jobId: 'job' })
    expect(actions.buildPdf).toHaveBeenCalledWith({ action: 'status', jobId: 'job' })
    await routeToolCall(actions, 'getDocumentation', undefined)
    expect(actions.getDocumentation).toHaveBeenCalledWith({})
  })

  // Reject unrecognized keys on each action and in nested assets before dispatch.
  it.each([
    { action: 'build', code: 'Hello', idempotencyKey: 'removed' },
    { action: 'build', code: 'Hello', jobId: 'job' },
    { action: 'build', code: 'Hello', inspect: {} },
    { action: 'build', code: 'Hello', assets: [{ path: 'a.png', dataUrl: 'data', extra: true }] },
    { action: 'cancel', jobId: 'job', code: 'Hello' },
    { action: 'build' },
  ])('rejects invalid build input without losing fields: %j', async (input) => {
    expect(SIMPLEPDF_TOOLS.buildPdf.inputSchema.safeParse(input).success).toBe(false)
    const actions = makeActionsStub()
    expect(await routeToolCall(actions, 'buildPdf', input)).toMatchObject({
      success: false,
      error: { code: 'bad_request:invalid_input' },
    })
    expect(actions.buildPdf).not.toHaveBeenCalled()
  })

  // The provider-facing schema is one flat object; the model only fixes its call when the error names the field the action needs.
  it('names the missing field of the chosen build action', () => {
    const parsed = SIMPLEPDF_TOOLS.buildPdf.inputSchema.safeParse({ action: 'status' })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((issue) => issue.message).join('\n')).toMatch(/at jobId/)
  })

  it('returns bad_request:invalid_input on schema-invalid input without dispatching', async () => {
    const actions = makeActionsStub()
    const result = await routeToolCall(actions, 'goTo', { page: 'not-a-number' })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.code).toBe('bad_request:invalid_input')
    }
    expect(actions.goTo).not.toHaveBeenCalled()
  })

  it('rejects a misspelled key instead of deleting every field', async () => {
    const actions = makeActionsStub()
    const result = await routeToolCall(actions, 'deleteFields', { field_ids: ['a'] })
    expect(result).toMatchObject({
      success: false,
      error: { code: 'bad_request:invalid_input', message: expect.stringContaining('field_ids') },
    })
    // Without the check, this one deletes every field of page 2.
    expect(await routeToolCall(actions, 'deleteFields', { page: 2, field_ids: ['a'] })).toMatchObject({ success: false })
    expect(actions.deleteFields).not.toHaveBeenCalled()
    await routeToolCall(actions, 'deleteFields', { fieldIds: ['a'] })
    expect(actions.deleteFields).toHaveBeenCalledWith({ fieldIds: ['a'] })
    await routeToolCall(actions, 'deleteFields', {})
    expect(actions.deleteFields).toHaveBeenLastCalledWith({})
  })

  it('routes getAnnotatedPage to its action with the validated page', async () => {
    const actions = makeActionsStub()
    await routeToolCall(actions, 'getAnnotatedPage', { page: 1 })
    expect(actions.getAnnotatedPage).toHaveBeenCalledWith({ page: 1 })
  })

  it('dispatches no-input tools without requiring input', async () => {
    const actions = makeActionsStub()
    await routeToolCall(actions, 'getFields', undefined)
    expect(actions.getFields).toHaveBeenCalledTimes(1)
  })
})
