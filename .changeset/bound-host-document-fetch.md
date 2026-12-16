---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**A document URL whose host stops sending no longer leaves the editor loading forever.**
- `createEmbed` fetches a `document.url` from your page first. If the host sends nothing for 30 seconds (no headers, or no new bytes), that fetch ends: in an iframe `createEmbed` created, the editor's `?open` loader takes over, as for any failed fetch; on an existing `<iframe>` target, the failure is reported to your logger as `load_document_failed`. A download that keeps receiving bytes is never cut.
- A document given as a `file` that cannot be read is now reported to your logger (`load_document_failed`) instead of being dropped silently.
