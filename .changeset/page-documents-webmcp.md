---
'@simplepdf/embed': minor
'@simplepdf/web-embed-pdf': minor
---

**An AI agent in your visitor's browser can now list the PDFs on your page, open any of them in SimplePDF, or create a new one. The script tag is all you need.**
- Two new WebMCP tools, there as soon as the page loads: `simplepdf_embed_list_page_documents` and `simplepdf_embed_open_page_document`. The second one opens a PDF of your page by its id, never an address.
- The editor's tools are offered from the start too. Until a PDF is open, they tell the agent to open one first.
- `simplepdf_embed_build_pdf` works on any page: with no PDF open, it opens an empty editor over your page and shows the PDF it creates there.
- The agent also finds PDF links added after the page has loaded, and links that declare a PDF with `type="application/pdf"` or a `download` name ending in `.pdf`. What a visitor's click opens does not change.
- Fixed: a link inside an SVG image stopped the script on the whole page. A script added again on each view of an app takes over the new links every time, not only the first.
- `webmcp="false"` turns all the tools off, and the class `exclude-simplepdf` keeps a link out of the list.
- Two editors with WebMCP on one page: when the first closes, the second now takes over its tools.
- Building on `@simplepdf/embed`? The new `@simplepdf/embed/page-documents` import gives you the same detection and tools.
