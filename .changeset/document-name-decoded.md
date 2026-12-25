---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
'@simplepdf/web-embed-pdf': patch
---

**A document opened from a link without a name now shows its file name readable, not percent-encoded.**
- A link such as `https://example.com/My%20form.pdf` used to name the document `My%20form.pdf` in the editor, its download and its submission; it is now named `My form.pdf`.
- A name you pass yourself is used exactly as given, as before.
