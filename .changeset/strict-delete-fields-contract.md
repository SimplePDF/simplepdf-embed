---
'@simplepdf/embed': minor
---

**The editor now refuses a `deleteFields` call with a misspelled key, and the SDK follows its contract.**
- The editor used to ignore an unknown key, so `embed.actions.deleteFields` with only a misspelled one deleted every field. It now answers `bad_request:invalid_value`, naming the key in snake_case, and deletes nothing. A call that carries an extra key next to a correct one is refused too.
- The exported `DeleteFieldsInput` schema now refuses unknown keys, `field_ids` included, instead of dropping them: it takes `fieldIds` and `page`.
- The WebMCP tool still takes `fieldIds` or `field_ids`, as does `embed.actions.deleteFields` from untyped code (its type lists `fieldIds`). The WebMCP tool advertises `field_ids` only, and its schema now forbids other keys, so an agent runtime that validates a call first refuses `fieldIds`.
- `deleteFields` without input still deletes every field.
