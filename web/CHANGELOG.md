# @simplepdf/web-embed-pdf

## 1.13.1

### Patch Changes

- 92ef1f1: **Links within a page now work as usual when the page's own address ends in `.pdf`, and more PDFs open.**
  - On a web page named like a file, such as a wiki's page about a PDF, a link to a section of that page no longer opens the editor.
  - A PDF whose site sends its `Content-Type` twice now opens instead of showing an error.
- Updated dependencies [92ef1f1]
  - @simplepdf/embed@0.14.1

## 1.13.0

### Minor Changes

- 9483a63: **Your code can now hand the editor a PDF that the page itself cannot read, such as one behind a login.**
  - Pass `fetchDocument` to `createEmbed` or `window.simplePDF.setConfig`. It takes `({ url, signal })` and returns the file as a `Blob`, or `null` to let the editor try another way.
  - For a PDF on another site, it is asked first. For one on your own site, your page reads it first, and `fetchDocument` is asked when that fails.
  - It can hand over a file of up to 150 MB. An error, an empty file or a larger one moves on to the next way to read it.
  - Nothing changes if you do not set it.

### Patch Changes

- Updated dependencies [9483a63]
- Updated dependencies [9483a63]
  - @simplepdf/embed@0.14.0

## 1.12.0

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

### Patch Changes

- Updated dependencies [0e638a4]
  - @simplepdf/embed@0.13.0

## 1.11.5

### Patch Changes

- 314b105: **A document opened from a link without a name is now named after its file name as people read it, not percent-encoded.**
  - A link such as `https://example.com/My%20form.pdf` used to name the document `My%20form.pdf` in the editor, its download and its submission; it is now named `My form.pdf`.
  - A storage link that encodes folders in its file name, such as `.../o/forms%2Fw9.pdf`, is named `w9.pdf`.
  - A name you pass yourself is used exactly as given, as before.
- Updated dependencies [314b105]
  - @simplepdf/embed@0.12.2

## 1.11.4

### Patch Changes

- b97007d: **Some `context` values that failed to reach the submission now arrive intact.**
  - They used to arrive on the submission as an `invalid_submission_context` error instead of your data, or were dropped on a recipient link that has its own context: the values whose Base64 form had a `/` or a `+` and no `=` padding at the end, such as `{ "ref": "ctx-10?>" }`.
  - The editor URL now carries `context` encoded once, the same way as a `?context=` you add to an editor link yourself.
- Updated dependencies [b97007d]
  - @simplepdf/embed@0.12.1

## 1.11.3

### Patch Changes

- Updated dependencies [c40807a]
  - @simplepdf/embed@0.12.0

## 1.11.2

### Patch Changes

- ee828df: **An agent's `deleteFields` call with a misspelled key no longer deletes every field.**
  - `deleteFields` deletes every field when it gets no input, and an unknown key was ignored. A model that sent `{ field_ids: [...] }` to the AI SDK or TanStack AI tool, or `{ field_id: ... }` to the WebMCP tool, therefore cleared the document.
  - The tool now rejects any key it does not know, with an error naming the key so the model can correct its call: `bad_request:invalid_input` from `routeToolCall`, the tool executors and the WebMCP tool, or the framework's own invalid-input error when `streamText` or `chat` validates the call first. A call that carries an extra key next to a correct one is rejected too.
  - `deleteFields` without input still deletes every field, and `embed.actions.deleteFields` and the exported `DeleteFieldsInput` schema are unchanged.
- Updated dependencies [ee828df]
  - @simplepdf/embed@0.11.1

## 1.11.1

### Patch Changes

- 0ed3f19: **`openEditor` uses the configuration in effect when it is called.**
  - A `setConfig` call, or a change made to the config `setConfig` returns, while the editor is still opening no longer changes that editor's company, locale or WebMCP settings (WebMCP exclusions included).
- Updated dependencies [fc23ffa]
- Updated dependencies [1ac2717]
- Updated dependencies [f1fafc5]
- Updated dependencies [2b9c567]
- Updated dependencies [17a81e9]
- Updated dependencies [abff860]
  - @simplepdf/embed@0.11.0

## 1.11.0

### Minor Changes

