---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**An action called right after `createEmbed` now waits for the editor instead of being lost.**
- An action called while the editor iframe still boots is held, then posted in call order at the editor's first answer: its `EDITOR_READY` or `DOCUMENT_LOADED` event, or its reply to the bridge's readiness probe. It used to reach an iframe that was not listening yet and fail with `unexpected:timeout` after 60 seconds.
- A held action is never posted into an editor that has not answered. The 60-second timeout counts from the call, time held included: if the editor has not answered by then, the action resolves with `unexpected:timeout`, unposted. The document given to `createEmbed` still gets the full 60 seconds to load once posted.
- The arguments are read when you call the action: changing the object you passed afterwards does not change what is posted.
- An editor that answers may not have loaded its document yet: wait for `DOCUMENT_LOADED` before an action that reads or changes the document.
- Disposing the embed while an action is held resolves it with `unexpected:bridge_disposed`, without posting it.
- In an iframe `createEmbed` created, when the document cannot be fetched from your page, the editor's `?open` loader takes over as soon as the fetch fails, instead of after the editor's first answer.
