// Runs in the page's isolated world, beside the embed script: reads a PDF of another site through the
// extension, whose request is not subject to CORS and carries the person's own login.
//
// Only a PDF the person asked for is read: a page can call `click()` on a link, or an agent open one,
// and neither may make the extension send the person's cookies.
(() => {
  const isAlreadyInstalled = typeof window.simplePDFExtension?.fetchDocument === 'function';

  if (isAlreadyInstalled) {
    return;
  }

  const requested = { url: null };

  const allowDocument = (url) => {
    requested.url = new URL(url, document.baseURI).href;
  };

  // A plain loop: `Uint8Array.from` with a callback is many times slower, and this runs on the page's thread.
  const decodeBase64 = (encoded) => {
    const text = atob(encoded);
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; index += 1) {
      bytes[index] = text.charCodeAt(index);
    }
    return bytes;
  };

  const fetchDocument = ({ url, signal }) => {
    const isRequested = requested.url === url;
    requested.url = null;

    if (!isRequested || signal.aborted) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const port = chrome.runtime.connect({ name: 'fetch-document' });
      const chunks = [];

      const settle = (file) => {
        port.disconnect();
        resolve(file);
      };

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
      port.onDisconnect.addListener(() => resolve(null));
      signal.addEventListener('abort', () => settle(null), { once: true });
      port.postMessage({ url });
    });
  };

  window.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted) {
        return;
      }

      const link = event
        .composedPath()
        .find((element) => element instanceof HTMLAnchorElement && element.hasAttribute('href'));

      if (link) {
        requested.url = link.href;
      }
    },
    { capture: true },
  );

  window.simplePDFExtension = { allowDocument, fetchDocument };
})();