- a238949: **Browser agents can build PDFs in the editor on your page.**
  - With WebMCP on (the script tag's default), browser agents get two more tools: `simplepdf_embed_build_pdf` and `simplepdf_embed_get_documentation`.

### Patch Changes

- da1e89e: **The package is smaller and its types load in more projects.**
  - It no longer ships its test code.
  - Its types load in ESM projects that use `node16` or `nodenext` module resolution.
- Updated dependencies [a238949]
- Updated dependencies [da1e89e]
  - @simplepdf/embed@0.10.0

## 1.10.1

### Patch Changes

- Updated dependencies [3388e02]
  - @simplepdf/embed@0.9.1

## 1.10.0

### Minor Changes

- c225115: **Fill several fields in one call: `batchSetFieldValues` sets every value at once, or none of them.**
  - `batchSetFieldValues({ updates: [{ fieldId, value }] })` applies every update in one step, reverted by a single undo in the editor, and resolves with no data.
  - If any update is rejected (an unknown field, an invalid option, a read-only field, an unreadable signature URL, the same field twice), nothing changes: the result fails with `bad_request:batch_validation_failed` and `error.details.failures` lists every rejected update with its `fieldId`, `code` and `message` (typed as `BatchValidationFailedDetails`).
  - Values follow the `setFieldValue` rules and are never typed out.
  - Available everywhere the editor operations are: `embed.actions.batchSetFieldValues`, `useEmbed().actions.batchSetFieldValues`, the `batchSetFieldValues` agentic tool on every tool subpath, and the `simplepdf_embed_batch_set_field_values` WebMCP tool, including on pages using `@simplepdf/web-embed-pdf`.

### Patch Changes

- c225115: **Smaller installs, leaner agent requests, readable stack traces.**
  - The agentic tools no longer repeat each tool's description inside its input schema: with the shorter descriptions below, a model request carrying all the AI SDK or TanStack AI tools sends about 3 KB less (24%) even with the new `batchSetFieldValues` tool, and the agentic entry points are 28 to 29% smaller.
  - Tool descriptions are about 24% shorter (900 fewer characters across the 16 tools of the previous release): they state behavior and leave the details to each parameter, permission notes are gone (a refused call answers with its error code), and they name no tool or key whose spelling differs between surfaces, so they read true whether your agent sees camelCase (AI SDK, TanStack AI) or snake_case (WebMCP). The signature `value` documents that plain text is drawn as a typed signature. `getAnnotatedPage` states that the WebMCP tool returns the render as an image block and the rest of the result as a text block.
  - Smaller installs: no source maps, so `@simplepdf/embed` unpacks to 248 KB instead of 596 KB and `@simplepdf/react-embed-pdf` to 74 KB instead of 110 KB. `@simplepdf/react-embed-pdf` is no longer minified, so an error inside it shows readable code in your devtools and error tracker; your bundler still minifies your app.
  - `@simplepdf/web-embed-pdf` drops its `browser` field, so bundlers resolve the readable `dist/index.js`; the script-tag build on unpkg stays minified.
  - The `/schemas` input schemas no longer carry the operation description at their root; read it from `SIMPLEPDF_TOOLS[name].description`, or from `OPERATIONS` in `@simplepdf/embed/protocol` for every operation including `loadDocument`.
- Updated dependencies [c225115]
- Updated dependencies [c225115]
  - @simplepdf/embed@0.9.0

## 1.9.1

### Patch Changes

- Updated dependencies [dbc84c1]
  - @simplepdf/embed@0.8.0

## 1.9.0

### Minor Changes

- 3afba3b: **Your pages are now ready for AI agents.** While the editor is open, an agent in your visitor's browser (ChatGPT's browser, Chrome with WebMCP) can read and fill the form, move between pages and submit it, with the same permissions as any other integration. It is on by default: add `webmcp="false"` to the script tag to turn it off.
  - **More PDF links open in SimplePDF**: `Report.PDF`, `form.pdf?v=2` and `guide.pdf#page=3` used to open in the browser.
  - **Japanese and Dutch**: pages in either language open the editor in that language.
  - **Stored documents open directly**: a link to a SimplePDF document (`/documents/<id>`) opens it in the editor.
  - **Clear errors for invalid company identifiers**: a value that cannot form an editor address (a URL, spaces, dots, underscores) logs an error and opens nothing. An identifier without an account still opens the editor, which explains the problem.
  - **Same script, same API**: now built on `@simplepdf/embed`, the engine behind the React component. `window.simplePDF`, the script-tag attributes and the modal are unchanged.
