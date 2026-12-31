# SimplePDF Chrome extension

This repository contains the source code of the SimplePDF Chrome Extension

## How to package the extension (for release)

Run the following command:

```
npm run package
```

The embed library comes from npm (`@simplepdf/web-embed-pdf`): publish the version `package.json` asks for, then update `package-lock.json` (`npm install`) before packaging: `npm ci` refuses one that does not match. The Chrome Web Store upload is manual.

## How a PDF is read

A PDF on another site:

1. `background.js` reads it from the person's browser, with their login on that site. The file goes to the editor in the tab, never through SimplePDF's servers.
2. When that fails, the page tries (`@simplepdf/embed`).
3. When that fails too, the editor is given the address.

A PDF on the page's own site: the page reads it first, with its own login, then `background.js`, then the editor.

A PDF on the person's own disk, opened from the popup: `popup.js` reads it, which needs "Allow access to file URLs" on for the extension. It opens under the name `document.pdf`. A large one takes several seconds, with the popup kept open, and one over 150 MB is refused.

The background read runs only for a link the person clicked or a PDF they opened from the popup, never for a click made by a page's script (`document-fetcher.js`), and hands over nothing but a file with a PDF header in its first 1024 bytes. It relies on the `chrome` editor refusing every request to read a document: a page can post messages to the editor opened over it. Granting the `chrome` portal more operations would let any page read a PDF fetched with the person's login.

The one click does two things a normal link to another site does not: it sends the login cookies a site marks `SameSite=Strict`, and lets the page tell, from the editor's address, whether a PDF came back. The page never gets the file. The editor also tells the page the identifier of the document it opened (`DOCUMENT_LOADED`), the same each time that file is opened: a page can tell that two files are the same. It also tells how many pages the document has and which one is shown (`PAGE_FOCUSED`).

In an Incognito window (when the person allows the extension there) the background read is off: it would send the login of their regular windows. The page and the editor still try.

PDFs built after a form is posted, one-time links and files over 150 MB can still fail.

WebMCP (tools for AI agents) is off: the library turns it on by default, and the `chrome` editor refuses its operations.
