// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.
import { z } from 'zod'

const BuildPdfInputVariant0 = z.strictObject({
  action: z.literal("build"),
  code: z.string(),
  fonts: z.array(z.strictObject({
  family: z.string(),
  weight: z.number().int().optional(),
  style: z.enum(["normal", "italic"]).optional(),
})).optional(),
  name: z.string().optional(),
  assets: z.array(z.union([z.strictObject({
  path: z.string(),
  dataUrl: z.string(),
}), z.strictObject({
  path: z.string(),
  shader: z.strictObject({
  code: z.string(),
  width: z.number().int(),
  height: z.number().int(),
  textures: z.array(z.string()).optional(),
}),
})])).optional(),
})
const BuildPdfInputVariant1 = z.strictObject({
  action: z.literal("status"),
  jobId: z.string(),
})
const BuildPdfInputVariant2 = z.strictObject({
  action: z.literal("cancel"),
  jobId: z.string(),
})
export const BuildPdfInput = z.discriminatedUnion("action", [BuildPdfInputVariant0, BuildPdfInputVariant1, BuildPdfInputVariant2])
export type BuildPdfInput = z.infer<typeof BuildPdfInput>
const GetDocumentationInputVariant0 = z.strictObject({
  topic: z.enum(["build_pdf", "build_pdf.templates", "build_pdf.forms", "build_pdf.assets", "build_pdf.graphics", "build_pdf.shaders", "build_pdf.troubleshooting", "fields", "inspection"]).optional(),
})
const GetDocumentationInputVariant1 = z.strictObject({
  topic: z.enum(["build_pdf.fonts"]),
  query: z.string().optional(),
})
export const GetDocumentationInput = z.discriminatedUnion("topic", [GetDocumentationInputVariant0, GetDocumentationInputVariant1])
export type GetDocumentationInput = z.infer<typeof GetDocumentationInput>
export const BatchSetFieldValuesInput = z.object({
  updates: z.array(z.object({
  fieldId: z.string().describe("ID of the field to update."),
  value: z.string().nullable().describe("New value for the field, or null to clear it. If the field has options (see the field list), it must be one of them; otherwise a string (text/checkbox), or a data URL or http(s) URL, fetched by the editor (signature/picture), or plain text for a signature, drawn as a typed signature."),
})).describe("The fields to set, at least one, each field at most once. Fields not listed keep their value."),
})
export type BatchSetFieldValuesInput = z.infer<typeof BatchSetFieldValuesInput>
export const CreateAnnotationInput = z.strictObject({
  type: z.enum(["HIGHLIGHT", "REDACTION"]).describe("HIGHLIGHT colors the text and keeps it readable. REDACTION hides what it covers and removes it from the generated PDF."),
  page: z.number().int().describe("1-based page to mark, at its current position."),
  rects: z.array(z.strictObject({
  x: z.number().describe("Left edge, in PDF points."),
  y: z.number().describe("Bottom edge, in PDF points, going up."),
  width: z.number().describe("Width, in PDF points."),
  height: z.number().describe("Height, in PDF points."),
})).describe("The areas to mark, one per line of text and at most 1000, in the coordinates of the PDF itself: from the bottom left of the page before any crop or rotation. Rotating a page does not change them. An area outside the page is refused, and so is a REDACTION under 1 point wide or high."),
  color: z.string().describe("Color as #rrggbb. Defaults to yellow for a HIGHLIGHT and to black for a REDACTION.").optional(),
  opacity: z.number().describe("HIGHLIGHT only: from 0.05 and under 1. Defaults to the strongest that keeps black text easy to read. One that would hide the text is refused.").optional(),
})
export type CreateAnnotationInput = z.infer<typeof CreateAnnotationInput>
export const CreateFieldInput = z.object({
  type: z.enum(["TEXT", "SIGNATURE", "PICTURE", "CHECKBOX", "COMB_TEXT"]).describe("Field type to create."),
  x: z.number().describe("Field x position, in PDF points."),
  y: z.number().describe("Field y position, in PDF points."),
  width: z.number().describe("Field width, in PDF points."),
  height: z.number().describe("Field height, in PDF points."),
  page: z.number().int().describe("1-based page to place the field on."),
  value: z.string().describe("Optional initial value. A string for text/checkbox fields; a data URL or http(s) URL (fetched by the editor) for signature/picture fields, or plain text for a signature, drawn as a typed signature.").optional(),
})
export type CreateFieldInput = z.infer<typeof CreateFieldInput>
export const DeleteAnnotationsInput = z.strictObject({
  annotationIds: z.array(z.string()).describe("IDs of the annotations to delete, from the annotation list. If one is unknown, none is deleted."),
})
export type DeleteAnnotationsInput = z.infer<typeof DeleteAnnotationsInput>
export const DeleteFieldsInput = z.strictObject({
  fieldIds: z.array(z.string()).describe("IDs of the fields to delete. Omit to delete every field on the target page.").optional(),
  page: z.number().int().describe("1-based page to scope the deletion to. Omit to target all pages.").optional(),
})
export type DeleteFieldsInput = z.infer<typeof DeleteFieldsInput>
export const DeletePagesInput = z.object({
  pages: z.array(z.number().int()).describe("1-based page numbers to delete."),
})
export type DeletePagesInput = z.infer<typeof DeletePagesInput>
export const DetectFieldsInput = z.object({})
export type DetectFieldsInput = z.infer<typeof DetectFieldsInput>
export const DownloadInput = z.object({})
export type DownloadInput = z.infer<typeof DownloadInput>
export const FindTextInput = z.strictObject({
  query: z.string().describe("The words to find. Case, accents and line breaks do not matter."),
  page: z.number().int().describe("1-based page to search, at its current position. Omit to search all.").optional(),
})
export type FindTextInput = z.infer<typeof FindTextInput>
export const FocusFieldInput = z.object({
  fieldId: z.string().describe("ID of the field to focus and scroll into view."),
})
export type FocusFieldInput = z.infer<typeof FocusFieldInput>
export const GetAnnotatedPageInput = z.object({
  page: z.number().int().describe("1-based page to render, at its current position."),
})
export type GetAnnotatedPageInput = z.infer<typeof GetAnnotatedPageInput>
export const GetAnnotationsInput = z.object({})
export type GetAnnotationsInput = z.infer<typeof GetAnnotationsInput>
export const GetDocumentContentInput = z.object({
  extractionMode: z.enum(["auto", "ocr"]).describe("Extraction strategy: 'auto' (default) or 'ocr' to force optical recognition.").optional(),
})
export type GetDocumentContentInput = z.infer<typeof GetDocumentContentInput>
export const GetFieldsInput = z.object({})
export type GetFieldsInput = z.infer<typeof GetFieldsInput>
export const GoToInput = z.object({
  page: z.number().int().describe("1-based page to navigate to."),
})
export type GoToInput = z.infer<typeof GoToInput>
export const LoadDocumentInput = z.object({
  dataUrl: z.string().describe("The document to load: a data URL, or an http(s) URL the editor fetches."),
  name: z.string().describe("Optional display name for the document.").optional(),
  page: z.number().int().describe("Optional 1-based page to open the document on.").optional(),
})
export type LoadDocumentInput = z.infer<typeof LoadDocumentInput>
export const MovePageInput = z.object({
  fromPage: z.number().int().describe("1-based current position of the page to move."),
  toPage: z.number().int().describe("1-based destination position for the page."),
})
export type MovePageInput = z.infer<typeof MovePageInput>
export const RotatePageInput = z.object({
  page: z.number().int().describe("1-based page to rotate."),
})
export type RotatePageInput = z.infer<typeof RotatePageInput>
export const SelectToolInput = z.object({
  tool: z.enum(["TEXT", "SIGNATURE", "PICTURE", "CHECKBOX", "COMB_TEXT"]).nullable().describe("Tool to activate, or null to deselect."),
})
export type SelectToolInput = z.infer<typeof SelectToolInput>
export const SetFieldValueInput = z.object({
  animate: z.boolean().describe("Type a text value out character by character (true, the default) so a person watching the editor can follow the field being filled, or set it at once (false) for headless or batch filling where speed matters. Only text values are typed: checkbox, option, signature, picture and null values are always set at once.").optional(),
  fieldId: z.string().describe("ID of the field to update."),
  value: z.string().nullable().describe("New value for the field, or null to clear it. If the field has options (see the field list), it must be one of them; otherwise a string (text/checkbox), or a data URL or http(s) URL, fetched by the editor (signature/picture), or plain text for a signature, drawn as a typed signature."),
})
export type SetFieldValueInput = z.infer<typeof SetFieldValueInput>
export const SubmitInput = z.object({
  downloadCopy: z.boolean().describe("When true, the signer also receives a downloaded copy on submit. Refused with bad_request:event_not_allowed, before anything is submitted, when downloading is turned off for the portal."),
})
export type SubmitInput = z.infer<typeof SubmitInput>
