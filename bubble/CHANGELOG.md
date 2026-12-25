# SimplePDF for Bubble

Newest first. Each heading is the version number the plugin editor publishes, and the text under it is the description entered when publishing it.

## 1.9.0

Inline mode now opens PDFs that used to show an error.
- Inline mode loads the PDF in your page, as modal mode does: a PDF stored in your Bubble app, or on any host your page can download from, now opens in the editor instead of showing an error, even when SimplePDF's servers cannot reach it.
- A PDF link with its own query parameters (such as a signed link) opens unchanged in inline mode, and the submission context still reaches your submission.
- Changing the button text no longer reloads the inline editor.
- In modal mode, a changed button text now shows on the button.
- Browser AI agents (WebMCP) see the open form's tools in both modes. Reading, filling and submitting the form need your own COMPANY_IDENTIFIER on the Pro plan or above, as for any integration; page images and the document's text also need your app's domain in your allowed origins.
- In modal mode, some submission context values that arrived as an error now arrive intact.
- Spaces around the COMPANY_IDENTIFIER key are ignored. A key with spaces, dots or underscores inside now logs an error in the browser console and opens nothing, in both modes.

## 1.8.1

The live version when the plugin's code moved to this repository; its published description is not recorded here.
