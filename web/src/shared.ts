import { type BridgeResult, createEmbed, type EmbedDocument, NOOP_LOGGER, type WebMCPOptions } from '@simplepdf/embed';
import {
  classifyPageElement,
  hasPDFPath,
  PAGE_ELEMENT_SELECTOR,
  type PageElement,
  registerPageTools,
} from '@simplepdf/embed/page-documents';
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
  autoOpenObserver: null,
  pageTools: null,
};

const readScriptAttribute = (name: string): string | null => document.currentScript?.getAttribute(name) ?? null;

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
  if (params.webMCP !== undefined && !isSameWebMCP(editorContext.pageTools?.webMCP, params.webMCP)) {
    updatePageTools();
  }
  if (params.autoOpen !== undefined) {
    // Once the page is done: turned off and on again, the tools an agent holds stay in place.
    queueMicrotask(followAutoOpen);
  }

  return config;
};

// A PDF shown in the page has no click to take over: an agent lists it, auto-open leaves it alone.
const opensOnClick = ({ kind }: PageElement): boolean => {
  switch (kind) {
    case 'declared_pdf_link':
    case 'opt_in':
    case 'pdf_link':
    case 'simplepdf_link':
      return true;
    case 'pdf_frame':
      return false;
    default:
      kind satisfies never;
      return false;
  }
};

const readAutoOpenElement = (element: Element): PageElement | null => {
  const pageElement = classifyPageElement(element);
  if (pageElement === null || !opensOnClick(pageElement)) {
    return null;
  }
  // A file the page made itself and offers as a download ("Export PDF"): the visitor wants the file.
  const isGeneratedDownload =
    pageElement.kind === 'declared_pdf_link' &&
    /^(blob|data):/i.test(pageElement.url ?? '') &&
    element.hasAttribute('download');
  return isGeneratedDownload ? null : pageElement;
};

export const getSimplePDFElements = (document: Document): Element[] =>
  Array.from(document.querySelectorAll(PAGE_ELEMENT_SELECTOR)).filter(
    (element) => readAutoOpenElement(element) !== null,
  );

const removeModal = (): void => {
  document.getElementById(MODAL_ID)?.remove();
  document.getElementById(MODAL_STYLE_ID)?.remove();
  document.body.style.overflow = 'initial';
};

const closedBeforeLoaded = (): BridgeResult => ({
  success: false,
  error: {
    code: 'unexpected:bridge_disposed',
    message: 'The editor was closed, or opened another document, before this one loaded',
  },
});

const disposeActiveEditor = (): void => {
  editorContext.activeModal?.settle(closedBeforeLoaded());
  editorContext.activeEmbed?.lifecycle.dispose();
  editorContext.activeEmbed = null;
  editorContext.activeModal = null;
};

