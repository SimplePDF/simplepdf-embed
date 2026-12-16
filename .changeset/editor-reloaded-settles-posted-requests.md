---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
---

**An action sent to an editor that `createEmbed` then reloads now ends at once with `unexpected:editor_reloaded`.**
- When the document given to `createEmbed` cannot be fetched from your page, the editor reloads through its `?open` loader. An action already sent to it, with no reply yet, used to wait out its 60-second timeout for `unexpected:timeout`; it now resolves at once with the new code `unexpected:editor_reloaded` (one already past its timeout still resolves `unexpected:timeout`).
- The action is never sent again: the previous page may already have run it. Never retry an irreversible one such as `submit` automatically; confirm the original outcome independently (a submission is confirmed by `SUBMISSION_SENT`, or by your own records). Actions not yet sent to the editor are unaffected.
- `BridgeErrorCode` gains `unexpected:editor_reloaded`: code that switches on error codes exhaustively should handle it.
