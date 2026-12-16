// @vitest-environment jsdom
import type { BridgeResult, FieldRecord } from '@simplepdf/embed'
import type { EmbedActions } from '@simplepdf/react-embed-pdf'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { type FieldAddedEvent, useDetectUserAddedField } from './use_detect_user_added_field'

// The editor is a cross-origin iframe jsdom cannot load: this stands in for its
// get_fields answers, the only editor call the hook makes. A poll still waiting
// for the editor when Stop comes is a race the rendered pane cannot time
// (chat_pane.test.tsx pins Stop itself).
const createEditor = () => {
  const fields: FieldRecord[] = []
  const held: Array<() => void> = []
  const state = { hold: false, calls: 0 }
  const unsupported = (): Promise<BridgeResult<never>> =>
    Promise.resolve({
      success: false,
      error: { code: 'bad_request:invalid_input', message: 'Not in this test' },
    })
  const answer = (): BridgeResult<{ fields: FieldRecord[] }> => ({
    success: true,
    data: { fields: [...fields] },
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
    getFields: () => {
      state.calls += 1
      if (!state.hold) {
        return Promise.resolve(answer())
      }
      return new Promise((resolve) => held.push(() => resolve(answer())))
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
  return { actions, addField, held, state }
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
  return { result, reported, isBusyRef }
}

const settle = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('a field poll in flight at Stop', () => {
  it('discards a poll that was still waiting for the editor when Stop came', async () => {
    const editor = createEditor()
    const { result, reported } = renderDetection(editor)
    await waitFor(() => expect(editor.state.calls).toBeGreaterThan(0))
    await settle(300)
    editor.state.hold = true
    await waitFor(() => expect(editor.held).toHaveLength(1))
    editor.addField('during_reply')
    act(() => result.current.forgetPendingFields())
    editor.state.hold = false
    await act(async () => {
      for (const release of editor.held) {
        release()
      }
    })
    await settle(600)
    expect(reported).toEqual([])
  })
})
