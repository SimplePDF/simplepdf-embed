# @simplepdf/embed

## 0.14.1

### Patch Changes

- 92ef1f1: **Links within a page now work as usual when the page's own address ends in `.pdf`, and more PDFs open.**
  - On a web page named like a file, such as a wiki's page about a PDF, a link to a section of that page no longer opens the editor.
  - A PDF whose site sends its `Content-Type` twice now opens instead of showing an error.

## 0.14.0

### Minor Changes

- 9483a63: **Your code can now hand the editor a PDF that the page itself cannot read, such as one behind a login.**
  - Pass `fetchDocument` to `createEmbed` or `window.simplePDF.setConfig`. It takes `({ url, signal })` and returns the file as a `Blob`, or `null` to let the editor try another way.
  - For a PDF on another site, it is asked first. For one on your own site, your page reads it first, and `fetchDocument` is asked when that fails.
  - It can hand over a file of up to 150 MB. An error, an empty file or a larger one moves on to the next way to read it.
  - Nothing changes if you do not set it.
- 9483a63: **Your app can now style the text it writes in a document: bold, italic, underline, strikethrough and color.**
  - `setFieldValue` and `batchSetFieldValues` take an optional `segments`: the `value` cut into parts, each with its style. Their texts joined are exactly the `value`.
  - `createField` takes `segments` too, alone or beside a `value`.
  - `getFields` returns the `segments` each text box shows, and `styleable`, which says whether you can send some for that field.
  - A `value` sent alone keeps the style when the text is the same, and is plain when it is different, so syncing your data again never wipes a style.
  - A field record from `getFields` can be sent back with a new `value`: `{ ...field, value: 'Jane' }`. Read the fields again before the next change, or send `fieldId` and `value` alone.
  - In TypeScript, a `FieldRecord` you build by hand, in a test for example, now needs `segments` and `styleable`.

## 0.13.0

### Minor Changes

- 0e638a4: **An AI agent in your visitor's browser can now list the PDFs on your page, open any of them in SimplePDF, or create a new one. The script tag is all you need.**
  - Two new WebMCP tools, there as soon as the page loads: `simplepdf_embed_list_page_documents` and `simplepdf_embed_open_page_document`. The second one opens a PDF of your page by its id, never an address.
  - The editor's tools are offered from the start too. Until a PDF is open, they tell the agent to open one first.
  - `simplepdf_embed_build_pdf` works on any page: with no PDF open, it opens an empty editor over your page and shows the PDF it creates there.
  - The agent also finds PDF links added after the page has loaded, and links that declare a PDF with `type="application/pdf"` or a `download` name ending in `.pdf`. What a visitor's click opens does not change.
  - Fixed: a link inside an SVG image stopped the script on the whole page. A script added again on each view of an app takes over the new links every time, not only the first.
  - `webmcp="false"` turns all the tools off, and the class `exclude-simplepdf` keeps a link out of the list.
  - Two editors with WebMCP on one page: when the first closes, the second now takes over its tools.
  - Building on `@simplepdf/embed`? The new `@simplepdf/embed/page-documents` import gives you the same detection and tools.

## 0.12.2

### Patch Changes

- 314b105: **A document opened from a link without a name is now named after its file name as people read it, not percent-encoded.**
  - A link such as `https://example.com/My%20form.pdf` used to name the document `My%20form.pdf` in the editor, its download and its submission; it is now named `My form.pdf`.
  - A storage link that encodes folders in its file name, such as `.../o/forms%2Fw9.pdf`, is named `w9.pdf`.
  - A name you pass yourself is used exactly as given, as before.

## 0.12.1

### Patch Changes

- b97007d: **Some `context` values that failed to reach the submission now arrive intact.**
  - They used to arrive on the submission as an `invalid_submission_context` error instead of your data, or were dropped on a recipient link that has its own context: the values whose Base64 form had a `/` or a `+` and no `=` padding at the end, such as `{ "ref": "ctx-10?>" }`.
  - The editor URL now carries `context` encoded once, the same way as a `?context=` you add to an editor link yourself.

## 0.12.0

### Minor Changes

- c40807a: **The editor now refuses a `deleteFields` call with a misspelled key, and the SDK follows its contract.**
  - The editor used to ignore an unknown key, so `embed.actions.deleteFields` with only a misspelled one deleted every field. It now answers `bad_request:invalid_value`, naming the key in snake_case, and deletes nothing. A call that carries an extra key next to a correct one is refused too.
  - The exported `DeleteFieldsInput` schema now refuses unknown keys, `field_ids` included, instead of dropping them: it takes `fieldIds` and `page`.
  - The WebMCP tool still takes `fieldIds` or `field_ids`, as does `embed.actions.deleteFields` from untyped code (its type lists `fieldIds`). The WebMCP tool advertises `field_ids` only, and its schema now forbids other keys, so an agent runtime that validates a call first refuses `fieldIds`.
  - `deleteFields` without input still deletes every field.

