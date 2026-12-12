---
"@simplepdf/embed": patch
---

The pinned editor contract says which operations need an allowlisted origin: reading the document content, page images or the visitor's file, and creating fields (`forbidden:whitelist_required`). Building a PDF and reading the documentation do not. The READMEs, IFRAME.md and the build-with-simplepdf skill say where agents can design a new PDF with `buildPdf` and `getDocumentation`.
