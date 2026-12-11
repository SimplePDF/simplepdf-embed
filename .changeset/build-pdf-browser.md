---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
---

**Build and revise PDFs directly in the browser editor.**
- Use typed JavaScript and React methods for PDF building and task documentation.
- View the first-page preview with the build result and inspect other open-document pages by page number. WebMCP returns each preview as a native image.
- With WebMCP turned on (on by default only in the script tag), browser agents get two more tools: `simplepdf_embed_build_pdf` and `simplepdf_embed_get_documentation`.
- Errors can now carry three new categories, `conflict:`, `not_found:` and `resource:`, and submitting a recipient link that was already used returns `forbidden:recipient_link_used`. Code that switches on error codes should handle these.
- The TanStack AI tools now need `@tanstack/ai` 1.13.1 or later. Tool calls that send `null` for optional fields they leave out, as OpenAI strict mode does, now pass validation instead of failing.
- The agentic tools now need zod 4.6.7 or later: `@simplepdf/embed`'s `/schemas`, `/tools`, `/ai-sdk` and `/tanstack-ai` entry points, and `@simplepdf/react-embed-pdf`'s `/ai-sdk` and `/tanstack-ai`.
