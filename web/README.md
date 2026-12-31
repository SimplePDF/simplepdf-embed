<br/>
<br/>
<div align="center">
  <a href="https://simplepdf.com" target="_blank">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.simplepdf.com/simple-pdf/assets/simplepdf-github-white.png?">
    <img src="https://cdn.simplepdf.com/simple-pdf/assets/simplepdf-github.png?" width="280" alt="Logo"/>
  </picture>
  </a>
</div>
<br/>
<div align="center">
Add a powerful PDF editor directly into your website.
</div>
<br/>
<br/>
<p align="center">
<br/>
<a href="https://simplepdf.com/embed" rel="dofollow"><strong>Read more about SimplePDF Embed »</strong></a>
<br/>
<br/>
<a href="https://discord.gg/n6M8jb5GEP">Join Our Discord</a>
  ·
<a href="https://twitter.com/simple_pdf">Follow us on Twitter</a>
</p>
<br/>
<br/>

Open PDF files with [SimplePDF](https://simplepdf.com), using a simple script tag.

## [Show me an example!](https://web.simplepdf.com)

## How to use

### I don't have an account on SimplePDF:

Add this script in the head of your webpage:

```html
<script src="https://unpkg.com/@simplepdf/web-embed-pdf" defer></script>
```

### I have an account on SimplePDF:

_Replace `companyIdentifier` with your own_

<!-- prettier-ignore-start -->
```html
<script
  src="https://unpkg.com/@simplepdf/web-embed-pdf"
  companyIdentifier="yourcompany"
  defer
></script>
```
<!-- prettier-ignore-end -->

See [Data Privacy & companyIdentifier](../README.md#data-privacy--companyidentifier) for details on how data is handled.

## How does it work?

**Anchor links (`a`) with an href pointing to a PDF file (`.pdf`, in any case, with or without a query string or fragment) or [SimplePDF forms](https://simplepdf.com/portal) are automatically opened in [SimplePDF](https://simplepdf.com)**

The links are taken over when the script runs. A PDF link added to the page later opens in the browser, unless you call `window.simplePDF.openEditor({ href })` yourself; an agent finds it all the same (see [In-browser agents](#in-browser-agents-webmcp)).

### I don't want every PDF document to be opened in SimplePDF

Exclude any anchor tags from opening SimplePDF by adding the class `exclude-simplepdf`:

```html
<a href="/example.pdf" class="exclude-simplepdf">Doesn't open with SimplePDF</a>
```

### My PDF file doesn't have a .pdf extension

Add a class `simplepdf` to any anchor tag to open them with SimplePDF:

```html
<a href="/example_without_pdf_extension" class="simplepdf">Open with SimplePDF</a>
```

## Advanced usage

In case you want to have more control over how the modal for editing PDFs is invoked, you can directly interact with the `simplePDF` global variable that is injected in the `window` by the script.

### Overriding the automatic locale detection

SimplePDF automatically detects the language of the page (using the `lang` attribute) and supports the following languages:

- English (`en`)
- German (`de`)
- Spanish (`es`)
- French (`fr`)
- Italian (`it`)
- Japanese (`ja`)
- Dutch (`nl`)
- Portuguese (`pt`)

**If you wish to override the automatic detection, you can specify the `locale` attribute on the script tag as follows**:

<!-- prettier-ignore-start -->
```html
<script
  src="https://unpkg.com/@simplepdf/web-embed-pdf"
  companyIdentifier="yourcompany"
  locale="fr"
  defer
></script>
```
<!-- prettier-ignore-end -->

### In-browser agents (WebMCP)

The script tag is all it takes: an agent running in the visitor's browser (ChatGPT's browser, Chrome with WebMCP) finds these tools on your page as soon as it loads.

- `simplepdf_embed_list_page_documents` lists the PDFs of the page at the time of the call, links added since it loaded included: the links above, the links that say they lead to a PDF (`type="application/pdf"`, or a `download` name ending in `.pdf`), and the PDFs shown in an `iframe`, `embed` or `object`. Each comes with an id, its address, its file name and its label. Among the first 50, those on your own site are checked, without the visitor's cookies: one that answers a web page or a 404 is left out. A PDF that only a signed-in visitor can reach is therefore missing from the list when your site answers that way.
- `simplepdf_embed_open_page_document` opens one of them in the editor, over your page, by its id. If a document is already open there, it is replaced and its edits are lost. This tool takes no address, only a PDF of your page. Once a document is open, `simplepdf_embed_load_document` accepts any address: withhold both with `setConfig({ webMCP: { enabled: true, exclude: ['loadDocument'] } })`.
- The editor's operations: read and fill fields, move between pages, submit. Called before a document is open, they tell the agent to open one first.
- `simplepdf_embed_build_pdf` creates a new PDF, whether or not the page holds one: it opens an empty editor over your page when none is open, and shows the PDF there. `simplepdf_embed_get_documentation` is its guide, and opens the editor the same way. Withhold it with `exclude: ['buildPdf']`.

If your page also embeds a SimplePDF editor itself, the editor's operations and the build tool are that editor's to offer until a document is opened over the page: with WebMCP off there, the agent starts by opening one of the page's PDFs. An editor from `@simplepdf/embed` before 0.13.0 or `@simplepdf/react-embed-pdf` before 1.16.5 keeps those tools on its own document: the open tool then answers `conflict:tools_held_by_page_editor`, so update the SDK to let agents work on the PDFs of the page.

Links with the class `exclude-simplepdf` are not listed. With `autoOpen: false`, nothing is offered before you open the editor yourself: the editor's operations are there while it is open.

Every call goes through the same permissions as any other integration. Nothing happens in browsers without an agent.

To turn it off, add `webmcp="false"` to the script tag (any value other than `true` or `false` turns it off and logs an error):

<!-- prettier-ignore-start -->
```html
<script
  src="https://unpkg.com/@simplepdf/web-embed-pdf"
  companyIdentifier="yourcompany"
  webmcp="false"
  defer
></script>
```
<!-- prettier-ignore-end -->

Or from JavaScript:

```javascript
// Turn it off
window.simplePDF.setConfig({ webMCP: { enabled: false } });

// Keep it on, but withhold the operations a person must do themselves
window.simplePDF.setConfig({ webMCP: { enabled: true, exclude: ['submit'] } });
```

Excluding `loadDocument` also withholds `simplepdf_embed_open_page_document`: both replace the document in the editor.

The option applies at once to the page's tools; an editor already open keeps its own until it closes. With `autoOpen: false`, it applies to the next editor opened.

### Opening the editor programmatically

#### Open the editor with a specific PDF

```javascript
window.simplePDF.openEditor({ href: 'publicly_available_url_pdf' });
```

#### Read a PDF the page cannot

A PDF on another site that sends no CORS header is given to the editor by its address, which only works when it is public. If your own code can read it (a browser extension's background, for example), return the file and it is opened directly. A PDF on another site is asked of your code first, one on the page's own site only when the page cannot read it. Return `null` to leave it to the page, then the editor, and whenever you do not have the file itself (check `response.ok`, and that it is not a sign-in page): what you return is opened as is. A rejection, an empty file, one over 150 MB, or anything that is not a `Blob` is left to them too; a rejection or a value that is neither a `Blob` nor `null` is also reported in the console. It is asked for every PDF the script opens: `openEditor`, a link the visitor clicks, and a PDF an AI agent opens through the page's tools (`webMCP`). If it reads with more rights than the page, such as a person's login, check the address first. The editor shows its loading state until your promise settles (there is no timeout), and `signal` aborts when the editor is closed or another document replaces this one:

```javascript
window.simplePDF.setConfig({
  fetchDocument: async ({ url, signal }) => readFileAsBlob(url, signal),
});
```

#### Let your customers pick the PDF on their computer

```javascript
window.simplePDF.openEditor({ href: null });
```

### Closing the editor programmatically

```javascript
window.simplePDF.closeEditor();
```

### Specifying a context

_The context is sent as part of the submission via the webhooks integration: [read more](https://simplepdf.com/help/how-to/configure-webhooks-pdf-form-submissions#events)_

**Use-cases:**

- Link a submission back to a customer
- Specify the environment / configuration of the editor

_Do not store sensitive information in the context (!!) as it is available locally to anyone inspecting the code_

```javascript
window.simplePDF.openEditor({
  href: 'publicly_available_url_pdf',
  context: {
    customer_id: '123',
    environment: 'prod',
  },
});
```

### Updating the configuration programmatically

**Use-cases:**

- Change the locale at run time
- Enabling / Disabling _Auto Open_: automatically opening the editor for anchor tags pointing to PDF files. By default enabled when SimplePDF is added as a script
- Change the company identifier at run time

```javascript
window.simplePDF.setConfig({
  locale: 'fr',
  autoOpen: false,
});
```

### Viewer Mode (Read-Only)

To use SimplePDF as a PDF viewer with all editing features disabled:

```html
<script src="https://unpkg.com/@simplepdf/web-embed-pdf" companyIdentifier="viewer" defer></script>
```

Or programmatically:

```javascript
window.simplePDF.setConfig({ companyIdentifier: 'viewer' });
window.simplePDF.openEditor({ href: 'https://example.com/document.pdf' });
```

See the [main README](../README.md#im-looking-for-a-pdf-viewer-only-can-i-disable-the-editing-features) for more details on what's disabled in viewer mode.
