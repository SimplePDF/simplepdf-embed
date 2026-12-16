---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
---

**An action sent to an editor that `createEmbed` then reloads now ends at once with `unexpected:editor_reloaded`.**
- When the document given to `createEmbed` cannot be fetched from your page, the editor reloads through its `?open` loader. An action it had already received used to wait 60 seconds for `unexpected:timeout`; it now resolves at once with the new code `unexpected:editor_reloaded`.
- The action is never sent again: the previous page may have run it, so check the editor's state before retrying an irreversible one such as `submit`. Actions not yet sent to the editor are unaffected.
- `BridgeErrorCode` gains `unexpected:editor_reloaded`: code that switches on error codes exhaustively should handle it.
