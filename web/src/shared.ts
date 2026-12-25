import { createEmbed, type EmbedDocument, type WebMCPOptions } from '@simplepdf/embed';
import type { ConfigSetter, EditorConfig, EditorContext, Locale } from './types.js';

const MODAL_ID = 'simplePDF_modal' as const;
const MODAL_CLOSE_BUTTON_ID = 'simplePDF_modal_close_button' as const;
const MODAL_STYLE_ID = 'simplePDF_modal_style' as const;
const IFRAME_ID = 'simplePDF_iframe' as const;
const IFRAME_CONTAINER_SELECTOR = `#${MODAL_ID} .simplePDF_iframeContainer`;
const HOST_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const UNEXPECTED_ERROR_INITIALIZATION = 'Unexpected: window.simplePDF not initialized';

const SUPPORTED_LOCALES = {
  de: true,
  en: true,
  es: true,
  fr: true,
  it: true,
  ja: true,
  nl: true,
  pt: true,
} satisfies Record<Locale, true>;

const editorContext: EditorContext = {
  log: (message: string, details: Record<string, unknown>) => {
    const debugAttribute = document.currentScript?.getAttribute('debug');
    const isDebug = debugAttribute !== null && debugAttribute !== undefined;

    if (!isDebug) {
      return;
    }

    console.warn(`@simplepdf/web-embed-pdf: ${message}`, details);
  },
  autoOpenListeners: window.simplePDF?._ctx.listenersMap ?? new Map(),
  activeEmbed: null,
  activeModal: null,
};

const readScriptAttribute = (name: string): string | null => document.currentScript?.getAttribute(name) ?? null;

const isSimplePDFLink = (url: string) => {
  const regex = /^https:\/\/[^.]+\.simplepdf\.com(\/[^\/]+)?\/(form|documents)\/.+/;
  return regex.test(url);
};

const isPDFLink = (url: string): boolean => {
  if (url.toLowerCase().endsWith('.pdf')) {
    return true;
  }

  try {
    return new URL(url).pathname.toLowerCase().endsWith('.pdf');
  } catch {
    return false;
  }
};

const isLocale = (value: string): value is Locale => Object.prototype.hasOwnProperty.call(SUPPORTED_LOCALES, value);

const getLocale = (): Locale => {
  const languageCode = (() => {
    try {
      const locale = new Intl.Locale(document.documentElement.lang);
      return locale.language;
    } catch (e) {
      return null;
    }
  })();

  const inputLocale = window.simplePDF?.config?.locale ?? readScriptAttribute('locale') ?? languageCode ?? 'en';

  return isLocale(inputLocale) ? inputLocale : 'en';
};

const readWebMCPAttribute = (): WebMCPOptions | null => {
  const webMCPAttribute = readScriptAttribute('webmcp');
  switch (webMCPAttribute) {
    case null:
      return null;
    case '':
    case 'true':
      return { enabled: true };
    case 'false':
      return { enabled: false };
    default:
      console.error(
        `@simplepdf/web-embed-pdf: webmcp="${webMCPAttribute}" is neither "true" nor "false", WebMCP is turned off`,
      );
      return { enabled: false };
  }
};

const scriptBaseDomain = readScriptAttribute('baseDomain');
const scriptWebMCP = readWebMCPAttribute();

export const config: EditorConfig = {
  locale: getLocale(),
  companyIdentifier: window.simplePDF?.config?.companyIdentifier ?? readScriptAttribute('companyIdentifier') ?? 'embed',
  autoOpen: false,
  ...(scriptBaseDomain !== null ? { baseDomain: scriptBaseDomain } : {}),
  ...(scriptWebMCP !== null ? { webMCP: scriptWebMCP } : {}),
};

export const setConfig: ConfigSetter = (params) => {
  if (!window.simplePDF) {
    throw Error(UNEXPECTED_ERROR_INITIALIZATION);
  }

  editorContext.log('Update config', params);

  if (params.autoOpen !== undefined) {
    if (params.autoOpen) {
      enableAutoOpen();
    } else {
      disableAutoOpen();
    }
    config.autoOpen = params.autoOpen;
  }
  if (params.companyIdentifier !== undefined) {
    config.companyIdentifier = params.companyIdentifier;
  }
  if (params.locale !== undefined) {
    config.locale = params.locale;
  }
  if (params.baseDomain !== undefined) {
    config.baseDomain = params.baseDomain;
  }
  if (params.webMCP !== undefined) {
    config.webMCP = params.webMCP;
  }

  return config;
};

