// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.
// Zero runtime dependencies: the zero-dep root imports only from this module and bridge-vocabulary.ts.
import type { METHOD_NAMES } from './bridge-vocabulary.js'

export const LOCALES = ["fr", "en", "it", "de", "pt", "es", "ja", "nl"] as const
export type Locale = (typeof LOCALES)[number]

export const EDITOR_ERROR_CODES = ["bad_request:annotation_not_found", "bad_request:batch_validation_failed", "bad_request:download_blocked", "bad_request:editor_not_ready", "bad_request:event_not_allowed", "bad_request:failed_to_load_document", "bad_request:field_not_found", "bad_request:invalid_dimensions", "bad_request:invalid_event_type", "bad_request:invalid_field_ids", "bad_request:invalid_field_type", "bad_request:invalid_page", "bad_request:invalid_signature_url", "bad_request:invalid_tool", "bad_request:invalid_value", "bad_request:missing_required_fields", "bad_request:no_document_loaded", "bad_request:page_not_found", "bad_request:page_out_of_range", "bad_request:plan_upgrade_required", "bad_request:read_only", "bad_request:signup_required", "conflict:editor_modified", "conflict:inspection_state_changed", "conflict:unmanaged_document", "forbidden:editing_not_allowed", "forbidden:origin_not_whitelisted", "forbidden:recipient_link_used", "forbidden:redaction_not_allowed", "forbidden:whitelist_required", "not_found:job", "not_found:job_expired", "resource:session_limit", "unexpected:internal_error"] as const
export type EditorErrorCode = (typeof EDITOR_ERROR_CODES)[number]

export const FIELD_TYPES = ["TEXT", "SIGNATURE", "PICTURE", "CHECKBOX", "COMB_TEXT", "DROPDOWN", "RADIO"] as const
export type FieldType = (typeof FIELD_TYPES)[number]

export const OVERLAY_TOOL_TYPES = ["TEXT", "SIGNATURE", "PICTURE", "CHECKBOX", "COMB_TEXT"] as const
export type OverlayToolType = (typeof OVERLAY_TOOL_TYPES)[number]

export const EXTRACTION_MODES = ["auto", "ocr"] as const
export type ExtractionMode = (typeof EXTRACTION_MODES)[number]

