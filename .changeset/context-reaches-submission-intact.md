---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
'@simplepdf/web-embed-pdf': patch
---

**The `context` you pass to the editor now reaches every submission intact.**
- Some `context` values used to arrive on the submission as an `invalid_submission_context` error instead of your data: those whose encoded form had a `/` or a `+` and no `=` padding at the end, such as `{ "ref": "invoice-42?>" }`.
- The editor URL now carries `context` encoded once, the same way as a `?context=` you add to an editor link yourself.