export const getSimplePDFElements = (document: Document): Element[] => {
  const getAnchors = (): HTMLAnchorElement[] => {
    const anchors = Array.from(document.getElementsByTagName('a'));

    const anchorsWithPDF = anchors.filter((anchor) => {
      if (anchor.classList.contains('exclude-simplepdf')) {
        return false;
      }

      return isPDFLink(anchor.href) || anchor.classList.contains('simplepdf') || isSimplePDFLink(anchor.href);
    });

    return anchorsWithPDF;
  };

  const getNonAnchors = (): Element[] => {
    const nonAnchorElements = Array.from(document.getElementsByClassName('simplepdf')).filter(
      (element) => !isAnchor(element),
    );

    return nonAnchorElements;
  };

  return [...getNonAnchors(), ...getAnchors()];
};

const removeModal = (): void => {
  document.getElementById(MODAL_ID)?.remove();
  document.getElementById(MODAL_STYLE_ID)?.remove();
  document.body.style.overflow = 'initial';
};

export const closeEditor = (): void => {
  editorContext.activeEmbed?.lifecycle.dispose();
  editorContext.activeEmbed = null;
  editorContext.activeModal = null;
  removeModal();
};

// The script tag and openEditor take untyped input; the core accepts absolute http(s) URLs, data
// URLs and Blobs, so a relative, data: or blob: href is turned into the matching document.
const resolveEmbedDocument = (href: string | null): Promise<EmbedDocument | undefined> =>
  Promise.resolve().then((): EmbedDocument | undefined | Promise<EmbedDocument> => {
    if (!href) {
      return undefined;
    }

    const documentUrl = new URL(href, document.baseURI);
    switch (documentUrl.protocol) {
      case 'data:':
        return { dataUrl: documentUrl.href };
      case 'blob:':
        return fetch(href)
          .then((response) => response.blob())
          .then((file) => ({ file }));
      case 'http:':
      case 'https:': {
        const encodedName = documentUrl.pathname.substring(documentUrl.pathname.lastIndexOf('/') + 1);
        const decodedName = ((): string => {
          try {
            return decodeURIComponent(encodedName);
          } catch {
            return encodedName;
          }
        })();
        const name = decodedName.substring(decodedName.lastIndexOf('/') + 1);
        return name === '' ? { url: documentUrl.href } : { url: documentUrl.href, name };
      }
      default:
        // A `simplepdf` element whose href is not a document (javascript:, mailto:) opens an empty editor.
        return undefined;
    }
  });

// The core compares the editor's messages against the origin it builds from `baseDomain`, so the
// value is canonicalized the way the browser writes the iframe's origin (lowercase, default and
// zero-padded ports dropped) and anything beyond a host and a port is refused.
const normalizeBaseDomain = (
  baseDomain: unknown,
):
  | { success: true; data: string | null }
  | { success: false; error: { code: 'not_a_domain_name'; message: string } } => {
  if (baseDomain === undefined || baseDomain === null) {
    return { success: true, data: null };
  }

  const notADomainName = (): { success: false; error: { code: 'not_a_domain_name'; message: string } } => ({
    success: false,
    error: { code: 'not_a_domain_name', message: `baseDomain '${String(baseDomain)}' is not a domain name` },
  });
  if (typeof baseDomain !== 'string') {
    return notADomainName();
  }

  const parsedBaseDomain = ((): URL | null => {
    try {
      return new URL(`https://${baseDomain}`);
    } catch {
      return null;
    }
  })();
  const isHostOnly =
    parsedBaseDomain !== null &&
    parsedBaseDomain.username === '' &&
    parsedBaseDomain.password === '' &&
    parsedBaseDomain.pathname === '/' &&
    parsedBaseDomain.search === '' &&
    parsedBaseDomain.hash === '' &&
    HOST_NAME_PATTERN.test(parsedBaseDomain.hostname);
  if (parsedBaseDomain === null || !isHostOnly) {
    return notADomainName();
  }

  const port = parsedBaseDomain.port === '80' ? '' : parsedBaseDomain.port;
  return { success: true, data: port === '' ? parsedBaseDomain.hostname : `${parsedBaseDomain.hostname}:${port}` };
};