## 0.11.1

### Patch Changes

- ee828df: **An agent's `deleteFields` call with a misspelled key no longer deletes every field.**
  - `deleteFields` deletes every field when it gets no input, and an unknown key was ignored. A model that sent `{ field_ids: [...] }` to the AI SDK or TanStack AI tool, or `{ field_id: ... }` to the WebMCP tool, therefore cleared the document.
  - The tool now rejects any key it does not know, with an error naming the key so the model can correct its call: `bad_request:invalid_input` from `routeToolCall`, the tool executors and the WebMCP tool, or the framework's own invalid-input error when `streamText` or `chat` validates the call first. A call that carries an extra key next to a correct one is rejected too.
  - `deleteFields` without input still deletes every field, and `embed.actions.deleteFields` and the exported `DeleteFieldsInput` schema are unchanged.

## 0.11.0

### Minor Changes

- 1ac2717: **A successful `buildPdf` result now types the layout report the editor returns with it, `lint`.**
  - `BuildPdfOutput` gains an optional `lint`. A `complete` or `partial` report (which adds the `skipped` checks) carries `findings` and, when some were left out, `omittedFindingCount`; an `unavailable` one carries only a `reason`. Each finding has a `rule`, `severity`, 1-based `page` and `hint`, and every rule but `blank_page` adds boxes in PDF points from the page's top left. The report is advisory: a finding never blocks the build.
  - `lint` is optional because a result from an editor older than the report has none; treat a missing report as unchecked.
  - As before, the WebMCP `simplepdf_embed_build_pdf` tool passes the editor's report through wire-shaped in its text block, with or without the preview image.
  - The `buildPdf` tool description now tells an agent to check the report and rebuild.
- 2b9c567: **An action sent to an editor that `createEmbed` then reloads now ends at once with `unexpected:editor_reloaded`.**
  - When the document given to `createEmbed` cannot be fetched from your page, the editor reloads through its `?open` loader. An action already sent to it, with no reply yet, used to wait out its 60-second timeout for `unexpected:timeout`; it now resolves at once with the new code `unexpected:editor_reloaded` (one already past its timeout still resolves `unexpected:timeout`).
  - The action is never sent again: the previous page may already have run it. Never retry an irreversible one such as `submit` automatically; confirm the original outcome independently (a submission is confirmed by `SUBMISSION_SENT`, or by your own records). Actions not yet sent to the editor are unaffected.
  - `BridgeErrorCode` gains `unexpected:editor_reloaded`: code that switches on error codes exhaustively should handle it.

### Patch Changes

- fc23ffa: **`createEmbed` stops waiting for a document host after 30 seconds without progress.**
  - `createEmbed` fetches a `document.url` from your page first. If the host sends nothing for 30 seconds (no headers, or no new bytes), that fetch ends: in an iframe `createEmbed` created, the editor's `?open` loader takes over, as for any failed fetch; on an existing `<iframe>` target, the failure is reported to your logger as `load_document_failed`. A download that keeps receiving bytes is never cut by this deadline (the 50 MB cap still applies).
  - A document given as a `file` that cannot be read is now reported to your logger (`load_document_failed`) instead of being dropped silently.
- f1fafc5: The pinned editor contract says which operations need an allowlisted origin: reading the document content, page images or the visitor's file, and creating fields (`forbidden:whitelist_required`). Building a PDF and reading the documentation do not. The READMEs, IFRAME.md and the build-with-simplepdf skill say where agents can design a new PDF with `buildPdf` and `getDocumentation`.
- 17a81e9: **An action called right after `createEmbed` now waits for the editor instead of being lost.**
  - An action called while the editor iframe still boots is held, then posted in call order at the editor's first answer: its `EDITOR_READY` or `DOCUMENT_LOADED` event, or its reply to the bridge's readiness probe. It used to reach an iframe that was not listening yet and fail with `unexpected:timeout` after 60 seconds.
  - A held action is never posted into an editor that has not answered. The 60-second timeout counts from the call, time held included: if the editor has not answered by then, the action resolves with `unexpected:timeout`, unposted. The document given to `createEmbed` still gets the full 60 seconds to load once posted.
  - The arguments are read when you call the action: changing the object you passed afterwards does not change what is posted.
  - An editor that answers may not have loaded its document yet: wait for `DOCUMENT_LOADED` before an action that reads or changes the document.
  - Disposing the embed while an action is held resolves it with `unexpected:bridge_disposed`, without posting it.
  - An action on an iframe that is not in the page yet waits like one made while the editor boots (up to 60 seconds) instead of failing at once with `unexpected:iframe_not_mounted`, so an embed built off-page and inserted later keeps its document and its calls.
  - In an iframe `createEmbed` created, when the document cannot be fetched from your page, the editor's `?open` loader takes over as soon as the fetch fails, instead of after the editor's first answer.
