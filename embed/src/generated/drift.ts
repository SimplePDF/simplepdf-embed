// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.
import type { EditorEvent, IframeActions } from '../types'
import type * as Schemas from './schemas'
import type * as Contract from './contract'

type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type AssertTrue<T extends true> = T

// IframeActions method set must exactly equal the generated operation methods,
// each zod schema must stay mutually assignable to the argument its method accepts, and
// the hand-maintained EditorEvent union must exactly match the generated outbound events
// (so React's onEmbedEvent forwarders, guarded against EditorEvent, can't miss or invent one).
export type DriftGuards = [
  AssertTrue<Exact<keyof IframeActions, Contract.MethodName>>,
  AssertTrue<Exact<Contract.MethodName, (typeof Contract.OPERATIONS)[number]["method"]>>,
  AssertTrue<Exact<Contract.OutboundEventType, EditorEvent['type']>>,
  AssertTrue<Exact<Schemas.BuildPdfInput, Contract.BuildPdfArgument>>,
  AssertTrue<Exact<Schemas.GetDocumentationInput, Contract.GetDocumentationArgument>>,
  AssertTrue<Exact<Schemas.BatchSetFieldValuesInput, Contract.BatchSetFieldValuesArgument>>,
  AssertTrue<Exact<Schemas.CreateAnnotationInput, Contract.CreateAnnotationArgument>>,
  AssertTrue<Exact<Schemas.CreateFieldInput, Contract.CreateFieldArgument>>,
  AssertTrue<Exact<Schemas.DeleteAnnotationsInput, Contract.DeleteAnnotationsArgument>>,
  AssertTrue<Exact<Schemas.DeleteFieldsInput, Contract.DeleteFieldsArgument>>,
  AssertTrue<Exact<Schemas.DeletePagesInput, Contract.DeletePagesArgument>>,
  AssertTrue<Exact<Schemas.DetectFieldsInput, Contract.DetectFieldsArgument>>,
  AssertTrue<Exact<Schemas.DownloadInput, Contract.DownloadArgument>>,
  AssertTrue<Exact<Schemas.FindTextInput, Contract.FindTextArgument>>,
  AssertTrue<Exact<Schemas.FocusFieldInput, Contract.FocusFieldArgument>>,
  AssertTrue<Exact<Schemas.GetAnnotatedPageInput, Contract.GetAnnotatedPageArgument>>,
  AssertTrue<Exact<Schemas.GetAnnotationsInput, Contract.GetAnnotationsArgument>>,
  AssertTrue<Exact<Schemas.GetDocumentContentInput, Contract.GetDocumentContentArgument>>,
  AssertTrue<Exact<Schemas.GetFieldsInput, Contract.GetFieldsArgument>>,
  AssertTrue<Exact<Schemas.GoToInput, Contract.GoToArgument>>,
  AssertTrue<Exact<Schemas.LoadDocumentInput, Contract.LoadDocumentArgument>>,
  AssertTrue<Exact<Schemas.MovePageInput, Contract.MovePageArgument>>,
  AssertTrue<Exact<Schemas.RotatePageInput, Contract.RotatePageArgument>>,
  AssertTrue<Exact<Schemas.SelectToolInput, Contract.SelectToolArgument>>,
  AssertTrue<Exact<Schemas.SetFieldValueInput, Contract.SetFieldValueArgument>>,
  AssertTrue<Exact<Schemas.SubmitInput, Contract.SubmitArgument>>,
]
