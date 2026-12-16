---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**A document you load yourself is no longer replaced by the one given to `createEmbed`.**
- Calling `loadDocument` (or an agent calling the `simplepdf_embed_load_document` WebMCP tool) ends the initial document load: a slow host fetch no longer posts the initial document over yours and its edits, and a failed one no longer reloads the editor through `?open`.
- If the initial document was already sent to the editor, it loads first and yours replaces it, as before.
