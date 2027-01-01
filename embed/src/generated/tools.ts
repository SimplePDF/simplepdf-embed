// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.
import * as Schemas from './schemas'
import { z } from 'zod'

// The agentic tool registry. Each tool name is the camelCase operation name;
// load_document is excluded here (a host/setup action; the WebMCP surface registers it).
export const TOOL_DEFINITIONS = {
  buildPdf: { description: "Build and display a Typst PDF. Poll pending jobs. Check the first-page preview and lint (pages start at 1, points from top left). Even complete scans can omit findings. No pagination or higher limit. Fix visible issues and rebuild. Check skipped areas. Missing lint means unchecked. Edits block rebuilds. No sharing.", inputSchema: z.strictObject({
  action: z.union([z.literal("build"), z.literal("status"), z.literal("cancel")]),
  code: z.string().optional(),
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
  jobId: z.string().optional(),
}).refine((input): input is z.infer<typeof Schemas.BuildPdfInput> => Schemas.BuildPdfInput.safeParse(input).success, { error: (issue) => { const parsed = Schemas.BuildPdfInput.safeParse(issue.input); return parsed.success ? undefined : z.prettifyError(parsed.error) } }) },
  getDocumentation: { description: "Read task guidance and tested PDF recipes. Omit topic for the index.", inputSchema: z.strictObject({
  topic: z.union([z.enum(["build_pdf", "build_pdf.templates", "build_pdf.forms", "build_pdf.assets", "build_pdf.graphics", "build_pdf.shaders", "build_pdf.troubleshooting", "fields", "inspection"]), z.enum(["build_pdf.fonts"])]).optional(),
  query: z.string().optional(),
}).refine((input): input is z.infer<typeof Schemas.GetDocumentationInput> => Schemas.GetDocumentationInput.safeParse(input).success, { error: (issue) => { const parsed = Schemas.GetDocumentationInput.safeParse(issue.input); return parsed.success ? undefined : z.prettifyError(parsed.error) } }) },
  batchSetFieldValues: { description: "Set existing fields, addressed by ids from the field list, in one atomic undo step. If any update is rejected, nothing changes: a malformed update fails the call with bad_request:invalid_value, and one its field cannot take with bad_request:batch_validation_failed, whose details list each rejection with its field id, code and message. Text is set at once, never typed. Returns no data.", inputSchema: Schemas.BatchSetFieldValuesInput },
  createAnnotation: { description: "Highlight or redact areas of a page. A redaction can be undone or deleted in the editor until the PDF is generated; the generated PDF no longer holds what it covers. The original document kept by the portal still does: only the PDF downloaded or submitted is redacted. Redacting requires the Redaction setting of the portal. Returns the id of the created annotation.", inputSchema: z.strictObject({
  page: z.number().int().describe("1-based page to mark, at its current position."),
  rects: z.array(z.strictObject({
  x: z.number().describe("Left edge, in PDF points."),
  y: z.number().describe("Bottom edge, in PDF points, going up."),
  width: z.number().describe("Width, in PDF points."),
  height: z.number().describe("Height, in PDF points."),
})).describe("The areas to mark, one per line of text, from 1 to 1000: those of every match of a page can go in one call. In the coordinates of the PDF itself: from the bottom left of the page before any crop or rotation. Rotating a page does not change them. A REDACTION removes the letters whose middle it covers, so cover the whole height of the text. An area outside the page is refused, and so is a REDACTION under 1 point wide or high."),
  type: z.union([z.literal("HIGHLIGHT"), z.literal("REDACTION")]),
  color: z.union([z.string(), z.string()]).optional(),
  opacity: z.number().describe("From 0.05 and under 1. Defaults to the strongest that keeps black text easy to read. One that would hide black text is refused, alone or over the highlights already there.").optional(),
}).refine((input): input is z.infer<typeof Schemas.CreateAnnotationInput> => Schemas.CreateAnnotationInput.safeParse(input).success, { error: (issue) => { const parsed = Schemas.CreateAnnotationInput.safeParse(issue.input); return parsed.success ? undefined : z.prettifyError(parsed.error) } }) },
  createField: { description: "Create a new overlay field on a page. Returns the id of the created field.", inputSchema: Schemas.CreateFieldInput },
  deleteAnnotations: { description: "Delete highlights and redactions by id. What a deleted redaction covered shows again. Returns the number of annotations deleted. Destructive.", inputSchema: Schemas.DeleteAnnotationsInput },
  deleteFields: { description: "Delete overlay fields: the ones listed, every one on a page, or every one in the document. Returns the number of fields deleted. Destructive.", inputSchema: Schemas.DeleteFieldsInput },
  deletePages: { description: "Delete pages from the document (it cannot delete every visible page). Returns no data. Destructive.", inputSchema: Schemas.DeletePagesInput },
  detectFields: { description: "Automatically detect fillable fields in the loaded document and add them as editable fields. Returns the number of fields detected.", inputSchema: Schemas.DetectFieldsInput },
  download: { description: "Generate and download the current document as a PDF. Refused with bad_request:event_not_allowed when downloading is turned off for the portal, or for a document opened to be submitted (submitting it with a copy saves one instead). Returns no data.", inputSchema: Schemas.DownloadInput },
  findText: { description: "Find text on the pages and where it is, to highlight or redact it. Returns each match with its page, its text and its rects, one per line or per letter of a slanted word, to pass to the annotation creation as they are, those of every match of a page in one call. In text written from the right (Arabic, Hebrew), the rects cover the whole run of text the words are in. Only the text of the PDF is searched: not the values of its fields, not scanned pages, pictures, comments or stamps, and nothing that a redaction, or a field background that redacts, covers even in part. So no match does not prove that the document does not hold the words. A search with thousands of matches, or through a very long document, is answered in parts: as long as the answer names a next page, search again from that page, or the words of the pages after it are missed. Start again when pages are moved or deleted in between. After an unexpected error, search from the page after the first one asked for, which can be the cause. Also returns the numbers of the unread pages, which may hold the words all the same: look at them before telling that every one was found.", inputSchema: Schemas.FindTextInput },
  focusField: { description: "Scroll an existing field into view and focus it, addressed by its id from the field list. Returns a hint describing the user action expected next.", inputSchema: Schemas.FocusFieldInput },
  getAnnotatedPage: { description: "Render a page as a PNG with every field outlined and numbered, so a vision model can see which field sits where on the printed form (placement only: read values from the field list). Highlights and redactions are drawn into the page, without a number. Returns the page, the PNG as a data URL, its width and height in pixels, and badges mapping each number drawn on the image to a field id; as a WebMCP tool the PNG arrives as an image block and the rest as a text block.", inputSchema: Schemas.GetAnnotatedPageInput },
  getAnnotations: { description: "List the highlights and redactions made in the editor, their rects in the coordinates of the annotation creation. Only a highlight has an opacity. Annotations that came with the PDF, and marks on deleted pages, are not listed. More types will come, with other properties in place of rects: check the type first, and skip one you do not know.", inputSchema: Schemas.GetAnnotationsInput },
  getDocumentContent: { description: "Extract the document's content page by page as Markdown, or as plain text when optical recognition is forced. Use it to read what the document says. Returns the document name and each page's content.", inputSchema: Schemas.GetDocumentContentInput },
  getFields: { description: "List every fillable field in the loaded document, including native dropdown and radio AcroFields. Each field reports its id, name, type, page, current value, text style (segments), whether it can be styled (styleable), and the options its value must be one of, if any. A field under a redaction has a null value and no text style, whatever it holds, and so have the other options of its choice, or the other copies of its text. Call this first to discover field ids before reading or setting values. To SEE where each field sits on the printed page, render the annotated page. Returns the field list.", inputSchema: Schemas.GetFieldsInput },
  goTo: { description: "Scroll the editor to a page. Returns no data.", inputSchema: Schemas.GoToInput },
  movePage: { description: "Move a page to another position, reordering the document. Returns no data. Destructive.", inputSchema: Schemas.MovePageInput },
  rotatePage: { description: "Rotate a page 90 degrees clockwise. Returns no data. Destructive.", inputSchema: Schemas.RotatePageInput },
  selectTool: { description: "Activate a field-placement tool in the editor toolbar so the user can draw that field type, or pass null to clear the active tool. Returns no data.", inputSchema: Schemas.SelectToolInput },
  setFieldValue: { description: "Set or clear (null) one existing field, addressed by its id from the field list. Text is typed out unless animate is false. Returns no data.", inputSchema: Schemas.SetFieldValueInput },
  submit: { description: "Submit the completed document through the editor's finalization flow. This is irreversible. Fails with bad_request:missing_required_fields when required fields are unfilled. Returns no data.", inputSchema: Schemas.SubmitInput },
} as const

export type SimplePDFToolName = keyof typeof TOOL_DEFINITIONS
