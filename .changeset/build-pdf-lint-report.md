---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
---

**A successful `buildPdf` result now types the layout report the editor returns with it, `lint`.**
- `BuildPdfOutput` gains an optional `lint`: its `coverage` (`complete`, `partial` with the `skipped` checks, or `unavailable` with a `reason`), its findings (each with a `rule`, `severity`, 1-based `page`, `hint` and boxes in PDF points from the page's top left) and an `omittedFindingCount`. The report is advisory: a finding never blocks the build.
- `lint` is optional because a result from an editor older than the report has none; treat a missing report as unchecked.
- The WebMCP `simplepdf_embed_build_pdf` tool returns the report, wire-shaped, in its text block, with or without the preview image.
- The `buildPdf` tool description now tells an agent to check the report and rebuild.
