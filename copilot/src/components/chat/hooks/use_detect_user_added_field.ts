import type { EmbedActions, FieldType, OverlayToolType } from '@simplepdf/react-embed-pdf'
import { type MutableRefObject, useCallback, useEffect, useRef } from 'react'

// WORKAROUND: the SimplePDF editor does not currently emit an outbound
// FIELD_ADDED event when the user drops a field via the toolbar. Until it
// does, the chat's "new field added by the user" hint has to detect the
// drop by polling GET_FIELDS. This hook encapsulates that polling logic
// so the chat_pane call site stays readable, and so the workaround can be
// deleted in one place the day the editor ships a real outbound event.
//
// The polling LOOP is gated aggressively to minimise iframe round-trips:
//   - isReady (a document is loaded) AND toolbarTool is a placement tool AND
//     the user's cursor is over the editor.
// When any of those flip off, the loop pauses; when they flip back on,
// it resumes. The SET OF SEEN FIELD IDS persists across gate flips:
// only a resetKey change or an abandoned turn resets it. This is what gives
// the post-LLM-turn reconciliation for free: while the LLM is streaming, the
// user's cursor often moves to the chat panel and back. Without persistence, each
// cursor re-entry would re-seed the seen set with the (now-larger) field
// set and the fields the user dropped during the stream would never
// surface to the LLM. With persistence, the next post-stream poll diffs
// the current set against the seen set and fires once.
//
// Busy safety: while the assistant is mid-response or a tool call still runs,
// the poll still reads the editor but `onFieldAdded` is not called. The first
// tick after that catches whatever was dropped meanwhile, unless the turn was
// abandoned (forgetPendingFields): the fields the poll last read become the
// baseline, so drops it saw before Stop are never reported and drops made
// after Stop (even during the next reply) are. No editor read happens at Stop:
// a read the editor queues behind other work could include a later drop.
//
// Per-type tracking: the hook diffs by field id, not by count. The fire
// payload carries the list of tool types of the newly-added fields so
// the UI can show one icon per unique type when the user mixed (e.g.
// TEXT + SIGNATURE in the same batch).
//
// Refs-not-props for the busy flag and the fire callback let the
// hook be called BEFORE useChat in the consumer (useChat produces the
// status + sendMessage used downstream). The consumer syncs the refs
// after useChat runs.

const POLL_INTERVAL_MS = 200

// The added fields' types as get_fields reports them (the full FieldType set).
// The consumer narrows to the placement-tool subset before rendering the hint.
export type FieldAddedEvent = { tools: FieldType[]; delta: number }

type UseDetectUserAddedFieldArgs = {
  actions: EmbedActions
  // Identifies the editor instance; a change means a new document context, which
  // invalidates the seen-id set (the ids belonged to the previous document).
  resetKey: string
  isReady: boolean
  toolbarTool: OverlayToolType | null
  isCursorOverEditor: boolean
  isBusyRef: MutableRefObject<boolean>
  onFieldAddedRef: MutableRefObject<(event: FieldAddedEvent) => void>
}

export const useDetectUserAddedField = ({
  actions,
  resetKey,
  isReady,
  toolbarTool,
  isCursorOverEditor,
  isBusyRef,
  onFieldAddedRef,
}: UseDetectUserAddedFieldArgs): { forgetPendingFields: () => void } => {
  const seenIdsRef = useRef<Set<string> | null>(null)
  // The editor's fields at the poll's last read, reported or not.
  const observedIdsRef = useRef<Set<string> | null>(null)
  const lastResetKeyRef = useRef<string | null>(null)

  useEffect(() => {
    // A resetKey change invalidates the seen set: the ids belong to a different
    // document context. Tool changes, cursor re-entry, and isReady transitions
    // do NOT reset: see the file header for why persistence drives the
    // post-stream reconciliation.
    if (lastResetKeyRef.current !== resetKey) {
      seenIdsRef.current = null
      observedIdsRef.current = null
      lastResetKeyRef.current = resetKey
    }

    const gatesOpen = isReady && toolbarTool !== null && isCursorOverEditor
    if (!gatesOpen) {
      return
    }
    let cancelled = false
    let timeoutId: ReturnType<typeof setTimeout> | null = null
    const poll = async (): Promise<void> => {
      const result = await actions.getFields()
      if (cancelled || !result.success) {
        return
      }
      const currentFields = result.data.fields
      const currentIds = new Set(currentFields.map((field) => field.fieldId))
      observedIdsRef.current = currentIds
      if (seenIdsRef.current === null) {
        seenIdsRef.current = currentIds
        return
      }
      if (isBusyRef.current) {
        // The drops stay pending against the seen set until the turn ends.
        return
      }
      const seen = seenIdsRef.current
      const addedFields = currentFields.filter((field) => !seen.has(field.fieldId))
      // Always refresh the seen set to the live id set. Adds get reported,
      // deletes get pruned automatically — no stale ids accumulating over
      // a long session, no drift from "what's currently in the editor".
      seenIdsRef.current = currentIds
      if (addedFields.length === 0) {
        return
      }
      const tools = addedFields.map((field) => field.type)
      onFieldAddedRef.current({ tools, delta: tools.length })
    }
    const pollLoop = async (): Promise<void> => {
      await poll()
      if (cancelled) {
        return
      }
      timeoutId = setTimeout(() => {
        void pollLoop()
      }, POLL_INTERVAL_MS)
    }
    void pollLoop()
    return () => {
      cancelled = true
      if (timeoutId !== null) {
        clearTimeout(timeoutId)
      }
    }
  }, [actions, resetKey, isReady, toolbarTool, isCursorOverEditor, isBusyRef, onFieldAddedRef])

  // A field no poll read before Stop (polls pause while the pointer is off the editor) can still produce one hint, as after Stop.
  const forgetPendingFields = useCallback((): void => {
    if (observedIdsRef.current !== null) {
      seenIdsRef.current = observedIdsRef.current
    }
  }, [])
  return { forgetPendingFields }
}
