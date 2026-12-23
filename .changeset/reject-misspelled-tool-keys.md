---
'@simplepdf/embed': patch
---

**A misspelled key in a `deleteFields` tool call no longer deletes every field.**
- The agent tools (`@simplepdf/embed/tools`, `/ai-sdk`, `/tanstack-ai`, `/schemas`) dropped keys they did not know. A model that sent `{ field_ids: [...] }` instead of `{ fieldIds: [...] }` therefore asked for "no fields listed", which deletes every field of the document.
- `deleteFields` and `getDocumentContent`, whose keys are all optional, now reject an unknown key with `bad_request:invalid_input`, naming the key, so the model can correct its call.
- `deleteFields({})` still deletes every field, and calling `embed.actions` directly is unchanged.
