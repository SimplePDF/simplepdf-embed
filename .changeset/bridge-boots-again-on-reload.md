---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**An action called while `createEmbed` reloads the editor now waits for the reloaded editor.**
- When the document given to `createEmbed` cannot be fetched from your page, the editor reloads through its `?open` loader. An action called during that reload used to be sent into the page being replaced, or into the new one before it listened, and waited 60 seconds for `unexpected:timeout`. It is now held, and sent once the reloaded editor answers, as at startup.
- Nothing the page being replaced still sends can release it early.
