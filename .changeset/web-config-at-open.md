---
'@simplepdf/web-embed-pdf': patch
---

**`openEditor` uses the configuration in effect when it is called.**
- A `setConfig` call, or a change made to the config `setConfig` returns, while the editor is still opening no longer changes that editor's company, locale or WebMCP settings (WebMCP exclusions included).
