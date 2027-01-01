---
'@simplepdf/embed': minor
'@simplepdf/web-embed-pdf': minor
---

**Your code can now hand the editor a PDF that the page itself cannot read, such as one behind a login.**
- Pass `fetchDocument` to `createEmbed` or `window.simplePDF.setConfig`. It takes `({ url, signal })` and returns the file as a `Blob`, or `null` to let the editor try another way.
- For a PDF on another site, it is asked first. For one on your own site, your page reads it first, and `fetchDocument` is asked when that fails.
- It can hand over a file of up to 150 MB. An error, an empty file or a larger one moves on to the next way to read it.
- Nothing changes if you do not set it.
