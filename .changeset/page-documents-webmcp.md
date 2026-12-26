---
'@simplepdf/embed': minor
'@simplepdf/web-embed-pdf': minor
---

**An AI agent in your visitor's browser can now list the PDFs on your page and open any of them in SimplePDF. The script tag is all you need.**
- Two new WebMCP tools, there as soon as the page loads: `simplepdf_embed_list_page_documents` and `simplepdf_embed_open_page_document`. The second one opens a PDF of your page by its id, never an address.
- The editor's tools are offered from the start too. Until a PDF is open, they tell the agent to open one first.
- The script tag now also opens PDF links added after the page has loaded, and links that declare a PDF with `type="application/pdf"` or a `download` name ending in `.pdf`.
- A link that looks like a PDF but leads to a web page or a missing file is now left to the browser. This is checked when a visitor reaches for the link, never when the page loads.
- Files your page generates and offers as a download (an "Export PDF" button) keep downloading.
- `webmcp="false"` turns all the tools off, and the class `exclude-simplepdf` keeps a link out of the list.
- Building on `@simplepdf/embed`? The new `@simplepdf/embed/page-documents` import gives you the same detection and tools.
