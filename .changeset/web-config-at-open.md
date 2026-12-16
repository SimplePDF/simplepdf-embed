---
'@simplepdf/web-embed-pdf': patch
---

`openEditor` opens with the configuration current when it is called. A `setConfig` call made while the editor is still opening no longer changes the company, locale, base domain or WebMCP setting of that editor.
