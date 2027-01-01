// Public type surface for @simplepdf/embed. Zero runtime dependencies: every
// editor-derived part is imported (type-only) from the generated contract, and
// the bridge/package-owned parts are composed in here. The editor iframe lib is
// the single source of truth; nothing in this file restates a wire shape.

import type {
  BatchSetFieldValuesArgument,
  BuildPdfArgument,
  BuildPdfOutput,
  CreateAnnotationArgument,
  CreateAnnotationOutput,
  CreateFieldArgument,
  CreateFieldOutput,
  DeleteAnnotationsArgument,
  DeleteAnnotationsOutput,
  DeleteFieldsArgument,
  DeleteFieldsOutput,
  DeletePagesArgument,
  DetectFieldsOutput,
  DocumentLoadedPayload,
  EditorErrorCode,
  EditorErrorDetailsByCode,
  EditorReadyPayload,
  FindTextArgument,
  FocusFieldArgument,
  FindTextOutput,
  FocusFieldOutput,
  GetAnnotatedPageArgument,
  GetAnnotatedPageOutput,
  GetAnnotationsOutput,
  GetDocumentContentArgument,
  GetDocumentContentOutput,
  GetDocumentationArgument,
  GetDocumentationOutput,
  GetFieldsOutput,
  GoToArgument,
  LoadDocumentArgument,
  MovePageArgument,
  PageFocusedPayload,
  RotatePageArgument,
  SelectToolArgument,
  SetFieldValueArgument,
  SubmissionSentPayload,
  SubmitArgument,
} from './generated/contract.js'

export type {
  BatchSetFieldValuesArgument,
  BatchSetFieldValuesInput,
  BatchValidationFailedDetails,
  BuildPdfArgument,
  BuildPdfInput,
  BuildPdfOutput,
  CreateAnnotationArgument,
  CreateAnnotationInput,
  CreateAnnotationOutput,
  CreateFieldArgument,
  CreateFieldInput,
  CreateFieldOutput,
  DeleteAnnotationsArgument,
  DeleteAnnotationsInput,
  DeleteAnnotationsOutput,
  DeleteFieldsArgument,
  DeleteFieldsInput,
  DeleteFieldsOutput,
  DeletePagesArgument,
  DeletePagesInput,
  DetectFieldsOutput,
  DocumentContentPage,
  DocumentContentResult,
  DocumentLoadedPayload,
  EditorErrorCode,
  EditorReadyPayload,
  ExtractionMode,
  FieldType,
  FindTextArgument,
  FocusFieldArgument,
  FindTextInput,
  FocusFieldInput,
  FindTextOutput,
  FocusFieldOutput,
  GetAnnotatedPageArgument,
  GetAnnotatedPageInput,
  GetAnnotatedPageOutput,
  GetAnnotationsOutput,
  GetDocumentationArgument,
  GetDocumentationInput,
  GetDocumentationOutput,
  GetDocumentContentArgument,
  GetDocumentContentInput,
  GetDocumentContentOutput,
  GetFieldsOutput,
  GoToArgument,
  GoToInput,
  LoadDocumentArgument,
  LoadDocumentInput,
  Locale,
  MethodName,
  MissingRequiredFieldsDetails,
  MovePageArgument,
  MovePageInput,
  OverlayToolType,
  PageFocusedPayload,
  RotatePageArgument,
  RotatePageInput,
  SelectToolArgument,
  SelectToolInput,
  SetFieldValueArgument,
  SetFieldValueInput,
  SubmissionSentPayload,
  SubmitArgument,
  SubmitInput,
} from './generated/contract.js'

// A single field as reported by get_fields. Alias kept for ergonomics; the
// shape is owned by the generated GetFieldsOutput.
export type FieldRecord = GetFieldsOutput['fields'][number]

// --- Error model -----------------------------------------------------------

// Codes the bridge / adapters produce (transport / lifecycle / pre-flight). These
// never travel on the wire; the editor never emits them. Owned by the package.
// `bad_request:invalid_input` is emitted by the /tools router and the WebMCP tools when a call
// fails validation before dispatch (the thin root bridge does not validate).
export type BridgeOwnedErrorCode =
  | 'bad_request:invalid_input'
  | 'unexpected:timeout'
  | 'unexpected:iframe_not_mounted'
  | 'unexpected:bridge_disposed'
  | 'unexpected:editor_reloaded'
  | 'unexpected:malformed_result'
  | 'unexpected:unknown'

// The complete, closed error union: package-owned transport codes UNION the
// generated editor codes (the customer-facing set already redacted at the wire
// boundary, where internal failures collapse to unexpected:internal_error).
export type BridgeErrorCode = BridgeOwnedErrorCode | EditorErrorCode

// The codes of EditorErrorDetailsByCode carry typed details; every other code is a
// plain { code, message }. Discriminated on `code` (distributed per detailed code).
type DetailedBridgeError<TCode extends keyof EditorErrorDetailsByCode> = TCode extends keyof EditorErrorDetailsByCode
  ? { code: TCode; message: string; details: EditorErrorDetailsByCode[TCode] }
  : never