const MODAL_HTML = `
    <style id="${MODAL_STYLE_ID}">
      .simplePDF_container {
        user-select: none;
        position: fixed;
        display: flex;
        box-sizing: border-box;
        align-items: center;
        justify-content: center;

        height: 100vh;
        width: 100%;
        z-index: 2147483647;
        padding: 16px;
        top: 0;
        left: 0;
        background: rgba(0, 0, 0, 0.4);
      }

      .simplePDF_content {
        width: 100%;
        height: 100%;
        position: relative;
        box-sizing: border-box;
      }

      .simplePDF_iframeContainer {
        overflow: hidden;
        background: #f1f7ff;
        border-radius: 6px;
        width: 100%;
        height: 100%;
      }

      .simplePDF_iframe {
        border: none;
        border-radius: 6px;
        width: 100%;
        height: 100%;
      }

      .simplePDF_close {
        z-index: 1;
        position: absolute;
        top: -12px;
        right: -12px;

        border: none;
        padding: 6px;
        border-radius: 50px;

        display: flex;
        align-items: center;
        justify-content: center;

        box-shadow: 0 1px 3px rgb(0 0 0 / 10%), 0 1px 2px rgb(0 0 0 / 24%);

        cursor: pointer;
        background: #ff5959;
        text-shadow: 1px 1px #243889;
      }

      .simplePDF_close svg {
          fill: white;
          width: 14px;
          height: 14px;
      }

      .simplePDF_close:hover {
          box-shadow: 0 2px 4px rgb(0 0 0 / 10%), 0 4px 4px rgb(0 0 0 / 24%);
      }
  </style>
  <div class="simplePDF_container" aria-modal="true" id="${MODAL_ID}">
    <div class="simplePDF_content">
      <button id="${MODAL_CLOSE_BUTTON_ID}" class="simplePDF_close" aria-label="Close PDF editor modal">
        <svg height="512" viewBox="0 0 512 512" width="512" xml-space="preserve" xmlns="http://www.w3.org/2000/svg">
          <path d="M443.6 387.1 312.4 255.4l131.5-130c5.4-5.4 5.4-14.2 0-19.6l-37.4-37.6c-2.6-2.6-6.1-4-9.8-4-3.7 0-7.2 1.5-9.8 4L256 197.8 124.9 68.3c-2.6-2.6-6.1-4-9.8-4-3.7 0-7.2 1.5-9.8 4L68 105.9c-5.4 5.4-5.4 14.2 0 19.6l131.5 130L68.4 387.1c-2.6 2.6-4.1 6.1-4.1 9.8 0 3.7 1.4 7.2 4.1 9.8l37.4 37.6c2.7 2.7 6.2 4.1 9.8 4.1 3.5 0 7.1-1.3 9.8-4.1L256 313.1l130.7 131.1c2.7 2.7 6.2 4.1 9.8 4.1 3.5 0 7.1-1.3 9.8-4.1l37.4-37.6c2.6-2.6 4.1-6.1 4.1-9.8-.1-3.6-1.6-7.1-4.2-9.7z" />
        </svg>
      </button>
      <div class="simplePDF_iframeContainer">
      </div>
    </div>
  </div>
 `;

const isArrayValue = (value: unknown): value is readonly unknown[] => Array.isArray(value);

const snapshotWebMCP = (options: WebMCPOptions | undefined): WebMCPOptions | undefined => {
  if (typeof options !== 'object' || options === null || isArrayValue(options)) {
    return options;
  }
  // Other keys travel as their descriptors, never read: the core refuses an unknown key by its name alone.
  const { enabled: _enabled, exclude: _exclude, ...otherKeys } = Object.getOwnPropertyDescriptors(options);
  const carried = Object.defineProperties({}, otherKeys);
  if (!('exclude' in options)) {
    return Object.assign(carried, { enabled: options.enabled });
  }
  const { enabled, exclude } = options;
  return Object.assign(carried, { enabled, exclude: isArrayValue(exclude) ? exclude.slice() : exclude });
};

