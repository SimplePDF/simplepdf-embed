---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
'@simplepdf/web-embed-pdf': patch
---

**Some `context` values that failed to reach the submission now arrive intact.**
- They used to arrive on the submission as an `invalid_submission_context` error instead of your data, or were dropped on a recipient link that has its own context: the values whose Base64 form had a `/` or a `+` and no `=` padding at the end, such as `{ "ref": "ctx-10?>" }`.
- The editor URL now carries `context` encoded once, the same way as a `?context=` you add to an editor link yourself.
