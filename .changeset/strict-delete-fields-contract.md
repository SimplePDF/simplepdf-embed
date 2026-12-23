---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
'@simplepdf/web-embed-pdf': patch
---

**The editor now refuses a `deleteFields` call with a misspelled key, and the SDK follows its contract.**
- The editor used to ignore an unknown key, so `embed.actions.deleteFields` with only a misspelled one deleted every field. It now answers `bad_request:invalid_value` naming the key, and deletes nothing. A call that carries an extra key next to a correct one is refused too.
- `fieldIds` and `field_ids` are both still accepted, and `deleteFields` without input still deletes every field.
- The exported `DeleteFieldsInput` schema refuses unknown keys, as the editor does, instead of dropping them.
