---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
---

**Your app can now style the text it writes in a document: bold, italic, underline, strikethrough and color.**
- `setFieldValue`, `batchSetFieldValues` and `createField` take `segments`: the text cut into parts, each with its style. Send it in place of `value`.
- `getFields` returns the `segments` each text box shows, and `styleable`, which says whether you can send some for that field.
- A `value` sent alone keeps the style when the text is the same, and is plain when it is different, so syncing your data again never wipes a style.
- `value` is now optional on `setFieldValue` and `batchSetFieldValues`: send it or `segments`. The editor refuses a write with neither (`bad_request:invalid_value`). Every call you make today still compiles; TypeScript code that reads `value` from `SetFieldValueInput` or `BatchSetFieldValuesInput` now has to handle `undefined`.
- A field record from `getFields` can be sent back with a new `value`: `{ ...field, value: 'Jane' }`. Read the fields again before the next change, or send `fieldId` and `value` alone.
