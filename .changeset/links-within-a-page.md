---
'@simplepdf/embed': patch
'@simplepdf/web-embed-pdf': patch
---

**Links within a page now work as usual when the page's own address ends in `.pdf`, and more PDFs open.**
- On a web page named like a file, such as a wiki's page about a PDF, a link to a section of that page no longer opens the editor.
- A PDF whose site sends its `Content-Type` twice now opens instead of showing an error.
