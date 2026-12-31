document.documentElement.lang = chrome.i18n.getUILanguage();

chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  chrome.scripting.executeScript(
    {
      target: { tabId: tab.id },
      func: () => {
        return { isPDF: document.contentType === 'application/pdf' };
      },
    },
    (tab) => {
      preferencesHeader.textContent = chrome.i18n.getMessage('preferencesHeader');
      autoOpenLabel.textContent = chrome.i18n.getMessage('autoOpenLabel');

      if (!tab) {
        openEditorButton.textContent = chrome.i18n.getMessage('openEditor');
        return;
      }

      const [
        {
          result: { isPDF },
        },
      ] = tab;

      openEditorButton.textContent = isPDF
        ? chrome.i18n.getMessage('editWithSimplePDF')
        : chrome.i18n.getMessage('openEditor');
    },
  );
});

// Same limit as the background's
// CF: background.js
const LOCAL_PDF_SIZE_CAP_BYTES = 150 * 1024 * 1024;

// The editor cannot reach a file on the person's disk. The extension can, once "Allow access to file URLs" is on.
const readLocalPDF = async (url) => {
  const response = await fetch(url);
  const file = new Blob([await response.arrayBuffer()], { type: 'application/pdf' });

  if (file.size > LOCAL_PDF_SIZE_CAP_BYTES) {
    throw new Error('The document is too large');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
};

async function handleOpenEditor() {
  const openEditor = (localPDF) => {
    const currentURL = document.location.href;

    const isPDF = document.contentType === 'application/pdf';

    const href = isPDF ? (localPDF ?? currentURL) : null;

    if (isPDF) {
      window.simplePDFExtension?.allowDocument(currentURL);
    }

    window.simplePDF.setConfig({
      companyIdentifier: 'chrome',
      fetchDocument: window.simplePDFExtension?.fetchDocument,
      webMCP: { enabled: false },
    });
    window.simplePDF.openEditor({ href });
  };

  // Handing over a large file takes seconds, and closing the popup meanwhile stops it
  openEditorButton.disabled = true;

  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['./node_modules/@simplepdf/web-embed-pdf/dist/index.js', './document-fetcher.js'],
    });

    const [{ result: localPDFAddress }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () =>
        document.location.protocol === 'file:' && document.contentType === 'application/pdf'
          ? document.location.href
          : null,
    });

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: openEditor,
      args: [localPDFAddress === null ? null : await readLocalPDF(localPDFAddress)],
    });

    window.close();
  } catch (e) {
    chrome.tabs.create({ url: 'https://simplePDF.com/editor', active: false });
    openEditorButton.style.display = 'none';
    errorDetails.textContent = chrome.i18n.getMessage('unableToOpenInCurrentTab');
    errorMessage.textContent = chrome.i18n.getMessage('openedInOtherTab');

    await fetch('https://chrome.simplePDF.com/graphql', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: 'mutation Track($input: TrackEventInput!) { track(input: $input) }',
        variables: {
          input: {
            type: 'ERROR',
            name: 'Chrome extension error',
            data: JSON.stringify({ name: e.name, message: e.message }),
          },
        },
      }),
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  chrome.storage.local.get('userPreferences', ({ userPreferences }) => {
    const isAutoOpenedDefined = userPreferences && typeof userPreferences.autoOpen !== 'undefined';

    if (isAutoOpenedDefined) {
      autoOpenRadio.checked = userPreferences.autoOpen;
      return;
    }

    autoOpenRadio.checked = false;
  });

  setTimeout(() => {
    toggle.classList.add('withTransition');
  }, 200);
});

const handleChangeAutoOpenPreferences = (e) => {
  const preferences = {
    autoOpen: e.currentTarget.checked,
  };
  chrome.storage.local.set({ userPreferences: preferences });
};

openEditorButton.addEventListener('click', handleOpenEditor);
autoOpenRadio.addEventListener('change', handleChangeAutoOpenPreferences);
