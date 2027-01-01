# @simplepdf/embed

Embed and programmatically drive the [SimplePDF](https://simplepdf.com) editor over its iframe / `postMessage` bridge, from any framework, with zero runtime dependencies.

> Using React? Use [`@simplepdf/react-embed-pdf`](../react): `<EmbedPDF>` + `useEmbed` (+ the agentic `tools`), built on this core.

## Install

```bash
npm install @simplepdf/embed
```

Zero runtime dependencies at the root. `zod` (4.6.7 or later) is an optional peer, needed by the `/schemas`, `/tools`, `/ai-sdk`, and `/tanstack-ai` subpaths. `/ai-sdk` produces values for the Vercel AI SDK without importing `ai` (bring your own); `/tanstack-ai` uses `@tanstack/ai`'s `toolDefinition` (also an optional peer, pulled only by that subpath).

See [Subpaths](#subpaths) for more details.

## Quick start

`createEmbed` builds the editor iframe and appends it to a container you provide:

```html
<div id="editor" style="height: 100vh"></div>
```

```ts
import { createEmbed } from '@simplepdf/embed'

const embed = createEmbed({
  target: '#editor', // a CSS selector, or the HTMLElement itself
  companyIdentifier: 'acme', // your <companyIdentifier>.simplepdf.com subdomain ('embed' = free editor)
  document: { url: 'https://example.com/form.pdf' },
})

embed.events.on('SUBMISSION_SENT', (data) => {
  console.log('submitted', data.document_id, data.submission_id)
})

const fields = await embed.actions.getFields()
if (fields.success) {
  fields.data.fields // typed FieldRecord[]
}
```

The handle has three groups: **`embed.actions`** (operations), **`embed.events`** (subscriptions), **`embed.lifecycle`** (teardown).

## Agentic / tool-calling

Drive the editor from an LLM. Tool names + inputs are the same camelCase as the SDK; the bridge lowers them to the wire, so the model generates exactly what `routeToolCall` (and React's `useEmbedTools`) dispatch.

```ts
// server (Vercel AI SDK): execute-less tool definitions
import { simplePDFToolDefinitions } from '@simplepdf/embed/ai-sdk'
streamText({ model, tools: simplePDFToolDefinitions() })

// browser: a bridge-bound executor for onToolCall
import { createSimplePDFExecutor } from '@simplepdf/embed/ai-sdk'
const execute = createSimplePDFExecutor({ embed })
```

`@simplepdf/embed/tools` exposes the same registry SDK-agnostically (`routeToolCall`, `isSimplePDFToolName`). In React, `@simplepdf/react-embed-pdf/ai-sdk`'s `useEmbedTools(embedRef)` is the same registry pre-bound to the live editor.

`deleteFields` without input deletes every field, so the tool rejects a key it does not know (`field_ids` for `fieldIds`) instead of ignoring it.

The registry includes `buildPdf` and `getDocumentation`, so a model can also design a new PDF, not only fill one. Mount an empty editor (no `document`) and ask, for example, "Design a one-page invoice for 48 nursing visits at $145": the model reads `getDocumentation({ topic: 'build_pdf' })` and calls `buildPdf({ action: 'build', code })`. Follow the [build status and preview steps](#actions) (poll a `running` job; a successful build carries a first-page preview, which can fail on its own, and a `lint` layout report any model can read) to let the model check the page before revising.

For TanStack AI, the same registry is exposed via `@simplepdf/embed/tanstack-ai`:

```ts
// server: execute-less definitions so the model is aware of the tools
import { simplePDFToolDefinitions } from '@simplepdf/embed/tanstack-ai'
chat({ adapter, messages, tools: simplePDFToolDefinitions() })

// browser: the same definitions bound to the live editor via .client()
import { createSimplePDFTools } from '@simplepdf/embed/tanstack-ai'
useChat({ connection, tools: createSimplePDFTools({ embed }) })
```

## WebMCP site tools

An agent running in the user's browser (ChatGPT's browser, Chrome with [WebMCP](https://webmachinelearning.github.io/webmcp/)) discovers tools on the page it is looking at, not inside iframes. `webMCP: { enabled: true }` registers the editor's operations on **your** page's model context (`document.modelContext`, or the older `navigator.modelContext`), forwarding each call to the editor over the bridge.

```ts
// keep the decision with the person: withhold submit, the page operations and
// loadDocument (an agent could otherwise swap the document), the recommended shape when
// the document can come from a third party (its text reaches the agent as untrusted
// content, and an agent holding `submit` acts on what it reads)
createEmbed({ target: '#editor', companyIdentifier: 'acme', document: { url: 'https://example.com/form.pdf' },
  webMCP: { enabled: true, exclude: ['submit', 'loadDocument', 'deletePages', 'movePage', 'rotatePage'] } })

// every operation, loadDocument included (the editor registers it on its own page too)
createEmbed({ target: '#editor', companyIdentifier: 'acme', document: { url: 'https://example.com/form.pdf' }, webMCP: { enabled: true } })
```

```tsx
<EmbedPDF mode="inline" companyIdentifier="acme" document={{ url: 'https://example.com/form.pdf' }} webMCP={{ enabled: true, exclude: ['submit'] }} />
```

- **Off by default.** `{ enabled: false }` and omitting the option are the same state.
- **The tools are the editor's own.** Each one is the record the editor publishes in its manifest (`https://simplepdf.com/embed/json`, `operations[].tool`) and registers on its own page: the published tool name, description, snake_case input schema and behavior hints (the readers carry the specification's `readOnlyHint` and `untrustedContentHint`; every other tool MCP's `destructiveHint`, and `simplepdf_embed_build_pdf` also `untrustedContentHint`; those that fetch an agent-supplied URL or requested Google Fonts `openWorldHint`). Every name carries the `simplepdf_embed_` prefix, so the tools stay apart from the host page's own. A page gets the same tools whether the editor is embedded or opened directly. `exclude` takes SDK method names.
- **Data path.** Every operation an agent can call runs in the browser, and nothing the agent reads (field values, extracted text, a page render) is computed server-side; it goes to the agent runtime the person attached, so treat that runtime as you would any other party that sees the filled document. Document storage is unchanged by this option: it follows your account's configuration exactly as it does without WebMCP (SimplePDF-managed storage, or your own S3, Azure Blob Storage or SharePoint), and `submit` sends the document through the same submission flow as a click on Submit.
- **Timing.** Tools register once the editor answers, or 30 s after mount if it has not; a call made before the editor answers waits for it (see Lifecycle). While no usable model context has been found, the page is probed again on each later lifecycle transition, so a context installed after `EDITOR_READY` is still picked up, and until one appears nothing is loaded (`webmcp.unavailable` is logged, with the reason).
- **Results.** The editor validates each call like any other request (its permission model applies at call time: editing, allowlisted origin, plan, so a tool your configuration refuses resolves with the matching error code). One check runs before that: `simplepdf_embed_delete_fields` refuses a key it does not know with `bad_request:invalid_input`, where an editor opened directly answers `bad_request:invalid_value`. A call resolves with an MCP tool result whose text is the editor's wire-shaped `{ success, data | error }` Result (`isError` on failure). A successful page render from `simplepdf_embed_build_pdf` or `simplepdf_embed_get_annotated_page` carries its PNG as an `image` content block and its metadata in the text block: the annotated page's field badges, or the build's job details with its `lint` report (an automatic build preview has no badges, and the report stays in the text block when the preview failed). A call the runtime aborted before it ran rejects and never reaches the editor; one aborted while it waits for the editor is never posted either, and resolves as an error.
- **The PDFs of the page.** `@simplepdf/embed/page-documents` lets an agent start from the page instead of an open editor. `findPageDocuments(document)` returns its PDFs (links, and PDFs shown in the page); among the first 50, those on the page's own site are checked with its server, without cookies, and left out when they are not a PDF. `registerPageTools` registers `simplepdf_embed_list_page_documents` and `simplepdf_embed_open_page_document` next to the editor's own tools, before any editor exists; you supply how a document, and an empty editor for `simplepdf_embed_build_pdf`, opens. [`@simplepdf/web-embed-pdf`](../web/README.md#in-browser-agents-webmcp) does this for you from a script tag.
- **One embed per page.** A model context is one per page and keyed by tool name: a second WebMCP-enabled embed registers only the names the first did not take, is reported for the rest (`webmcp.tool_already_registered`), and takes them when the first is disposed. `dispose()` unregisters everything.

## Subpaths

| Import | Purpose | Peer |
| --- | --- | --- |
| `@simplepdf/embed` | `createEmbed`, the `Embed` handle, the closed error model + `BridgeResult` types, `unwrap`, `NOOP_LOGGER` | none |
| `@simplepdf/embed/page-documents` | the PDFs of the host page and the WebMCP tools that list and open them | none |
| `@simplepdf/embed/protocol` | wire operation/event constants | none |
| `@simplepdf/embed/schemas` | zod schema for every operation input | `zod` |
| `@simplepdf/embed/tools` | SDK-agnostic agentic tool registry + `routeToolCall` + `isSimplePDFToolName` | `zod` |
| `@simplepdf/embed/ai-sdk` | `simplePDFToolDefinitions()` (server) + `createSimplePDFExecutor({ embed })` (browser) for the Vercel AI SDK | `zod` |
| `@simplepdf/embed/tanstack-ai` | `simplePDFToolDefinitions()` (server) + `createSimplePDFTools({ embed })` (browser) for TanStack AI | `zod` 4.6.7+, `@tanstack/ai` 1.13.1+ |

## Where the editor goes

One function. It does the right thing based on what `target` points at:

- **A container** (a `<div>`, etc.) → it **creates** the iframe inside it, builds the editor URL, loads your document, and `dispose()` removes the iframe. This is the common case.
- **An existing `<iframe>`** you rendered (already pointed at the editor) → it **attaches** to it: no DOM is created, and `dispose()` leaves your iframe in place. Use this when you must own the element (a custom framework render, SSR, a modal you control).

```ts
// Point at a container, we make the iframe:
createEmbed({ target: '#editor', companyIdentifier: 'acme', document: { url } })

// Point at your own iframe, we bridge to it:
// <iframe id="ed" src="https://acme.simplepdf.com/editor"></iframe>
createEmbed({ target: '#ed', companyIdentifier: 'acme' })
```

Either way you get the same typed `Embed` handle.

### Options

| Option | Type | Notes |
| --- | --- | --- |
| `target` | `string \| HTMLElement` | **required**: a container to fill, or an `<iframe>` to attach to |
| `companyIdentifier` | `string` | **required**: your `<companyIdentifier>.simplepdf.com` subdomain (`'embed'` is the free no-account editor) |
| `document` | `{ url } \| { dataUrl } \| { file }` | initial document (see below) |
| `baseDomain` | `string` | the editor's base domain (defaults to `simplepdf.com`) |
| `locale` | `Locale` | editor UI language |
| `context` | `object` | opaque data echoed back on submissions |
| `iframeAttrs` | `{ title, allow, sandbox, className, style }` | passthrough iframe attributes (container case only); `allow` defaults to `clipboard-read; clipboard-write; web-share` — a custom `allow` MUST keep `web-share` or the editor's iOS share-sheet download is silently denied; a custom `sandbox` MUST include `allow-downloads` (or the editor's Download button is silently blocked) and `allow-modals` (or the editor's "Print document" action is silently ignored) |
| `logger` | `BridgeLogger` | structured logs (ids + timing only, never payloads) |
| `fetchDocument` | `({ url, signal }) => Promise<Blob \| null>` | read a `{ url }` document your page cannot, before the `?open` fallback (see [Document source](#document-source)) |
| `webMCP` | `{ enabled: false } \| { enabled: true; exclude?: MethodName[] }` | register the editor operations as WebMCP tools on your page (see [WebMCP site tools](#webmcp-site-tools)); off by default |

## Document source

`document` takes exactly one source, plus optional `name` and `page`:

```ts
createEmbed({ target, companyIdentifier: 'acme', document: { url: 'https://…/form.pdf' } })
createEmbed({ target, companyIdentifier: 'acme', document: { dataUrl: 'data:application/pdf;base64,…' } })
createEmbed({ target, companyIdentifier: 'acme', document: { file: pdfFileOrBlob } })
```

- **`url`**: any `http(s)` URL. Without `fetchDocument` (below), fetched from your page first (50 MB cap); on CORS / size / network failure, or after 30 s without progress (no headers, or no new bytes), an iframe `createEmbed` created falls back to the editor's `?open` loader, so CORS-restricted public URLs still load (an existing `<iframe>` target is never re-navigated, so it gets no fallback: the failure is reported to your logger as `load_document_failed`). `user:pass@` credentials are allowed (they route via `?open`). A **SimplePDF documents URL** on your base-domain family (e.g. `https://acme.simplepdf.com/documents/<document_id>?link=<recipient_link_id>`) is navigated to directly, so the editor loads + prefills the stored document itself (your `context` is carried through). Without `name`, the document is named after the URL's file name, decoded (`My%20form.pdf` → `My form.pdf`).
- **`url` with `fetchDocument`**: for a file only your own code can read (through a browser extension's background, say), pass `fetchDocument`: `({ url, signal }) => Promise<Blob | null>`. For a file on another origin it is asked first, then your page; for one on your page's origin, your page first, and it is asked when your page is refused, or gets a web page or nothing in place of the file. `null`, a rejection, an empty file or one over 150 MB moves on to the next, and the `?open` loader comes last, only in an iframe `createEmbed` created. A SimplePDF documents URL never asks it.
  - Return `null` unless you have the file itself (check `response.ok`, and that it is not a sign-in page): what you return is opened as is, with no fallback. The name comes from `document.name` or the URL, never from a returned `File`.
  - Always settle: there is no timeout, and the editor shows its loading state until you do. `signal` aborts when the embed is disposed or another document is loaded in its place.
  - It is asked for whatever address `document.url` holds. When that address can come from someone else (a link on the page), and your code reads with more rights than the page, such as a person's login, check it first.
  - A rejection, or anything that is neither a `Blob` nor `null`, is reported to your logger as `fetch_document_failed`.
- **`file`**: a `File` (e.g. from `<input type="file">`) or any `Blob`. Converted for you, no `FileReader`; one that cannot be read is reported to your logger as `load_document_failed`.
- **`dataUrl`**: a `data:` URL string.

Calling `loadDocument` yourself (or an agent calling the `simplepdf_embed_load_document` WebMCP tool) while `createEmbed` is still fetching this document, or holding it for the editor, stops that load and its `?open` fallback, so it never replaces yours, even if your own load then fails (you hold that result). A SimplePDF documents URL, or a document the `?open` loader has already taken over, is loaded by the editor itself and is not stopped.

Misuse fails fast with the fix in the message: a `Blob` in `url` tells you to use `{ file }`, a data URL in `url` tells you to use `{ dataUrl }`, a string in `file` tells you to use `{ url }` / `{ dataUrl }`.

## Actions

Every call resolves to `BridgeResult<T>` = `{ success: true; data } | { success: false; error }`:

```ts
const r = await embed.actions.getFields()
if (r.success) r.data.fields // typed FieldRecord[]
else r.error.code // a closed BridgeErrorCode
```

`embed.actions.*`: method names + arguments are camelCase (the snake_case wire is generated + transformed for you; [`/embed/json`](https://simplepdf.com/embed/json) or `@simplepdf/embed/schemas` carry every field):

```ts
await embed.actions.getDocumentation({ topic: 'build_pdf' })
await embed.actions.buildPdf({ action: 'build', code: '= Hello' })
await embed.actions.loadDocument({ dataUrl, name, page })
await embed.actions.goTo({ page: 3 })
await embed.actions.selectTool({ tool: 'TEXT' }) // 'CHECKBOX' | 'SIGNATURE' | 'PICTURE' | 'COMB_TEXT' | null
await embed.actions.detectFields()
await embed.actions.setFieldValue({ fieldId, value })
await embed.actions.setFieldValue({ fieldId, value: 'Use the side door', segments: [{ text: 'Use the ' }, { text: 'side door', bold: true }] }) // styled, where the field is `styleable`
await embed.actions.deleteFields({ fieldIds }) // or { page }, or {} for all
await embed.actions.findText({ query: 'Jane Doe' }) // each match with its page and the rects to mark it with
await embed.actions.createAnnotation({ type: 'HIGHLIGHT', page: 1, rects: [{ x: 72, y: 700, width: 200, height: 16 }] }) // or 'REDACTION'
await embed.actions.getAnnotations()
await embed.actions.deleteAnnotations({ annotationIds })
await embed.actions.getDocumentContent({ extractionMode: 'auto' })
await embed.actions.submit({ downloadCopy: true })
await embed.actions.movePage({ fromPage: 2, toPage: 5 })
await embed.actions.deletePages({ pages: [3] })
await embed.actions.rotatePage({ page: 1 })
await embed.actions.download()
```

Full set: `batchSetFieldValues`, `buildPdf`, `createAnnotation`, `createField`, `deleteAnnotations`, `deleteFields`, `deletePages`, `detectFields`, `download`, `findText`, `focusField`, `getAnnotatedPage`, `getAnnotations`, `getDocumentation`, `getDocumentContent`, `getFields`, `goTo`, `loadDocument`, `movePage`, `rotatePage`, `selectTool`, `setFieldValue`, `submit`.

**Highlight and redact.** Find the words, then mark the places they are at: one `createAnnotation` a page, with the `rects` of all its matches, or several past 1,000.

```ts
const findEverywhere = async ({ query, fromPage }: { query: string; fromPage?: number }) => {
  const found = await embed.actions.findText({ query, fromPage })
  if (!found.success) return found
  const { matches, nextPage, unreadPages } = found.data
  // A long document is answered in parts: `nextPage` is where to go on, and null once every page was searched
  if (nextPage === null) return found
  const rest = await findEverywhere({ query, fromPage: nextPage })
  if (!rest.success) return rest
  return {
    success: true as const,
    data: {
      matches: [...matches, ...rest.data.matches],
      nextPage: null,
      unreadPages: [...unreadPages, ...rest.data.unreadPages],
    },
  }
}
```

- **What a search misses.** `unreadPages` lists the pages whose text could not be read, such as a scan: check those by eye before you call a document redacted. Values typed in fields, comments and stamps are not found either.
- **A redaction** removes what it covers from the generated PDF, and needs the Redaction setting of the portal (from Pro): without it, `createAnnotation` answers `forbidden:redaction_not_allowed`. The original file you loaded keeps its content.
- **From another website**, `findText`, `createAnnotation` and `deleteAnnotations` need that website in the portal's allowed origins (`forbidden:whitelist_required`).
- **New types of annotation will come**: skip a `type` you do not know in what `getAnnotations` returns.

Start a build in an empty editor. If the job is still `running` after five seconds, call `buildPdf({ action: 'status', jobId })` until it finishes. A failed build reports diagnostics in `error`. A successful build opens the PDF and returns its page count, warnings, a first-page `preview` and a `lint` layout report. Check `preview.success` before reading `preview.data.imageDataUrl`; for a vision-capable model, pass that data URL as image input (WebMCP does this for you). To inspect another page of the currently open document, call `getAnnotatedPage({ page: 2 })`. Manual edits protect the document from replacement by a subsequent build.

**Layout feedback.** `lint` is advisory and never blocks the build. A successful build carries it even when the preview failed; only a `succeeded` result from an editor that predates `lint` lacks it, which means unchecked. Check each finding's page, fix the source and rebuild.

- **Shape.** `coverage` is `complete` or `partial` (which adds the `skipped` checks), each with `findings`, or `unavailable`, with a `reason` and no findings. Each finding names its `rule`, `severity`, 1-based `page` and a `hint`; every rule but `blank_page` adds boxes in PDF points from the page's top left: `textBox` locates text and `fieldBox` a control, a collision between two texts or two fields adds `otherTextBox` or `otherFieldBox`, and a text-field collision carries both `textBox` and `fieldBox`.
- **Source locations.** When the source marks regions with the `lint-region` helper from `build_pdf.troubleshooting`, a box may carry a `regionMarker`: `line`, `column` (in Unicode code points) and `instance` (the label's occurrence in layout order), all 1-based, locating the marked region's label in the submitted `code`.
- **Omitted findings.** Findings are capped per page: a positive `omittedFindingCount` counts the ones left out, even under `complete` coverage, and there is no way to fetch them or raise the cap. Findings are ordered errors first, then warnings, and within each severity one finding of every rule comes before the repeats. To pass fewer on to a model, trim from the end and set the forwarded report's `omittedFindingCount` to its value (0 when absent) plus the number you removed.
- **Job matching.** A `status` read of a succeeded job returns that job's own report, even after later edits or builds, for as long as the editor still holds the job. Never apply an older job's findings to the current document.
- **Rules.** What each rule and member means, with repair examples: `getDocumentation({ topic: 'build_pdf.troubleshooting' })`.

Call `getDocumentation()` for the topic index, then `getDocumentation({ topic })` to read a topic.

**"Fill and read this document for me"** is just these operations in sequence, exactly what the agentic tools expose to a model:

```ts
const fields = await embed.actions.getFields() // read
await embed.actions.setFieldValue({ fieldId: 'f_full_name', value: 'Jane Doe' }) // fill
// walk the user to a signature: navigate → focus → open the signature tool
await embed.actions.goTo({ page: 3 })
await embed.actions.focusField({ fieldId: 'f_signature' })
await embed.actions.selectTool({ tool: 'SIGNATURE' })
```

## Events

`embed.events.on(type, handler)` subscribes to one editor event and hands the handler that event's payload VERBATIM (snake_case), the stable, established contract. It returns an unsubscribe function:

```ts
const off = embed.events.on('SUBMISSION_SENT', (data) => {
  data.document_id // + data.submission_id
})
off() // unsubscribe (all subscriptions also clear on lifecycle.dispose())

// The full set, each handler receives that event's typed payload:
embed.events.on('EDITOR_READY', () => {})
embed.events.on('DOCUMENT_LOADED', (data) => data.document_id)
embed.events.on('PAGE_FOCUSED', (data) => data) // { previous_page, current_page, total_pages }
embed.events.on('SUBMISSION_SENT', (data) => data) // { document_id, submission_id }
```

## Lifecycle

`embed.lifecycle.dispose()` tears down the bridge (removes the iframe in the container case; clears subscriptions + pending requests). Readiness (`booting → editorReady → documentLoaded`) is observable via the `EDITOR_READY` / `DOCUMENT_LOADED` events above. An action can be called right after `createEmbed`: called while the editor still boots, it is held and posted, in call order, at the editor's first answer (its `EDITOR_READY` or `DOCUMENT_LOADED` event, or its reply to the bridge's readiness probe). A held action is never posted into an editor that has not answered. Arguments are captured at the call, and the 60 s request timeout counts from the call, time held included: an action still held at that deadline resolves with `unexpected:timeout`, unposted. The document given to `createEmbed` is the exception: once posted, its load gets the full 60 s. An editor that answers may not have loaded its document yet: wait for `DOCUMENT_LOADED` before an action that reads or changes the document. Disposing while an action is held resolves it with `unexpected:bridge_disposed`, unposted. An action on an iframe not yet in the page waits the same way (up to 60 s) rather than failing at once with `unexpected:iframe_not_mounted`.

## Errors

- **Construction** (programmer error): `createEmbed` throws `EmbedConfigError` synchronously. `code`: `invalid_config | invalid_target | invalid_company_identifier | invalid_document`.
- **Operations**: never throw; resolve to `BridgeResult`. `error.code` is a closed `BridgeErrorCode` (the bridge's transport / lifecycle codes union the editor's redacted set). `bad_request:missing_required_fields` carries typed `details`.

| Code | Returned by | What to do |
| --- | --- | --- |
| `unexpected:editor_reloaded` | An action sent to the editor and still within its timeout when `createEmbed` reloads it through the `?open` fallback (its document could not be fetched from your page) | No reply was received before the reload, and the previous editor may already have run the action. Never retry an irreversible action such as `submit` automatically: confirm the original outcome independently (a submission is confirmed by `SUBMISSION_SENT`, or by your own records). Wait for the reloaded editor's `DOCUMENT_LOADED` before document-dependent actions. Actions not yet sent are unaffected. |
| `forbidden:recipient_link_used` | `submit` on a document opened through a recipient link (`?link=<id>`) that has already been submitted | Do not retry: a recipient link takes one submission, and no submission was completed. The editor keeps the entered values and tells the person in a dialog (with "Download your answers" when downloads are allowed). The document owner reopens the link by deleting its submission, or shares a new link. |

Prefer exceptions? `unwrap` returns `data` or throws:

```ts
import { unwrap } from '@simplepdf/embed'
const { fields } = unwrap(await embed.actions.getFields())
```

## React

Use [`@simplepdf/react-embed-pdf`](../react): `<EmbedPDF>` renders the iframe and `useEmbed()` returns `{ embedRef, actions }`; its opt-in `/ai-sdk` subpath adds `useEmbedTools(embedRef)` for the AI SDK. It is built on this core.

## Reference: the editor contract (the spec)

The single source of truth for the available operations and events can be found at **[`https://simplepdf.com/embed/json`](https://simplepdf.com/embed/json)**.

It describes every operation (its `request_type`, input/output JSON Schema, and per-operation error codes), the outbound events, the supported locales, and the **complete closed set of error codes**, each `code` carrying a plain-language description of its meaning. It is the iframe / `postMessage` counterpart to the REST API's OpenAPI spec at [`/api/json`](https://simplepdf.com/api/json).

## Generated code & the pinned contract

`embed-api.json` is a **pinned copy** of the manifest served at [`/embed/json`](https://simplepdf.com/embed/json). `scripts/generate.mjs` derives `src/generated/{contract,schemas,tools,drift}.ts` from it (run automatically on `prebuild` / `pretest`); `src/generated/drift.ts` holds compile-time guards that fail `tsc` the moment one generated representation diverges from another. Re-sync `embed-api.json` from `/embed/json` and run `npm run generate` when the contract changes. Do not hand-edit `src/generated/`.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run generate` | regenerate `src/generated/*` from `embed-api.json` |
| `npm run build` | generate + bundle (tsup, ESM + CJS with per-entry `.d.ts` / `.d.cts`) |
| `npm test` | generate + unit tests (vitest) |
| `npm run test:types` | `tsc --noEmit`, plus `src/types.ts` under `nodenext` (`tsconfig.source-nodenext.json`) |
| `npm run check:size` | build + enforce the per-entry gzip bundle budgets |

MIT licensed.
