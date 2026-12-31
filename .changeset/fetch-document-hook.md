---
'@simplepdf/embed': minor
'@simplepdf/web-embed-pdf': minor
---

Add `fetchDocument`: read a PDF the page itself cannot.

A PDF on another site that sends no CORS header is given to the editor by its address, which fails when the site refuses our server or wants a login. `createEmbed({ fetchDocument })` and `window.simplePDF.setConfig({ fetchDocument })` take `({ url, signal }) => Promise<Blob | null>`, asked before the page's own fetch for a PDF on another origin, and after it for one on the page's origin. It can hand over up to 150 MB. `null`, a rejection, an empty file or a larger one moves on to the next reader, the editor's `?open` loader coming last. Nothing changes without the option.
