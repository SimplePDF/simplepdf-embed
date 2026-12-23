---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
'@simplepdf/web-embed-pdf': patch
---

**An agent's `deleteFields` call with a misspelled key no longer deletes every field.**
- `deleteFields` deletes every field when it gets no input, and an unknown key was ignored. A model that sent `{ field_ids: [...] }` to the AI SDK or TanStack AI tool, or `{ field_id: ... }` to the WebMCP tool, therefore cleared the document.
- The tool now rejects any key it does not know, with an error naming the key so the model can correct its call: `bad_request:invalid_input` from `routeToolCall`, the tool executors and the WebMCP tool, or the framework's own invalid-input error when `streamText` or `chat` validates the call first. A call that carries an extra key next to a correct one is rejected too.
- `deleteFields` without input still deletes every field, and `embed.actions.deleteFields` and the exported `DeleteFieldsInput` schema are unchanged.
