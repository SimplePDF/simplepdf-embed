---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**`createEmbed` stops waiting for a document host after 30 seconds without progress.**
- `createEmbed` fetches a `document.url` from your page first. If the host sends nothing for 30 seconds (no headers, or no new bytes), that fetch ends: in an iframe `createEmbed` created, the editor's `?open` loader takes over, as for any failed fetch; on an existing `<iframe>` target, the failure is reported to your logger as `load_document_failed`. A download that keeps receiving bytes is never cut by this deadline (the 50 MB cap still applies).
- A document given as a `file` that cannot be read is now reported to your logger (`load_document_failed`) instead of being dropped silently.
