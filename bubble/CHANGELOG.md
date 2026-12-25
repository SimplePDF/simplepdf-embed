# SimplePDF for Bubble

Newest first. Each heading is the version number the plugin editor publishes, and the text under it is the description entered when publishing it.

## 1.9.0

Inline mode opens PDFs it could not reach, and both modes run SimplePDF's newest embed.
- Inline mode loads the PDF in your page, as modal mode does: a PDF your page can open, such as one your app serves only to signed-in users, opens in the editor instead of showing an error.
- A PDF link with its own query parameters (such as a signed link) opens unchanged in inline mode, and the submission context still reaches your submission. Links relative to your page open too.
- Changing the button text or another field that does not affect the editor no longer reloads the inline editor.
- Browser AI agents (WebMCP) can read, fill and submit the open form, in both modes.
- In modal mode, some submission context values that arrived as an error now arrive intact.
- A COMPANY_IDENTIFIER key with spaces, dots or underscores now logs an error in the browser console and opens nothing, in both modes.

## 1.8.1

The live version when the plugin's code moved to this repository; its published description is not recorded here.