// setConfig returns the live config: the editor being opened keeps the settings of the call, each read once
const snapshotEditorConfig = (
  current: EditorConfig,
):
  | { success: true; data: Pick<EditorConfig, 'baseDomain' | 'companyIdentifier' | 'locale' | 'webMCP'> }
  | { success: false; error: { code: 'unreadable_config'; message: string } } => {
  try {
    const { baseDomain, companyIdentifier, locale, webMCP } = current;
    return { success: true, data: { baseDomain, companyIdentifier, locale, webMCP: snapshotWebMCP(webMCP) } };
  } catch {
    return { success: false, error: { code: 'unreadable_config', message: 'the configuration could not be read' } };
  }
};

export const openEditor = ({ href, context }: { href: string | null; context?: Record<string, unknown> }): void => {
  const { log } = editorContext;

  if (document.getElementById(MODAL_ID)) {
    log('Editor already opened', {});
    return;
  }

  const snapshot = snapshotEditorConfig(window.simplePDF?.config ?? config);
  if (!snapshot.success) {
    console.error(`@simplepdf/web-embed-pdf: ${snapshot.error.message}`);
    return;
  }
  const editorConfig = snapshot.data;
  const baseDomain = normalizeBaseDomain(editorConfig.baseDomain);
  if (!baseDomain.success) {
    console.error(`@simplepdf/web-embed-pdf: ${baseDomain.error.message}`);
    return;
  }

  log('Creating the modal', { companyIdentifier: editorConfig.companyIdentifier, href });
  editorContext.activeEmbed?.lifecycle.dispose();
  editorContext.activeEmbed = null;
  document.body.style.overflow = 'hidden';
  document.body.insertAdjacentHTML('beforebegin', MODAL_HTML);
  document.getElementById(MODAL_CLOSE_BUTTON_ID)?.addEventListener('click', closeEditor);
  const modal = {};
  editorContext.activeModal = modal;

  resolveEmbedDocument(href)
    .then((embedDocument) => {
      if (editorContext.activeModal !== modal) {
        return;
      }

      editorContext.activeEmbed = createEmbed({
        target: IFRAME_CONTAINER_SELECTOR,
        companyIdentifier: editorConfig.companyIdentifier.toLowerCase(),
        baseDomain: baseDomain.data ?? undefined,
        locale: editorConfig.locale,
        context,
        document: embedDocument,
        iframeAttrs: { className: 'simplePDF_iframe' },
        webMCP: editorConfig.webMCP ?? { enabled: true },
      });
      document.querySelector(`${IFRAME_CONTAINER_SELECTOR} iframe`)?.setAttribute('id', IFRAME_ID);
    })
    .catch((error: unknown) => {
      console.error('@simplepdf/web-embed-pdf: the editor could not open', error);
      if (editorContext.activeModal === modal) {
        closeEditor();
      }
    });
};

const isAnchor = (element: HTMLAnchorElement | Element): element is HTMLAnchorElement => element.hasAttribute('href');

const getListenersCount = (): number => editorContext.autoOpenListeners.size;

const enableAutoOpen = () => {
  const listenersCount = getListenersCount();
  if (listenersCount > 0) {
    editorContext.log('Listeners already attached', { listenersCount });
    return;
  }

  const elements = getSimplePDFElements(document);

  editorContext.log('Attaching listeners to anchors', {
    anchorsCount: elements.length,
  });

  elements.forEach((element) => {
    const handler: EventListenerOrEventListenerObject = (e) => {
      e.preventDefault();
      openEditor({ href: isAnchor(element) ? element.href : null });
    };

    element.addEventListener('click', handler);

    editorContext.autoOpenListeners.set(element, handler);
  });
};

const disableAutoOpen = () => {
  const listenersCount = getListenersCount();

  if (listenersCount === 0) {
    editorContext.log('No listeners to remove', {});
    return;
  }

  editorContext.log('Removing listeners', { listenersCount });

  editorContext.autoOpenListeners.forEach((handler, element) => {
    element.removeEventListener('click', handler);
  });
  editorContext.autoOpenListeners.clear();
};