export type BuildPdfInput = { action: "build"; code: string; fonts?: Array<{ family: string; weight?: number; style?: "normal" | "italic" }>; name?: string; assets?: Array<{ path: string; dataUrl: string } | { path: string; shader: { code: string; width: number; height: number; textures?: string[] } }> } | { action: "status"; jobId: string } | { action: "cancel"; jobId: string }
export type BuildPdfArgument = { action: "build"; code: string; fonts?: Array<{ family: string; weight?: number | undefined; style?: "normal" | "italic" | undefined }> | undefined; name?: string | undefined; assets?: Array<{ path: string; dataUrl: string } | { path: string; shader: { code: string; width: number; height: number; textures?: string[] | undefined } }> | undefined } | { action: "status"; jobId: string } | { action: "cancel"; jobId: string }
export type BuildPdfOutput = { jobId: string; status: "running" } | { jobId: string; status: "succeeded"; pageCount: number; warnings: Array<{ severity: "warning"; code: "typst" | "shader" | "unsupported_dependency"; message: string; file?: string; line?: number; column?: number }>; lint?: { coverage: "complete"; findings: Array<{ page: number; hint: string; rule: "widget_overlap"; severity: "error"; fieldBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; otherFieldBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "text_overlap"; severity: "error"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; otherTextBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "text_field_overlap"; severity: "error"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; fieldBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "text_clipped"; severity: "error"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; overflowPt: { left?: number; top?: number; right?: number; bottom?: number } } | { page: number; hint: string; rule: "field_misalignment" | "uneven_spacing" | "field_too_small"; severity: "warning"; fieldBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "orphan_heading" | "page_overflow"; severity: "warning"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "low_contrast"; severity: "warning"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; foreground: string; background: string; ratio: number; minimum: 4.5 | 3; suggestion: { foreground: string; ratio: number } | { background: string; ratio: number } } | { page: number; hint: string; rule: "blank_page"; severity: "warning" }>; omittedFindingCount?: number } | { coverage: "partial"; findings: Array<{ page: number; hint: string; rule: "widget_overlap"; severity: "error"; fieldBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; otherFieldBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "text_overlap"; severity: "error"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; otherTextBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "text_field_overlap"; severity: "error"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; fieldBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "text_clipped"; severity: "error"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; overflowPt: { left?: number; top?: number; right?: number; bottom?: number } } | { page: number; hint: string; rule: "field_misalignment" | "uneven_spacing" | "field_too_small"; severity: "warning"; fieldBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "orphan_heading" | "page_overflow"; severity: "warning"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } } | { page: number; hint: string; rule: "low_contrast"; severity: "warning"; textBox: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } }; foreground: string; background: string; ratio: number; minimum: 4.5 | 3; suggestion: { foreground: string; ratio: number } | { background: string; ratio: number } } | { page: number; hint: string; rule: "blank_page"; severity: "warning" }>; omittedFindingCount?: number; skipped: Array<{ rule: "widget_overlap" | "text_overlap" | "text_field_overlap" | "text_clipped" | "field_misalignment" | "uneven_spacing" | "field_too_small" | "orphan_heading" | "page_overflow" | "low_contrast" | "blank_page"; reason: "work_limit" | "unsupported_layout"; pages: number[] } | { rule: "low_contrast"; reason: "unknown_color"; pages: number[]; example?: { x: number; y: number; width: number; height: number; regionMarker?: { line: number; column: number; instance: number } } }> } | { coverage: "unavailable"; reason: "work_limit" | "time_limit" | "internal_error" }; preview: { success: true; data: { page: number; imageDataUrl: string; imageWidth: number; imageHeight: number; badges: Record<string, string> } } | { success: false; error: { code: "bad_request:no_document_loaded" | "bad_request:invalid_page" | "bad_request:page_out_of_range" | "bad_request:editor_not_ready" | "bad_request:event_not_allowed" | "bad_request:plan_upgrade_required" | "bad_request:signup_required" | "forbidden:origin_not_whitelisted" | "forbidden:whitelist_required" | "conflict:inspection_state_changed" | "unexpected:internal_error"; message: string } } } | { jobId: string; status: "failed"; error: { code: "unsupported_dependency" | "font_unavailable" | "engine_initialization_failed" | "compile_error" | "compile_timeout" | "job_timeout" | "resource_limit" | "invalid_pdf" | "editor_load_failed" | "editor_conflict" | "worker_crashed" | "internal_error"; message: string; retryable: boolean; diagnostics: Array<{ severity: "error" | "warning"; code: "typst" | "shader" | "unsupported_dependency"; message: string; file?: string; line?: number; column?: number }> } } | { jobId: string; status: "cancelled" } | { jobId: string; status: "superseded" }
export type GetDocumentationInput = { topic?: "build_pdf" | "build_pdf.templates" | "build_pdf.forms" | "build_pdf.assets" | "build_pdf.graphics" | "build_pdf.shaders" | "build_pdf.troubleshooting" | "fields" | "inspection" } | { topic: "build_pdf.fonts"; query?: string }
export type GetDocumentationArgument = { topic?: "build_pdf" | "build_pdf.templates" | "build_pdf.forms" | "build_pdf.assets" | "build_pdf.graphics" | "build_pdf.shaders" | "build_pdf.troubleshooting" | "fields" | "inspection" | undefined } | { topic: "build_pdf.fonts"; query?: string | undefined }
export type GetDocumentationOutput = { kind: "index"; topics: Array<{ topic: "build_pdf" | "build_pdf.templates" | "build_pdf.forms" | "build_pdf.assets" | "build_pdf.fonts" | "build_pdf.graphics" | "build_pdf.shaders" | "build_pdf.troubleshooting" | "fields" | "inspection"; description: string }> } | { kind: "topic"; markdown: string }
export type BatchSetFieldValuesInput = { updates: Array<{ fieldId: string; segments?: Array<{ text: string; bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; color?: string | null }> | null; value: string | null }> }
export type BatchSetFieldValuesArgument = { updates: Array<{ fieldId: string; segments?: Array<{ text: string; bold?: boolean | undefined; italic?: boolean | undefined; underline?: boolean | undefined; strikethrough?: boolean | undefined; color?: string | null | undefined }> | null | undefined; value: string | null }> }
export type BatchSetFieldValuesOutput = null
export type CreateAnnotationInput = { page: number; rects: Array<{ x: number; y: number; width: number; height: number }>; type: "HIGHLIGHT"; color?: string; opacity?: number } | { page: number; rects: Array<{ x: number; y: number; width: number; height: number }>; type: "REDACTION"; color?: string }
export type CreateAnnotationArgument = { page: number; rects: Array<{ x: number; y: number; width: number; height: number }>; type: "HIGHLIGHT"; color?: string | undefined; opacity?: number | undefined } | { page: number; rects: Array<{ x: number; y: number; width: number; height: number }>; type: "REDACTION"; color?: string | undefined }
export type CreateAnnotationOutput = { annotationId: string }
export type CreateFieldInput = { type: OverlayToolType; x: number; y: number; width: number; height: number; page: number; value?: string; segments?: Array<{ text: string; bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; color?: string | null }> | null }
export type CreateFieldArgument = { type: OverlayToolType; x: number; y: number; width: number; height: number; page: number; value?: string | undefined; segments?: Array<{ text: string; bold?: boolean | undefined; italic?: boolean | undefined; underline?: boolean | undefined; strikethrough?: boolean | undefined; color?: string | null | undefined }> | null | undefined }
export type CreateFieldOutput = { fieldId: string }
export type DeleteAnnotationsInput = { annotationIds: string[] }
export type DeleteAnnotationsArgument = { annotationIds: string[] }
export type DeleteAnnotationsOutput = { deletedCount: number }
export type DeleteFieldsInput = { fieldIds?: string[]; page?: number }
export type DeleteFieldsArgument = { fieldIds?: string[] | undefined; page?: number | undefined }
export type DeleteFieldsOutput = { deletedCount: number }
export type DeletePagesInput = { pages: number[] }
export type DeletePagesArgument = { pages: number[] }
export type DeletePagesOutput = null
export type DetectFieldsInput = Record<string, never>
export type DetectFieldsArgument = Record<string, never>
export type DetectFieldsOutput = { detectedCount: number }
export type DownloadInput = Record<string, never>
export type DownloadArgument = Record<string, never>
export type DownloadOutput = null
export type FindTextInput = { query: string; page?: number; fromPage?: number }
export type FindTextArgument = { query: string; page?: number | undefined; fromPage?: number | undefined }
export type FindTextOutput = { matches: Array<{ page: number; text: string; rects: Array<{ x: number; y: number; width: number; height: number }> }>; nextPage: number | null; unreadPages: number[] }
export type FocusFieldInput = { fieldId: string }
export type FocusFieldArgument = { fieldId: string }
export type FocusFieldOutput = { hint: { type: "user_action_expected"; message: string } }
export type GetAnnotatedPageInput = { page: number }
export type GetAnnotatedPageArgument = { page: number }
export type GetAnnotatedPageOutput = { page: number; imageDataUrl: string; imageWidth: number; imageHeight: number; badges: Record<string, string> }
export type GetAnnotationsInput = Record<string, never>
export type GetAnnotationsArgument = Record<string, never>
export type GetAnnotationsOutput = { annotations: Array<{ annotationId: string; page: number; rects: Array<{ x: number; y: number; width: number; height: number }>; color: string; type: "HIGHLIGHT"; opacity: number } | { annotationId: string; page: number; rects: Array<{ x: number; y: number; width: number; height: number }>; color: string; type: "REDACTION" }> }
export type GetDocumentContentInput = { extractionMode?: ExtractionMode }
export type GetDocumentContentArgument = { extractionMode?: ExtractionMode | undefined }
export type GetDocumentContentOutput = { name: string; pages: Array<{ page: number; content: string }> }
export type GetFieldsInput = Record<string, never>
export type GetFieldsArgument = Record<string, never>
export type GetFieldsOutput = { fields: Array<{ fieldId: string; name: string | null; type: FieldType; page: number; value: string | null; segments: Array<{ text: string; bold: boolean; italic: boolean; underline: boolean; strikethrough: boolean; color: string | null }> | null; styleable: boolean; options: string[] | null }> }
export type GoToInput = { page: number }
export type GoToArgument = { page: number }
export type GoToOutput = null
export type LoadDocumentInput = { dataUrl: string; name?: string; page?: number }
export type LoadDocumentArgument = { dataUrl: string; name?: string | undefined; page?: number | undefined }
export type LoadDocumentOutput = null
export type MovePageInput = { fromPage: number; toPage: number }
export type MovePageArgument = { fromPage: number; toPage: number }
export type MovePageOutput = null
export type RotatePageInput = { page: number }
export type RotatePageArgument = { page: number }
export type RotatePageOutput = null
export type SelectToolInput = { tool: OverlayToolType | null }
export type SelectToolArgument = { tool: OverlayToolType | null }
export type SelectToolOutput = null
export type SetFieldValueInput = { animate?: boolean; fieldId: string; value: string | null; segments?: Array<{ text: string; bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; color?: string | null }> | null }
export type SetFieldValueArgument = { animate?: boolean | undefined; fieldId: string; value: string | null; segments?: Array<{ text: string; bold?: boolean | undefined; italic?: boolean | undefined; underline?: boolean | undefined; strikethrough?: boolean | undefined; color?: string | null | undefined }> | null | undefined }
export type SetFieldValueOutput = null
export type SubmitInput = { downloadCopy: boolean }
export type SubmitArgument = { downloadCopy: boolean }
export type SubmitOutput = null

