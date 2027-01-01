// Runs in the page's isolated world, beside the embed script: reads a PDF of another site through the
// extension, whose request is not subject to CORS and carries the person's own login.
//
// Only a PDF the person asked for is read: a page can call `click()` on a link, or an agent open one,
// and neither may make the extension send the person's cookies.
(() => {
  const isAlreadyInstalled = typeof window.simplePDFExtension?.openFromPopup === 'function';

  if (isAlreadyInstalled) {
    return;
  }

  // A plain loop: `Uint8Array.from` with a callback is many times slower, and this runs on the page's thread.
  const decodeBase64 = (encoded) => {
    const text = atob(encoded);
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; index += 1) {
      bytes[index] = text.charCodeAt(index);
    }
    return bytes;
  };

  const createDocumentReader =
    (allowedURL) =>
    ({ url, signal }) => {
      if (url !== allowedURL || signal.aborted) {
        return Promise.resolve(null);
      }

      return new Promise((resolve) => {
        const port = chrome.runtime.connect({ name: 'fetch-document' });
        const chunks = [];

        // The signal outlives the read, for as long as the editor is open: nothing it holds may keep the file.
        const settle = (file) => {
          signal.removeEventListener('abort', cancel);
          chunks.length = 0;
          port.disconnect();
          resolve(file);
        };
        const cancel = () => settle(null);

        port.onMessage.addListener((message) => {
          switch (message.type) {
            case 'chunk':
              chunks.push(decodeBase64(message.data));
              return;
            case 'done':
              settle(new Blob(chunks, { type: 'application/pdf' }));
              return;
            case 'failed':
              settle(null);
              return;
          }
        });
        // The background was stopped, or the extension updated, before the end of the file.
        port.onDisconnect.addListener(cancel);
        signal.addEventListener('abort', cancel);
        port.postMessage({ url });
      });
    };

  const findClickedLink = () => {
    const event = window.event;

    if (event?.type !== 'click' || !event.isTrusted) {
      return null;
    }

    return event.composedPath().find((element) => element instanceof HTMLAnchorElement && element.hasAttribute('href'));
  };

  const popupRequest = { url: null };

  // The embed script reads its settings once, as it opens an editor and within the click that opens it: each editor
  // gets the right to read the one link just clicked, and nothing is left for a later click made by a script.
  Object.defineProperty(window.simplePDF.config, 'fetchDocument', {
    enumerable: true,
    get: () => createDocumentReader(popupRequest.url ?? findClickedLink()?.href ?? null),
  });

  const openFromPopup = ({ href }) => {
    popupRequest.url = document.location.href;
    try {
      window.simplePDF.openEditor({ href });
    } finally {
      popupRequest.url = null;
    }
  };

  window.simplePDFExtension = { openFromPopup };
})();