- abff860: **A document you load yourself is no longer replaced by the one given to `createEmbed`.**
  - Calling `loadDocument` (or an agent calling the `simplepdf_embed_load_document` WebMCP tool) ends the initial document load: a slow host fetch no longer posts the initial document over yours and its edits, and a failed one no longer reloads the editor through `?open`.
  - If the initial document was already sent to the editor, it loads first and yours replaces it, as before.

## 0.10.0

### Minor Changes

- a238949: **Build and revise PDFs directly in the browser editor.**
  - Use typed JavaScript and React methods for PDF building and task documentation.
  - View the first-page preview with the build result and inspect other open-document pages by page number. WebMCP returns each preview as a native image.
  - With WebMCP turned on (on by default only in the script tag), browser agents get two more tools: `simplepdf_embed_build_pdf` and `simplepdf_embed_get_documentation`.
  - Errors can now carry three new categories, `conflict:`, `not_found:` and `resource:`, and submitting a recipient link that was already used returns `forbidden:recipient_link_used`. Code that switches on error codes should handle these.
  - The TanStack AI tools now need `@tanstack/ai` 1.13.1 or later. Tool calls that send `null` for optional fields they leave out, as OpenAI strict mode does, now pass validation instead of failing.
  - The agentic tools now need zod 4.6.7 or later: `@simplepdf/embed`'s `/schemas`, `/tools`, `/ai-sdk` and `/tanstack-ai` entry points, and `@simplepdf/react-embed-pdf`'s `/ai-sdk` and `/tanstack-ai`.

### Patch Changes

- da1e89e: **The TypeScript types now load in more project setups.**
  - `@simplepdf/react-embed-pdf`'s entry points (`@simplepdf/react-embed-pdf`, `/ai-sdk`, `/tanstack-ai`) no longer fail on TypeScript 6 and 7 with TS2882 (`import './styles.scss'` in the declarations).
  - CommonJS projects (`require`) get CommonJS type declarations from `@simplepdf/embed` and `@simplepdf/react-embed-pdf`, so TypeScript no longer reports TS1479 under `node16` module resolution.
  - `@simplepdf/react-embed-pdf`'s types also load in ESM projects that use `node16` or `nodenext` module resolution.
  - Subpaths such as `@simplepdf/embed/schemas` now have types under `node10` module resolution, the TypeScript 5 default for `"module": "commonjs"`. The `/tanstack-ai` entries stay `import`-only, as in `exports`.
  - With `exactOptionalPropertyTypes` turned on, methods with optional input fields accept a value parsed by the schemas from `@simplepdf/embed/schemas` as is. Each method's argument type is exported, e.g. `DeleteFieldsArgument`; in that mode, a custom implementation of the actions (a test mock, for example) types its parameters with these argument types, not the stricter `*Input` ones.
  - In the same mode, `createEmbed` options and `<EmbedPDF>` props accept values that may be `undefined`, except `mode` (which tells inline from modal) and `webMCP.exclude`.
  - As a result, in that mode `'locale' in options` no longer narrows an option to a defined value.

## 0.9.1

### Patch Changes

- 3388e02: **Docs: a recipient link opens with `?link=<id>`.** A SimplePDF documents URL carries its recipient link as `?link=<recipient_link_id>`; the editor no longer reads `?prefill=`.

## 0.9.0

### Minor Changes

- c225115: **Fill several fields in one call: `batchSetFieldValues` sets every value at once, or none of them.**
  - `batchSetFieldValues({ updates: [{ fieldId, value }] })` applies every update in one step, reverted by a single undo in the editor, and resolves with no data.
  - If any update is rejected (an unknown field, an invalid option, a read-only field, an unreadable signature URL, the same field twice), nothing changes: the result fails with `bad_request:batch_validation_failed` and `error.details.failures` lists every rejected update with its `fieldId`, `code` and `message` (typed as `BatchValidationFailedDetails`).
  - Values follow the `setFieldValue` rules and are never typed out.
  - Available everywhere the editor operations are: `embed.actions.batchSetFieldValues`, `useEmbed().actions.batchSetFieldValues`, the `batchSetFieldValues` agentic tool on every tool subpath, and the `simplepdf_embed_batch_set_field_values` WebMCP tool, including on pages using `@simplepdf/web-embed-pdf`.