export const closeEditor = (): void => {
  disposeActiveEditor();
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

const readWebMCP = (): WebMCPOptions | null => {
  try {
    return snapshotWebMCP(config.webMCP) ?? { enabled: true };
  } catch (error) {
    console.error('@simplepdf/web-embed-pdf: the webMCP option could not be read', error);
    return null;
  }
};

const describeWebMCP = (options: WebMCPOptions): string =>
  JSON.stringify({ ...options, exclude: [...new Set(options.exclude ?? [])].sort() });

// A page can set the same options again and again: the agent keeps its tools.
const isSameWebMCP = (current: WebMCPOptions | undefined, next: WebMCPOptions): boolean => {
  try {
    return current !== undefined && describeWebMCP(current) === describeWebMCP(snapshotWebMCP(next) ?? next);
  } catch {
    return false;
  }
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

const showModal = (): void => {
  document.body.style.overflow = 'hidden';
  document.body.insertAdjacentHTML('beforebegin', MODAL_HTML);
  document.getElementById(MODAL_CLOSE_BUTTON_ID)?.addEventListener('click', closeEditor);
};

type ModalDocument = { href: string | null; name?: string; context?: Record<string, unknown> };

// Resolves once the editor has loaded the document, or with why it did not. An empty editor
// (`href: null`) loads nothing, so it resolves as soon as it is on the page. The document replaces the one in an open modal.
const openInModal = ({ href, name, context }: ModalDocument): Promise<BridgeResult> => {
  const refuse = (message: string): Promise<BridgeResult> => {
    console.error(`@simplepdf/web-embed-pdf: ${message}`);
    return Promise.resolve({ success: false, error: { code: 'unexpected:unknown', message } });
  };
  const snapshot = snapshotEditorConfig(window.simplePDF?.config ?? config);
  if (!snapshot.success) {
    return refuse(snapshot.error.message);
  }
  const editorConfig = snapshot.data;
  const baseDomain = normalizeBaseDomain(editorConfig.baseDomain);
  if (!baseDomain.success) {
    return refuse(baseDomain.error.message);
  }
  const isModalShown = document.getElementById(MODAL_ID) !== null;
  if (isModalShown && editorContext.activeModal === null) {
    return refuse('an editor opened by another copy of the script is on the page');
  }

  ensurePageTools();
  editorContext.log('Opening the modal', { companyIdentifier: editorConfig.companyIdentifier, href });
  disposeActiveEditor();
  if (!isModalShown) {
    showModal();
  }

  return new Promise<BridgeResult>((settle) => {
    const modal = { settle };
    editorContext.activeModal = modal;

    resolveEmbedDocument(href)
      .then((embedDocument) => {
        if (editorContext.activeModal !== modal) {
          return;
        }

        const embed = createEmbed({
          target: IFRAME_CONTAINER_SELECTOR,
          companyIdentifier: editorConfig.companyIdentifier.toLowerCase(),
          baseDomain: baseDomain.data ?? undefined,
          locale: editorConfig.locale,
          context,
          document: embedDocument !== undefined && name !== undefined ? { ...embedDocument, name } : embedDocument,
          iframeAttrs: { className: 'simplePDF_iframe' },
          webMCP: editorConfig.webMCP ?? { enabled: true },
          logger: {
            ...NOOP_LOGGER,
            error: (event) => {
              if (event === 'load_document_failed') {
                const message = 'The editor could not load the document';
                settle({ success: false, error: { code: 'bad_request:failed_to_load_document', message } });
              }
            },
          },
        });
        editorContext.activeEmbed = embed;
        embed.events.on('DOCUMENT_LOADED', () => settle({ success: true, data: null }));
        document.querySelector(`${IFRAME_CONTAINER_SELECTOR} iframe`)?.setAttribute('id', IFRAME_ID);
        if (embedDocument === undefined) {
          settle({ success: true, data: null });
        }
      })
      .catch((error: unknown) => {
        console.error('@simplepdf/web-embed-pdf: the editor could not open', error);
        const message = `The editor could not open: ${error instanceof Error ? error.message : String(error)}`;
        settle({ success: false, error: { code: 'unexpected:unknown', message } });
        if (editorContext.activeModal === modal) {
          closeEditor();
        }
      });
  });
};

export const openEditor = ({ href, context }: { href: string | null; context?: Record<string, unknown> }): void => {
  if (document.getElementById(MODAL_ID)) {
    editorContext.log('Editor already opened', {});
    return;
  }
  void openInModal({ href, context });
};

const attachAutoOpen = (element: Element): void => {
  // Taken over for good: a page can swap its class, or its address for a signed one, before the click.
  const handler: EventListener = (event) => {
    event.preventDefault();
    openEditor({ href: element instanceof HTMLAnchorElement && element.hasAttribute('href') ? element.href : null });
  };
  element.addEventListener('click', handler);
  editorContext.autoOpenListeners.set(element, handler);
};

const DIALOG_SELECTOR = 'dialog[open], [popover], [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

// Where the page or the browser has a use for the click that the editor would take away.
const isClickReserved = ({ clicked, path }: { clicked: Element; path: EventTarget[] }): boolean => {
  const { documentElement, fullscreenElement } = document;
  const elements = path.filter((target): target is Element => target instanceof Element);
  // A dialog, a drawer, a menu: it can be drawn above the editor, or hold the focus inside, and the
  // editor could then not be typed in, nor closed.
  const isInOverlay = elements.some(
    (element) =>
      element.matches(DIALOG_SELECTOR) ||
      (element === fullscreenElement && element !== documentElement) ||
      window.getComputedStyle(element).position === 'fixed',
  );
  // A checkbox or a disclosure on a document card.
  const isOnControl = elements
    .slice(0, elements.indexOf(clicked))
    .some((element) => element.matches('input, label, select, summary, textarea'));
  // A link in a text being written: the click places the cursor.
  const isBeingEdited = clicked instanceof HTMLElement && clicked.isContentEditable;
  // A frame of the page that shows the document.
  const target = clicked.getAttribute('target') ?? '';
  const isForFrame = target !== '' && !target.startsWith('_');
  return isInOverlay || isOnControl || isBeingEdited || isForFrame;
};

// `/login?next=/a.pdf` or a viewer's `?file=a.pdf` is a page about a PDF, and another site's file is
// read without the visitor's session: those links lead where they always did.
const leadsToReadableFile = ({ kind, url }: PageElement): boolean => {
  switch (kind) {
    case 'pdf_link':
      return url !== null && hasPDFPath(url);
    case 'declared_pdf_link':
      return url !== null && url.startsWith(`${window.location.origin}/`);
    case 'opt_in':
    case 'simplepdf_link':
      return true;
    case 'pdf_frame':
      return false;
    default:
      kind satisfies never;
      return false;
  }
};

// Every other link: added since the page loaded, or a PDF by its `type` or `download` alone. The
// page comes first with those: a click it handled, or made itself to download a file, stays its own,
// and so does the browser's with a modifier key (a new tab, a download).
const openUnhandledClick = (event: MouseEvent): void => {
  const hasModifierKey = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
  if (event.defaultPrevented || !event.isTrusted || hasModifierKey) {
    return;
  }
  // A link inside a web component stays with the browser. One its own click removed (a menu that
  // closes) is still opened.
  const path = event.composedPath();
  const clicked = path.find((target): target is Element => {
    return (
      target instanceof Element &&
      !(target.getRootNode() instanceof ShadowRoot) &&
      (target.matches('a[href]') || readAutoOpenElement(target) !== null)
    );
  });
  if (clicked === undefined || isClickReserved({ clicked, path })) {
    return;
  }
  const pageElement = readAutoOpenElement(clicked);
  if (pageElement === null || !leadsToReadableFile(pageElement)) {
    return;
  }
  event.preventDefault();
  openEditor({ href: pageElement.url });
};

// Added again on the way down of every click, so that it runs after each handler the page has by then.
const listenLast = (): void => {
  window.removeEventListener('click', openUnhandledClick);
  window.addEventListener('click', openUnhandledClick);
};

// Links in an SVG image and components with an `href` of their own are newly covered too.
const isTakenOverAtLoad = (element: Element): boolean =>
  readAutoOpenElement(element)?.kind !== 'declared_pdf_link' &&
  (element instanceof HTMLAnchorElement || !element.hasAttribute('href'));

const hasIframe = (node: Node): boolean =>
  node instanceof HTMLIFrameElement || (node instanceof Element && node.querySelector('iframe') !== null);

const hasChangedIframe = ({ addedNodes, removedNodes, target, type }: MutationRecord): boolean =>
  type === 'attributes'
    ? target instanceof HTMLIFrameElement
    : [...Array.from(addedNodes), ...Array.from(removedNodes)].some(hasIframe);

const enableAutoOpen = (): void => {
  const listenersCount = editorContext.autoOpenListeners.size;
  if (listenersCount > 0) {
    editorContext.log('Listeners already attached', { listenersCount });
    return;
  }

  const elements = getSimplePDFElements(document).filter(isTakenOverAtLoad);
  editorContext.log('Attaching listeners', { elementsCount: elements.length });
  elements.forEach(attachAutoOpen);
  if (editorContext.autoOpenObserver !== null) {
    return;
  }
  window.addEventListener('click', listenLast, { capture: true });

  // An editor the site embeds itself can come and go. A busy page changes all the time: the page is
  // searched only when an iframe did.
  const observer = new MutationObserver((records) => {
    if (editorContext.pageTools !== null && records.some(hasChangedIframe)) {
      followOtherEditor();
    }
  });
  observer.observe(document, { attributeFilter: ['src'], childList: true, subtree: true });
  editorContext.autoOpenObserver = observer;
};

const disableAutoOpen = (): void => {
  editorContext.log('Removing listeners', { listenersCount: editorContext.autoOpenListeners.size });
  editorContext.autoOpenObserver?.disconnect();
  editorContext.autoOpenObserver = null;
  window.removeEventListener('click', listenLast, { capture: true });
  window.removeEventListener('click', openUnhandledClick);
  editorContext.autoOpenListeners.forEach((handler, element) => element.removeEventListener('click', handler));
  editorContext.autoOpenListeners.clear();
};

// An editor the site embeds itself, with the SDK or a plain iframe. An SDK published before 0.13.0
// loses its tools to whoever registered their names first, so the page must not hold them beside it.
const isOtherEditor = (element: Element): boolean => {
  if (!(element instanceof HTMLIFrameElement) || element.closest(`#${MODAL_ID}`) !== null) {
    return false;
  }
  // By its path, whatever its domain: a site can serve the editor from its own. An iframe wrongly
  // counted only delays the editor's tools until a document is open.
  try {
    return /\/(?:editor|(?:documents|form)\/[\da-f-]{36})\/?$/i.test(new URL(element.src).pathname);
  } catch {
    return false;
  }
};

const findOtherEditor = (): boolean => Array.from(document.querySelectorAll('iframe')).some(isOtherEditor);

// A document on its way into the modal is not discarded for an empty editor.
const openEmptyEditor = (): Promise<BridgeResult> => {
  if (editorContext.activeModal !== null) {
    const message = 'A document is opening: call again once it is loaded';
    return Promise.resolve({ success: false, error: { code: 'bad_request:no_document_loaded', message } });
  }
  return openInModal({ href: null });
};

const registerTools = ({
  controller,
  hasOtherEditor,
  webMCP,
}: {
  controller: AbortController;
  hasOtherEditor: boolean;
  webMCP: WebMCPOptions;
}): boolean => {
  try {
    return registerPageTools({
      getEmbed: () => editorContext.activeEmbed,
      hasOtherEditor,
      openEmptyEditor,
      openDocument: ({ url, name }) => openInModal({ href: url, ...(name !== null ? { name } : {}) }),
      webMCP,
      signal: controller.signal,
    });
  } catch (error) {
    console.error('@simplepdf/web-embed-pdf: no tool is offered to agents', error);
    return false;
  }
};

// A browser agent can install its model context after the script ran: looked for again when the
// page has loaded and when an editor opens.
const ensurePageTools = (): void => {
  const isDone = !config.autoOpen || editorContext.pageTools !== null;
  if (isDone) {
    return;
  }
  const webMCP = readWebMCP();
  if (webMCP === null) {
    return;
  }
  const pageTools = { controller: new AbortController(), hasOtherEditor: findOtherEditor(), webMCP };
  if (registerTools(pageTools)) {
    editorContext.pageTools = pageTools;
  }
};

const withdrawPageTools = (): void => {
  editorContext.pageTools?.controller.abort();
  editorContext.pageTools = null;
};

// The page's PDFs are SimplePDF's to open while auto-open is on: an agent gets them on the same condition.
const updatePageTools = (): void => {
  withdrawPageTools();
  ensurePageTools();
  if (document.readyState !== 'complete') {
    window.addEventListener('load', ensurePageTools, { once: true });
  }
};

// Only a change of answer registers again: an agent keeps the tools it already holds otherwise.
const followOtherEditor = (): void => {
  const { pageTools } = editorContext;
  if (pageTools !== null && pageTools.hasOtherEditor !== findOtherEditor()) {
    updatePageTools();
  }
};

const followAutoOpen = (): void => {
  if (!config.autoOpen) {
    withdrawPageTools();
    return;
  }
  if (editorContext.pageTools === null) {
    updatePageTools();
    return;
  }
  followOtherEditor();
};
