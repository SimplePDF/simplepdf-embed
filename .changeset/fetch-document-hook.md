---
'@simplepdf/embed': minor
'@simplepdf/web-embed-pdf': minor
---

Add `fetchDocument`: read a PDF the page itself cannot.

A PDF on another site that sends no CORS header is given to the editor by its address, which fails when the site refuses our server or wants a login. `createEmbed({ fetchDocument })` and `window.simplePDF.setConfig({ fetchDocument })` take `({ url, signal }) => Promise<Blob | null>`, asked once the page's own fetch has failed. `null`, a rejection or a file over the 50 MB cap falls back to the editor's `?open` loader, as before. Nothing changes without the option.