- c225115: **Smaller installs, leaner agent requests, readable stack traces.**
  - The agentic tools no longer repeat each tool's description inside its input schema: with the shorter descriptions below, a model request carrying all the AI SDK or TanStack AI tools sends about 3 KB less (24%) even with the new `batchSetFieldValues` tool, and the agentic entry points are 28 to 29% smaller.
  - Tool descriptions are about 24% shorter (900 fewer characters across the 16 tools of the previous release): they state behavior and leave the details to each parameter, permission notes are gone (a refused call answers with its error code), and they name no tool or key whose spelling differs between surfaces, so they read true whether your agent sees camelCase (AI SDK, TanStack AI) or snake_case (WebMCP). The signature `value` documents that plain text is drawn as a typed signature. `getAnnotatedPage` states that the WebMCP tool returns the render as an image block and the rest of the result as a text block.
  - Smaller installs: no source maps, so `@simplepdf/embed` unpacks to 248 KB instead of 596 KB and `@simplepdf/react-embed-pdf` to 74 KB instead of 110 KB. `@simplepdf/react-embed-pdf` is no longer minified, so an error inside it shows readable code in your devtools and error tracker; your bundler still minifies your app.
  - `@simplepdf/web-embed-pdf` drops its `browser` field, so bundlers resolve the readable `dist/index.js`; the script-tag build on unpkg stays minified.
  - The `/schemas` input schemas no longer carry the operation description at their root; read it from `SIMPLEPDF_TOOLS[name].description`, or from `OPERATIONS` in `@simplepdf/embed/protocol` for every operation including `loadDocument`.

## 0.8.0

### Minor Changes

- dbc84c1: **Fill text fields instantly: `setFieldValue` takes an optional `animate` flag.**
  - `animate: false` sets a text value in one step and resolves right away, for headless or batch filling where speed matters.
  - Omitted or `true` keeps today's behavior: the value is typed out character by character, so a person watching the editor can follow along.
  - Checkbox, option, signature, picture and `null` values are always set at once.
  - Available everywhere the operation is: `embed.actions.setFieldValue`, `useEmbed().actions.setFieldValue`, the `setFieldValue` agentic tool on every tool subpath, and the `simplepdf_embed_set_field_value` WebMCP tool.
  - The contract follows the live editor: operations sent before a document is loaded answer `bad_request:no_document_loaded`, and `loadDocument` resolves once the document and its fields are ready, failing with the new `bad_request:failed_to_load_document` when the document cannot be loaded.

## 0.7.0

### Minor Changes