export type DocumentContentResult = GetDocumentContentOutput
export type DocumentContentPage = GetDocumentContentOutput['pages'][number]

export type BatchValidationFailedDetails = { failures: Array<{ fieldId: string; code: "bad_request:field_not_found" | "bad_request:invalid_signature_url" | "bad_request:invalid_value" | "bad_request:read_only"; message: string }> }
export type MissingRequiredFieldsDetails = { unfilledRequiredFieldsCount: number }
export type EditorErrorDetailsByCode = {
  'bad_request:batch_validation_failed': BatchValidationFailedDetails
  'bad_request:missing_required_fields': MissingRequiredFieldsDetails
}

export type EditorReadyPayload = Record<string, never>
export type DocumentLoadedPayload = { document_id: string }
export type PageFocusedPayload = { previous_page: number | null; current_page: number; total_pages: number }
export type SubmissionSentPayload = { document_id: string; submission_id: string }

export const OPERATIONS = [
  {
    request_type: "BUILD_PDF",
    wire_type: "BUILD_PDF",
    method: "buildPdf",
    description: "Build and display a Typst PDF. Poll pending jobs. Check the first-page preview and lint (pages start at 1, points from top left). Even complete scans can omit findings. No pagination or higher limit. Fix visible issues and rebuild. Check skipped areas. Missing lint means unchecked. Edits block rebuilds. No sharing.",
    error_codes: ["conflict:editor_modified", "conflict:unmanaged_document", "not_found:job", "not_found:job_expired", "resource:session_limit", "bad_request:invalid_value", "forbidden:editing_not_allowed"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* BuildPdf */,
  {
    request_type: "GET_DOCUMENTATION",
    wire_type: "GET_DOCUMENTATION",
    method: "getDocumentation",
    description: "Read task guidance and tested PDF recipes. Omit topic for the index.",
    error_codes: ["bad_request:invalid_value"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* GetDocumentation */,
  {
    request_type: "BATCH_SET_FIELD_VALUES",
    wire_type: "BATCH_SET_FIELD_VALUES",
    method: "batchSetFieldValues",
    description: "Set existing fields, addressed by ids from the field list, in one atomic undo step. If any update is rejected, nothing changes: a malformed update fails the call with bad_request:invalid_value, and one its field cannot take with bad_request:batch_validation_failed, whose details list each rejection with its field id, code and message. Text is set at once, never typed. Returns no data.",
    error_codes: ["forbidden:editing_not_allowed", "bad_request:batch_validation_failed", "bad_request:invalid_value", "bad_request:no_document_loaded"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* BatchSetFieldValues */,
  {
    request_type: "CREATE_ANNOTATION",
    wire_type: "CREATE_ANNOTATION",
    method: "createAnnotation",
    description: "Highlight or redact areas of a page. A redaction can be undone or deleted in the editor until the PDF is generated; the generated PDF no longer holds what it covers. The original document kept by the portal still does: only the PDF downloaded or submitted is redacted. Redacting requires the Redaction setting of the portal. Returns the id of the created annotation.",
    error_codes: ["forbidden:editing_not_allowed", "forbidden:redaction_not_allowed", "bad_request:no_document_loaded", "bad_request:invalid_page", "bad_request:invalid_value", "bad_request:page_out_of_range", "bad_request:page_not_found"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* CreateAnnotation */,
  {
    request_type: "CREATE_FIELD",
    wire_type: "CREATE_FIELD",
    method: "createField",
    description: "Create a new overlay field on a page. Returns the id of the created field.",
    error_codes: ["forbidden:editing_not_allowed", "bad_request:no_document_loaded", "bad_request:invalid_page", "bad_request:invalid_dimensions", "bad_request:invalid_value", "bad_request:page_out_of_range", "bad_request:page_not_found", "bad_request:invalid_field_type", "bad_request:invalid_signature_url"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* CreateField */,
  {
    request_type: "DELETE_ANNOTATIONS",
    wire_type: "DELETE_ANNOTATIONS",
    method: "deleteAnnotations",
    description: "Delete highlights and redactions by id. What a deleted redaction covered shows again. Returns the number of annotations deleted. Destructive.",
    error_codes: ["forbidden:editing_not_allowed", "bad_request:no_document_loaded", "bad_request:annotation_not_found", "bad_request:invalid_value"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* DeleteAnnotations */,
  {
    request_type: "DELETE_FIELDS",
    wire_type: "DELETE_FIELDS",
    method: "deleteFields",
    description: "Delete overlay fields: the ones listed, every one on a page, or every one in the document. Returns the number of fields deleted. Destructive.",
    error_codes: ["forbidden:editing_not_allowed", "bad_request:no_document_loaded", "bad_request:invalid_value", "bad_request:invalid_field_ids", "bad_request:invalid_page", "bad_request:page_out_of_range", "bad_request:page_not_found"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* DeleteFields */,
  {
    request_type: "DELETE_PAGES",
    wire_type: "DELETE_PAGES",
    method: "deletePages",
    description: "Delete pages from the document (it cannot delete every visible page). Returns no data. Destructive.",
    error_codes: ["forbidden:editing_not_allowed", "bad_request:invalid_page", "bad_request:page_out_of_range", "bad_request:no_document_loaded", "bad_request:page_not_found"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* DeletePages */,
  {
    request_type: "DETECT_FIELDS",
    wire_type: "DETECT_FIELDS",
    method: "detectFields",
    description: "Automatically detect fillable fields in the loaded document and add them as editable fields. Returns the number of fields detected.",
    error_codes: ["forbidden:editing_not_allowed", "bad_request:no_document_loaded"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* DetectFields */,
  {
    request_type: "DOWNLOAD",
    wire_type: "DOWNLOAD",
    method: "download",
    description: "Generate and download the current document as a PDF. Refused with bad_request:event_not_allowed when downloading is turned off for the portal, or for a document opened to be submitted (submitting it with a copy saves one instead). Returns no data.",
    error_codes: ["bad_request:no_document_loaded", "bad_request:missing_required_fields", "bad_request:download_blocked"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* Download */,
  {
    request_type: "FIND_TEXT",
    wire_type: "FIND_TEXT",
    method: "findText",
    description: "Find text on the pages and where it is, to highlight or redact it. Returns each match with its page, its text and its rects, one per line, or per letter of a slanted word (at times with the one beside it), to pass as they are to the annotation creation, up to 1000 of one page a call. In text written from the right (Arabic, Hebrew), the rects cover the whole run of text the words are in. Only the text of the PDF is searched: not the values of its fields, not scanned pages, pictures, comments or stamps, and nothing that a redaction, or a field background that redacts, covers even in part. So no match does not prove the words are not there. A search with thousands of matches, or through a very long document, is answered in parts: as long as the answer names a next page, search again from that page, or the words of the pages after it are missed. Start again when pages are moved or deleted in between. After an unexpected error, search from the page after the first one asked for, which can be the cause. Also returns the numbers of the unread pages, which may hold the words all the same: look at them before telling that every one was found.",
    error_codes: ["bad_request:no_document_loaded", "bad_request:invalid_page", "bad_request:invalid_value", "bad_request:page_out_of_range"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* FindText */,
  {
    request_type: "FOCUS_FIELD",
    wire_type: "FOCUS_FIELD",
    method: "focusField",
    description: "Scroll an existing field into view and focus it, addressed by its id from the field list. Returns a hint describing the user action expected next.",
    error_codes: ["bad_request:invalid_value", "bad_request:no_document_loaded", "bad_request:field_not_found"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* FocusField */,
  {
    request_type: "GET_ANNOTATED_PAGE",
    wire_type: "GET_ANNOTATED_PAGE",
    method: "getAnnotatedPage",
    description: "Render a page as a PNG with every field outlined and numbered, so a vision model can see which field sits where on the printed form (placement only: read values from the field list). Highlights and redactions are drawn into the page, without a number. Returns the page, the PNG as a data URL, its width and height in pixels, and badges mapping each number drawn on the image to a field id; as a WebMCP tool the PNG arrives as an image block and the rest as a text block.",
    error_codes: ["bad_request:no_document_loaded", "bad_request:invalid_page", "bad_request:page_out_of_range"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* GetAnnotatedPage */,
  {
    request_type: "GET_ANNOTATIONS",
    wire_type: "GET_ANNOTATIONS",
    method: "getAnnotations",
    description: "List the highlights and redactions made in the editor, their rects in the coordinates of the annotation creation. Only a highlight has an opacity. Annotations that came with the PDF, and marks on deleted pages, are not listed. More types will come, with other properties in place of rects: check the type first, and skip one you do not know.",
    error_codes: ["bad_request:invalid_value", "bad_request:no_document_loaded"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* GetAnnotations */,
  {
    request_type: "GET_DOCUMENT_CONTENT",
    wire_type: "GET_DOCUMENT_CONTENT",
    method: "getDocumentContent",
    description: "Extract the document's content page by page as Markdown, or as plain text when optical recognition is forced. Use it to read what the document says. Returns the document name and each page's content.",
    error_codes: ["bad_request:invalid_value", "bad_request:no_document_loaded"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* GetDocumentContent */,
  {
    request_type: "GET_FIELDS",
    wire_type: "GET_FIELDS",
    method: "getFields",
    description: "List every fillable field in the loaded document, including native dropdown and radio AcroFields. Each field reports its id, name, type, page, current value, text style (segments), whether it can be styled (styleable), and the options its value must be one of, if any. A field under a redaction has a null value and no text style, whatever it holds, and so have the other options of its choice, or the other copies of its text. Call this first to discover field ids before reading or setting values. To SEE where each field sits on the printed page, render the annotated page. Returns the field list.",
    error_codes: ["bad_request:no_document_loaded"] as const,
    is_agentic_tool: true,
    has_output: true,
  } /* GetFields */,
  {
    request_type: "GO_TO",
    wire_type: "GO_TO",
    method: "goTo",
    description: "Scroll the editor to a page. Returns no data.",
    error_codes: ["bad_request:no_document_loaded", "bad_request:invalid_page", "bad_request:page_out_of_range"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* GoTo */,
  {
    request_type: "LOAD_DOCUMENT",
    wire_type: "LOAD_DOCUMENT",
    method: "loadDocument",
    description: "Replace the document in the editor with one supplied as a base64 data URL or an http(s) URL the editor fetches. Destructive: the current document and every edit in it are discarded. Replies once the document and its fields are ready, so the next operation can act on it, and DOCUMENT_LOADED follows the reply; the URL already open is left as is and answers once it settles; a document that cannot be loaded or prepared answers bad_request:failed_to_load_document. Returns no data.",
    error_codes: ["bad_request:failed_to_load_document", "bad_request:invalid_value", "bad_request:invalid_page"] as const,
    is_agentic_tool: false,
    has_output: false,
  } /* LoadDocument */,
  {
    request_type: "MOVE_PAGE",
    wire_type: "MOVE_PAGE",
    method: "movePage",
    description: "Move a page to another position, reordering the document. Returns no data. Destructive.",
    error_codes: ["forbidden:editing_not_allowed", "bad_request:invalid_page", "bad_request:page_out_of_range", "bad_request:no_document_loaded", "bad_request:page_not_found"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* MovePage */,
  {
    request_type: "ROTATE_PAGE",
    wire_type: "ROTATE_PAGE",
    method: "rotatePage",
    description: "Rotate a page 90 degrees clockwise. Returns no data. Destructive.",
    error_codes: ["forbidden:editing_not_allowed", "bad_request:invalid_page", "bad_request:page_out_of_range", "bad_request:no_document_loaded", "bad_request:page_not_found"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* RotatePage */,
  {
    request_type: "SELECT_TOOL",
    wire_type: "SELECT_TOOL",
    method: "selectTool",
    description: "Activate a field-placement tool in the editor toolbar so the user can draw that field type, or pass null to clear the active tool. Returns no data.",
    error_codes: ["bad_request:no_document_loaded", "bad_request:invalid_tool"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* SelectTool */,
  {
    request_type: "SET_FIELD_VALUE",
    wire_type: "SET_FIELD_VALUE",
    method: "setFieldValue",
    description: "Set or clear (null) one existing field, addressed by its id from the field list. Text is typed out unless animate is false. Returns no data.",
    error_codes: ["bad_request:field_not_found", "bad_request:invalid_signature_url", "bad_request:invalid_value", "bad_request:read_only", "forbidden:editing_not_allowed", "bad_request:no_document_loaded"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* SetFieldValue */,
  {
    request_type: "SUBMIT",
    wire_type: "SUBMIT",
    method: "submit",
    description: "Submit the completed document through the editor's finalization flow. This is irreversible. Fails with bad_request:missing_required_fields when required fields are unfilled. Returns no data.",
    error_codes: ["bad_request:no_document_loaded", "bad_request:invalid_value", "bad_request:missing_required_fields", "forbidden:recipient_link_used"] as const,
    is_agentic_tool: true,
    has_output: false,
  } /* Submit */,
] as const

export type WireType = (typeof OPERATIONS)[number]["wire_type"]
export type RequestType = (typeof OPERATIONS)[number]["request_type"]
export type MethodName = (typeof METHOD_NAMES)[number]

export const OUTBOUND_EVENTS = [
  { event_type: "EDITOR_READY", description: "Pushed once when the editor iframe boots in loading-placeholder mode (the loadingPlaceholder=true iframe query flag, which @simplepdf/embed sets while it waits to post LOAD_DOCUMENT) and accepts operations; before it, LOAD_DOCUMENT fails with bad_request:editor_not_ready and document-dependent operations with bad_request:no_document_loaded; PDF building and documentation are available in an empty editor. An iframe opened with a document instead goes straight to DOCUMENT_LOADED. It is not replayed: a listener attached after boot never receives it, so treat bad_request:editor_not_ready as \"retry shortly\" rather than waiting for this event." },
  { event_type: "DOCUMENT_LOADED", description: "Pushed exactly once per loaded document, when the document and its fields are ready; the payload carries the document_id. It follows the LOAD_DOCUMENT reply, which is itself sent once the document is ready, so a request sent after that reply acts on the new document; before any document, document-dependent operations fail with bad_request:no_document_loaded; PDF building and documentation are available in an empty editor, and until it fires for a document the page opened itself GET_FIELDS may report an incomplete field list. On a blank editor it fires once a document is loaded, by LOAD_DOCUMENT or by the user." },
  { event_type: "PAGE_FOCUSED", description: "Pushed when the focused page changes (the user scrolls to a new page, or a GO_TO completes). The payload reports the current page." },
  { event_type: "SUBMISSION_SENT", description: "Pushed after a SUBMIT completes successfully. This is how you confirm a submission landed: the SUBMIT operation itself resolves with data: null, so listen for this event to get the resulting document_id and submission_id." },
] as const
export type OutboundEventType = (typeof OUTBOUND_EVENTS)[number]["event_type"]
