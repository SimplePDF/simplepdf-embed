---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
'@simplepdf/web-embed-pdf': minor
---

**Build and revise PDFs directly in the browser editor.**
- Use typed JavaScript and React methods for PDF building and task documentation.
- View the first-page preview with the build result and inspect other open-document pages by page number. WebMCP returns each preview as a native image.
- With WebMCP on (the script tag's default), browser agents get two more tools: `simplepdf_embed_build_pdf` and `simplepdf_embed_get_documentation`.
- Errors can now carry three new categories, `conflict:`, `not_found:` and `resource:`, and submitting a recipient link that was already used returns `forbidden:recipient_link_used`. Code that switches on error codes should handle these.
- TanStack AI tools now work with OpenAI models when the model leaves optional fields out. Those calls used to fail input validation.
