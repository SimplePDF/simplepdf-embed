# SimplePDF for Bubble

Newest first. Each heading is the version number the plugin editor publishes, and the text under it is the description entered when publishing it.

## 1.9.1

Modal mode now names a PDF after its file name as people read it.
- A PDF opened from a link in modal mode is named `My form.pdf`, not `My%20form.pdf`, when it downloads and in your submissions, as in inline mode.

## 1.9.0

Inline mode now opens PDFs that used to show an error.
- Inline mode downloads the PDF in your visitor's browser, as modal mode does: a PDF SimplePDF's servers cannot reach, such as a private file or one on a host only your visitors can reach, now opens in the editor instead of showing an error, as long as your page is allowed to download it.
- A PDF link with its own query parameters (such as a signed link) opens unchanged in inline mode, and the submission context still reaches your submission.
- Changing the button text no longer reloads the inline editor.
- In modal mode, a changed button text now shows on the button.
- Browser AI agents (WebMCP) see the open form's tools in both modes. Reading, filling and submitting the form need your own COMPANY_IDENTIFIER on the Pro plan or above, as for any integration; page images, the document's text, creating fields and downloading also need your app's domain in your allowed origins.
- In modal mode, some submission context values that arrived as an error now arrive intact.
- Spaces around the COMPANY_IDENTIFIER key are ignored. A key with spaces, dots or underscores inside now logs an error in the browser console and opens nothing, in both modes.

## 1.8.2

Published by mistake with 1.9.0's functions and 1.8.1's header: inline mode shows nothing in this version, so upgrade to 1.9.0 or later. Its published description is not recorded here.

## 1.8.1

The live version when the plugin's code moved to this repository; its published description is not recorded here.