- 06a5946: Add `webMCP`: register the editor operations as WebMCP tools on the host page.

  An in-browser agent (ChatGPT's browser, Chrome with WebMCP) discovers tools on the page it is looking at, not inside iframes. `createEmbed({ webMCP: { enabled: true } })` and `<EmbedPDF mode="inline" webMCP={{ enabled: true }} />` register every operation (`loadDocument` included) on the page's model context and forward each call to the editor over the bridge. Each tool is the record the editor publishes in its manifest and registers on its own page (the `simplepdf_embed_*` name, description, snake_case input schema and behavior hints), so a page gets the same tools whether the editor is embedded or opened directly. `exclude: ['submit', ...]` withholds operations by SDK method name so a person keeps the decision; a malformed value, an unknown key or an unknown name throws `EmbedConfigError`. Every operation runs in the browser and nothing the agent reads is computed server-side; document storage follows your account's configuration exactly as it does without WebMCP. Each call resolves with an MCP tool result carrying the editor's wire-shaped Result (`isError` on failure; the annotated page render as an `image` block); a call aborted before it ran rejects; `dispose()` unregisters everything. Off by default (`{ enabled: false }` and omitting the option are the same): the WebMCP module loads lazily, once the editor is ready and only when the page exposes a model context. One WebMCP-enabled embed per page (tool names are page-level).

- 06a5946: Add `getAnnotatedPage({ page })` (the editor's `GET_ANNOTATED_PAGE`): a PNG render of one page with every field outlined and numbered, plus a `badges` map from each number to its `field_id`, so a vision model can label fields by looking at the printed form. Available as `embed.actions.getAnnotatedPage` / `useEmbed().actions.getAnnotatedPage`, as the `getAnnotatedPage` agentic tool on every tool subpath, and as a WebMCP tool (a reader: `readOnlyHint` + `untrustedContentHint`).

  The contract pin follows the live manifest: `loadDocument` also accepts an http(s) URL the editor fetches and its description states that it discards the current document and every edit in it; `getFields` points agents at `get_annotated_page`.

- 06a5946: `EDITOR_READY` and `DOCUMENT_LOADED` now come from the editor manifest (`/embed/json` `events`), like `PAGE_FOCUSED` and `SUBMISSION_SENT`: `OUTBOUND_EVENTS` / `OutboundEventType` on `@simplepdf/embed/protocol` list all four (a widening: exhaustive consumers of `OutboundEventType` gain two members), and the root exports the `EditorReadyPayload` / `DocumentLoadedPayload` types. The `EditorEvent` shapes are unchanged.

## 0.6.0

### Minor Changes

- e91b4c7: Add a TanStack AI adapter (the `/tanstack-ai` subpath) for client-side tool calling, alongside the existing Vercel AI SDK (`/ai-sdk`) adapter. Both wrap the same generated tool registry + bridge router, so the editor is drivable from either SDK with no duplicated logic.

  - `@simplepdf/embed/tanstack-ai`: `simplePDFToolDefinitions()` (server, for `chat({ tools })`) and `createSimplePDFTools({ embed })` (browser `.client()` tools for `clientTools(...)` then `useChat({ tools })`).
  - `@simplepdf/react-embed-pdf/tanstack-ai`: `useEmbedTools(embedRef)`, the editor-bound client tools. Server definitions stay in the React-free core `@simplepdf/embed/tanstack-ai`, so a server route never pulls React in.
  - `@tanstack/ai` is a new optional peer, pulled only by the `/tanstack-ai` subpath; the package roots stay free of it (and of `zod`).
  - **Public exports trimmed to the strict minimum.** These are breaking removals, but the only consumer is copilot (migrated in lockstep), so they ship as a minor rather than a major:
    - `@simplepdf/embed` root drops the internal helpers `buildEditorDomain`, `encodeContext`, `isBridgeResultLike`.
    - `@simplepdf/embed/protocol` drops the internal `INTERNAL_PROTOCOL` / `InternalProtocolType` (used only by the bridge).
    - `@simplepdf/react-embed-pdf` root no longer re-exports the whole `@simplepdf/embed` core or the wire-protocol vocabulary; import those from `@simplepdf/embed` / `@simplepdf/embed/protocol` directly.
    - `@simplepdf/react-embed-pdf/ai-sdk` no longer re-exports `simplePDFToolDefinitions` (import it from `@simplepdf/embed/ai-sdk`); the browser-side `createSimplePDFExecutor` stays. Server tool-definitions now live only in the React-free core, so a server route never pulls React in.

## 0.5.0

### Minor Changes

- 980906d: camelCase SDK surface grouped into `actions` / `events` / `lifecycle`, `companyIdentifier`, and direct loading of SimplePDF documents URLs.

  - **Grouped handle**: `createEmbed` returns `{ actions, events, lifecycle }` — `embed.actions.*` (operations), `embed.events.on(type, handler)` (subscriptions), `embed.lifecycle.dispose()` (teardown).
  - **camelCase everywhere on the SDK**, with the snake_case wire kept behind a transform owned by the bridge: method names + their arguments + results + the agentic tool names/args are camelCase (`embed.actions.getFields()`, `embed.actions.setFieldValue({ fieldId, value })`, `embed.actions.submit({ downloadCopy })`, `tools.getDocumentContent`). The editor's snake_case wire is generated from `embed-api.json` and transformed at the postMessage boundary — consumers never see it.
  - **Events are the deliberate exception**: `embed.events.on(type, handler)` delivers the editor's outbound payloads VERBATIM (snake_case fields, e.g. `document_id`) for `EDITOR_READY` / `DOCUMENT_LOADED` / `PAGE_FOCUSED` / `SUBMISSION_SENT`, so the React layer's `onEmbedEvent` is unchanged.
  - **`companyIdentifier`** replaces `tenant` in `createEmbed` (it is the consumer's own SimplePDF subdomain — `tenant` read as if SimplePDF were multi-tenant per consumer).
  - **Documents URLs load directly**: when `document.url` is a `<tenant>.<baseDomain>/documents/<id>` URL (https, single tenant label), `createEmbed` navigates the iframe straight to it (carrying `?context=`) instead of host-fetching — so prefilled/stored documents open as themselves.
  - The React layer moved OUT of this package into `@simplepdf/react-embed-pdf` (the `/react` subpath is removed); the editor iframe is granted `clipboard-read; clipboard-write` by default.
