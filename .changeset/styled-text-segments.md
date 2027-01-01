---
'@simplepdf/embed': minor
'@simplepdf/react-embed-pdf': minor
---

**Your app can now style the text it writes in a document: bold, italic, underline, strikethrough and color.**
- `setFieldValue` and `batchSetFieldValues` take an optional `segments`: the `value` cut into parts, each with its style. Their texts joined are exactly the `value`.
- `createField` takes `segments` too, alone or beside a `value`.
- `getFields` returns the `segments` each text box shows, and `styleable`, which says whether you can send some for that field.
- A `value` sent alone keeps the style when the text is the same, and is plain when it is different, so syncing your data again never wipes a style.
- A field record from `getFields` can be sent back with a new `value`: `{ ...field, value: 'Jane' }`. Read the fields again before the next change, or send `fieldId` and `value` alone.
- In TypeScript, a `FieldRecord` you build by hand, in a test for example, now needs `segments` and `styleable`.
