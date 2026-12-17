---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**An action called while `createEmbed` reloads the editor is now held, not sent at once.**
- When the document given to `createEmbed` cannot be fetched from your page, the editor reloads through its `?open` loader. An action called during that reload used to be sent at once, into the page being replaced or into the new one before it listened, and waited 60 seconds for `unexpected:timeout`. It is now held until the reloaded editor sends `DOCUMENT_LOADED`, or until the editor answers once the iframe's next `load` event has fired, and keeps its 60-second deadline.
- In Chromium, a page still loading when the reload starts can fire that `load` event first; the held action can then be sent to that page.
