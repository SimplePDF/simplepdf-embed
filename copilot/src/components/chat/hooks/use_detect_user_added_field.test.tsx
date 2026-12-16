// @vitest-environment jsdom
import type { BridgeResult, FieldRecord } from '@simplepdf/embed'
import type { EmbedActions } from '@simplepdf/react-embed-pdf'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { type FieldAddedEvent, useDetectUserAddedField } from './use_detect_user_added_field'

// The editor is a cross-origin iframe jsdom cannot load: this stands in for its
// get_fields answers, the only editor call the hook makes. Late and failed
// editor reads around Stop are races the rendered pane cannot time
// (chat_pane.test.tsx pins Stop itself).
const createEditor = () => {
  const fields: FieldRecord[] = []
  const held: Array<() => void> = []
  const state = { hold: false, failNext: false, calls: 0 }
  const unsupported = (): Promise<BridgeResult<never>> =>
    Promise.resolve({
      success: false,
      error: { code: 'bad_request:invalid_input', message: 'Not in this test' },
    })
  const actions: EmbedActions = {
    batchSetFieldValues: unsupported,
    buildPdf: unsupported,
    createField: unsupported,
    deleteFields: unsupported,
    deletePages: unsupported,
    detectFields: unsupported,
    download: unsupported,
    focusField: unsupported,
    getAnnotatedPage: unsupported,
    getDocumentation: unsupported,
    getDocumentContent: unsupported,
    // The editor reads its fields when the call arrives, whenever it answers.
    getFields: () => {
      state.calls += 1
      if (state.failNext) {
        state.failNext = false
        return unsupported()
      }
      const answer: BridgeResult<{ fields: FieldRecord[] }> = { success: true, data: { fields: [...fields] } }
      if (!state.hold) {
        return Promise.resolve(answer)
      }
      return new Promise((resolve) => held.push(() => resolve(answer)))
    },
    goTo: unsupported,
    loadDocument: unsupported,
    movePage: unsupported,
    rotatePage: unsupported,
    selectTool: unsupported,
    setFieldValue: unsupported,
    submit: unsupported,
  }
  const addField = (fieldId: string): void => {
    fields.push({ fieldId, name: null, type: 'TEXT', page: 1, value: null, options: null })
  }
  // The poll runs every 200 ms: a few more calls means the editor was read again.
  const afterCalls = async (count: number): Promise<void> => {
    const target = state.calls + count
    await waitFor(() => expect(state.calls).toBeGreaterThanOrEqual(target))
  }
  return { actions, addField, held, state, afterCalls }
}

const renderDetection = (editor: ReturnType<typeof createEditor>) => {
  const reported: FieldAddedEvent[] = []
  const isBusyRef = { current: false }
  const onFieldAddedRef = { current: (event: FieldAddedEvent): void => void reported.push(event) }
  const { result } = renderHook(() =>
    useDetectUserAddedField({
      actions: editor.actions,
      resetKey: 'w9:en',
      isReady: true,
      toolbarTool: 'TEXT',
      isCursorOverEditor: true,
      isBusyRef,
      onFieldAddedRef,
    }),
  )
  return { result, reported }
}

describe('the field baseline at Stop', () => {
  it('discards a poll whose stale read lands after Stop took the baseline', async () => {
    const editor = createEditor()
    const { result, reported } = renderDetection(editor)
    await editor.afterCalls(1)
    editor.state.hold = true
    await waitFor(() => expect(editor.held).toHaveLength(1))
    editor.addField('during_reply')
    act(() => result.current.forgetPendingFields())
    await waitFor(() => expect(editor.held).toHaveLength(2))
    editor.state.hold = false
    const [staleRead, stopRead] = editor.held
    await act(async () => stopRead?.())
    await act(async () => staleRead?.())
    await editor.afterCalls(3)
    expect(reported).toEqual([])
    editor.addField('after_stop')
    await waitFor(() => expect(reported).toEqual([{ tools: ['TEXT'], delta: 1 }]))
  })

  it('keeps the previous baseline when the editor cannot be read at Stop, so later drops are still sent', async () => {
    const editor = createEditor()
    const { result, reported } = renderDetection(editor)
    await editor.afterCalls(1)
    editor.state.failNext = true
    act(() => result.current.forgetPendingFields())
    editor.addField('after_stop')
    await waitFor(() => expect(reported).toEqual([{ tools: ['TEXT'], delta: 1 }]))
  })
})
