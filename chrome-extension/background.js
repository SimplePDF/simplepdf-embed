importScripts('./capped-read.js');

// User preferences change
chrome.storage.onChanged.addListener((changes, areaName) => {
  const hasPreferencesChanged = areaName === 'local' && changes.userPreferences;

  if (!hasPreferencesChanged) {
    return;
  }

  toggleAutoOpenPDFLinksOnCurrentTab();
});

// Current tab switch
chrome.tabs.onActivated.addListener(() => {
  toggleAutoOpenPDFLinksOnCurrentTab();
});

// Current tab URL change
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') {
    return;
  }

  toggleAutoOpenPDFLinksOnCurrentTab();
});

function toggleAutoOpenPDFLinksOnCurrentTab() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const currentTab = tabs[0];

    if (!currentTab || !currentTab.id || !currentTab.url) {
      return;
    }

    const isUnsupportedURL = currentTab.url.startsWith('chrome://') || currentTab.url.startsWith('edge://');

    if (isUnsupportedURL) {
      return;
    }

    chrome.storage.local.get('userPreferences', ({ userPreferences }) => {
      const preferences = userPreferences ?? { autoOpen: false };

      chrome.scripting.executeScript(
        {
          target: { tabId: currentTab.id },
          files: ['./node_modules/@simplepdf/web-embed-pdf/dist/index.js', './document-fetcher.js'],
        },
        () => {
          if (chrome.runtime.lastError) {
            return;
          }

          chrome.scripting.executeScript({
            target: { tabId: currentTab.id },
            func: (preferences) => {
              if (!window.simplePDF) {
                return;
              }

              window.simplePDF.setConfig({
                autoOpen: preferences.autoOpen,
                companyIdentifier: 'chrome',
                webMCP: { enabled: false },
              });
            },
            args: [preferences],
          });
        },
      );
    });
  });
}

// Same as the embed script's, headers and each chunk counting as progress
// CF: embed/src/mount.ts
const FETCH_STALL_MS = 30_000;
// Chrome stops a service worker after 30 s without an extension event or API call, and a pending `fetch` is neither.
const KEEP_ALIVE_MS = 20_000;
// A PDF's header can follow other bytes, and ends within the first 1024.
const PDF_HEADER_SEARCH_BYTES = 1024;
// `String.fromCharCode` takes each byte as an argument, and engines limit how many.
const ENCODED_SLICE_BYTES = 32 * 1024;

const readBytesAsText = (bytes) => {
  const slices = [];
  for (let start = 0; start < bytes.length; start += ENCODED_SLICE_BYTES) {
    slices.push(String.fromCharCode(...bytes.subarray(start, start + ENCODED_SLICE_BYTES)));
  }
  return slices.join('');
};

const concatBytes = (first, second) => {
  const joined = new Uint8Array(first.length + second.length);
  joined.set(first);
  joined.set(second, first.length);
  return joined;
};

// Nothing is handed over before the PDF header is found: a renderer that asks for another page or data of the site
// gets it only when it holds that text.
async function sendDocument({ port, url, controller }) {
  const isWebAddress = ['http:', 'https:'].includes(new URL(url).protocol);

  if (!isWebAddress) {
    throw new Error('Not a web address');
  }

  const watchdog = { id: setTimeout(() => controller.abort(), FETCH_STALL_MS) };
  const reportProgress = () => {
    clearTimeout(watchdog.id);
    watchdog.id = setTimeout(() => controller.abort(), FETCH_STALL_MS);
  };

  const keepAliveId = setInterval(() => chrome.runtime.getPlatformInfo(), KEEP_ALIVE_MS);

  try {
    const response = await fetch(url, { credentials: 'include', signal: controller.signal });
    reportProgress();

    if (!response.ok || !response.body) {
      throw new Error(`The site answered ${response.status}`);
    }

    let isPDF = false;
    let unsentHeader = new Uint8Array();

    await readCapped({
      response,
      onChunk: (chunk) => {
        reportProgress();

        if (isPDF) {
          port.postMessage({ type: 'chunk', data: btoa(readBytesAsText(chunk)) });
          return;
        }

        unsentHeader = concatBytes(unsentHeader, chunk);
        isPDF = readBytesAsText(unsentHeader.subarray(0, PDF_HEADER_SEARCH_BYTES)).includes('%PDF-');

        if (isPDF) {
          port.postMessage({ type: 'chunk', data: btoa(readBytesAsText(unsentHeader)) });
          return;
        }

        if (unsentHeader.length >= PDF_HEADER_SEARCH_BYTES) {
          throw new Error('Not a PDF');
        }
      },
    });

    if (!isPDF) {
      throw new Error('Not a PDF');
    }

    port.postMessage({ type: 'done' });
  } finally {
    clearInterval(keepAliveId);
    clearTimeout(watchdog.id);
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'fetch-document') {
    return;
  }

  // One worker serves both kinds of window, with the cookies of the regular one: an Incognito tab would be logged in as
  // the person it hides.
  if (port.sender?.tab?.incognito) {
    port.postMessage({ type: 'failed' });
    return;
  }

  const controller = new AbortController();
  port.onDisconnect.addListener(() => controller.abort());
  port.onMessage.addListener(({ url }) => {
    sendDocument({ port, url, controller }).catch(() => {
      controller.abort();

      try {
        port.postMessage({ type: 'failed' });
      } catch {
        // The page closed the editor, or left: nobody is waiting for the answer.
      }
    });
  });
});
