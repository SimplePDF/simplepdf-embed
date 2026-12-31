---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
---

**Your app can now style the text it writes in a document: bold, italic, underline, strikethrough and color.**
- `setFieldValue`, `batchSetFieldValues` and `createField` take `segments`: the text cut into parts, each with its style. Send it in place of `value`.
- `getFields` returns the `segments` each text box shows, and `styleable`, which says whether you can send some for that field.
- A `value` sent alone keeps the style when the text is the same, and is plain when it is different, so syncing your data again never wipes a style.
- `value` is now optional on `setFieldValue` and `batchSetFieldValues` when `segments` is there. A call without either is refused with `bad_request:invalid_value`.
