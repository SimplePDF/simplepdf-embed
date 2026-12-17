---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
---

**A successful `buildPdf` result now types the layout report the editor returns with it, `lint`.**
- `BuildPdfOutput` gains an optional `lint`. A `complete` or `partial` report (which adds the `skipped` checks) carries `findings` and, when some were left out, `omittedFindingCount`; an `unavailable` one carries only a `reason`. Each finding has a `rule`, `severity`, 1-based `page` and `hint`, and every rule but `blank_page` adds boxes in PDF points from the page's top left. The report is advisory: a finding never blocks the build.
- `lint` is optional because a result from an editor older than the report has none; treat a missing report as unchecked.
- As before, the WebMCP `simplepdf_embed_build_pdf` tool passes the editor's report through wire-shaped in its text block, with or without the preview image.
- The `buildPdf` tool description now tells an agent to check the report and rebuild.