export type BridgeError =
  | DetailedBridgeError<keyof EditorErrorDetailsByCode>
  | { code: Exclude<BridgeErrorCode, keyof EditorErrorDetailsByCode>; message: string }

export type BridgeResult<TData = null> =
  | { success: true; data: TData }
  | { success: false; error: BridgeError }

// --- Lifecycle -------------------------------------------------------------

// Strictly forward: booting -> editorReady -> documentLoaded (with a drop back to
// editorReady when the iframe re-mounts for a fresh document). INTERNAL to the bridge
// (readiness probing + holding requests made while booting); not on the public handle:
// readiness is observable via the EDITOR_READY / DOCUMENT_LOADED editor events.
export type BridgeState =
  | { kind: 'booting' }
  | { kind: 'editorReady' }
  | { kind: 'documentLoaded'; documentId: string | null }

// The editor's outbound events, forwarded to onEmbedEvent VERBATIM: SCREAMING_SNAKE
// `type` + snake_case `data` (the stable, established contract — deliberately NOT
// camelCased, unlike op payloads). Every payload comes from the manifest `events`.
export type EditorEvent =
  | { type: 'EDITOR_READY'; data: EditorReadyPayload }
  | { type: 'DOCUMENT_LOADED'; data: DocumentLoadedPayload }
  | { type: 'PAGE_FOCUSED'; data: PageFocusedPayload }
  | { type: 'SUBMISSION_SENT'; data: SubmissionSentPayload }

// Event type -> payload, derived from EditorEvent, for the granular on(type, handler).
export type EditorEventMap = { [TEvent in EditorEvent as TEvent['type']]: TEvent['data'] }

// --- Handle groups ---------------------------------------------------------

// `embed.actions` — the editor operations. Each validates nothing client-side (the
// editor owns validation and always replies with a typed Result); it posts the request,
// correlates the reply by request_id, and resolves to a typed BridgeResult — it never
// throws. Drift-guarded against the generated operation set in ./generated/drift.ts
// (a new operation fails the build until added here).
export type IframeActions = {
  batchSetFieldValues: (input: BatchSetFieldValuesArgument) => Promise<BridgeResult>
  buildPdf: (input: BuildPdfArgument) => Promise<BridgeResult<BuildPdfOutput>>
  createAnnotation: (input: CreateAnnotationArgument) => Promise<BridgeResult<CreateAnnotationOutput>>
  createField: (input: CreateFieldArgument) => Promise<BridgeResult<CreateFieldOutput>>
  deleteAnnotations: (input: DeleteAnnotationsArgument) => Promise<BridgeResult<DeleteAnnotationsOutput>>
  deleteFields: (input?: DeleteFieldsArgument) => Promise<BridgeResult<DeleteFieldsOutput>>
  deletePages: (input: DeletePagesArgument) => Promise<BridgeResult>
  detectFields: () => Promise<BridgeResult<DetectFieldsOutput>>
  download: () => Promise<BridgeResult>
  findText: (input: FindTextArgument) => Promise<BridgeResult<FindTextOutput>>
  focusField: (input: FocusFieldArgument) => Promise<BridgeResult<FocusFieldOutput>>
  getAnnotatedPage: (input: GetAnnotatedPageArgument) => Promise<BridgeResult<GetAnnotatedPageOutput>>
  getAnnotations: () => Promise<BridgeResult<GetAnnotationsOutput>>
  getDocumentation: (input?: GetDocumentationArgument) => Promise<BridgeResult<GetDocumentationOutput>>
  getDocumentContent: (input?: GetDocumentContentArgument) => Promise<BridgeResult<GetDocumentContentOutput>>
  getFields: () => Promise<BridgeResult<GetFieldsOutput>>
  goTo: (input: GoToArgument) => Promise<BridgeResult>
  loadDocument: (input: LoadDocumentArgument) => Promise<BridgeResult>
  movePage: (input: MovePageArgument) => Promise<BridgeResult>
  rotatePage: (input: RotatePageArgument) => Promise<BridgeResult>
  selectTool: (input: SelectToolArgument) => Promise<BridgeResult>
  setFieldValue: (input: SetFieldValueArgument) => Promise<BridgeResult>
  submit: (input: SubmitArgument) => Promise<BridgeResult>
}

// `embed.events` — granular, EventEmitter-style subscription to the editor's outbound
// events. `on(type, handler)` hands the handler that event's typed payload and returns
// an unsubscribe function.
export type EmbedEvents = {
  on: <TEventType extends keyof EditorEventMap>(
    type: TEventType,
    handler: (data: EditorEventMap[TEventType]) => void,
  ) => () => void
}

// `embed.lifecycle` — teardown.
export type EmbedLifecycle = {
  dispose: () => void
}

// The handle returned by createEmbed: three groups — `actions`, `events`, `lifecycle`.
// Convention: name the variable `embed` (e.g. `embed.actions.goTo({ page })`,
// `embed.events.on('SUBMISSION_SENT', …)`, `embed.lifecycle.dispose()`).
export type Embed = {
  actions: IframeActions
  events: EmbedEvents
  lifecycle: EmbedLifecycle
}
