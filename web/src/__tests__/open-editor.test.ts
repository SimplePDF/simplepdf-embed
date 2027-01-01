// @vitest-environment jsdom
import type { MethodName } from '@simplepdf/embed';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(async () => {
  await import('../index');
});

afterEach(() => {
  window.simplePDF?.closeEditor();
  if (window.simplePDF) {
    Reflect.deleteProperty(window.simplePDF.config, 'baseDomain');
    Reflect.deleteProperty(window.simplePDF.config, 'fetchDocument');
  }
  window.simplePDF?.setConfig({ companyIdentifier: 'embed', locale: 'en', webMCP: { enabled: true } });
  Reflect.deleteProperty(document, 'modelContext');
  vi.restoreAllMocks();
});

const settle = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

const openAndSettle = async (): Promise<void> => {
  window.simplePDF?.openEditor({ href: null });
  await settle();
};

const readEditorOrigin = (): string | null => {
  const source = document.getElementById('simplePDF_iframe')?.getAttribute('src');
  return source === undefined || source === null ? null : new URL(source).origin;
};

// jsdom provides neither a WebMCP runtime nor a loaded editor, so a recorder stands in for `document.modelContext`
// and the editor's first message is dispatched by hand; everything between them is the real embed core.
const recordRegisteredTools = (): string[] => {
  const registeredTools: string[] = [];
  Object.defineProperty(document, 'modelContext', {
    configurable: true,
    value: {
      registerTool: (tool: { name: string }) => {
        registeredTools.push(tool.name);
      },
    },
  });
  return registeredTools;
};

const announceEditorReady = ({ origin }: { origin: string }): void => {
  const iframe = document.getElementById('simplePDF_iframe');
  if (!(iframe instanceof HTMLIFrameElement)) {
    throw new Error('The editor iframe was not created');
  }
  window.dispatchEvent(
    new MessageEvent('message', {
      data: JSON.stringify({ type: 'EDITOR_READY', data: {} }),
      origin,
      source: iframe.contentWindow,
    }),
  );
};

const recordPostedMessages = (): { type: string; data: unknown }[] => {
  const iframe = document.getElementById('simplePDF_iframe');
  if (!(iframe instanceof HTMLIFrameElement) || iframe.contentWindow === null) {
    throw new Error('The editor iframe was not created');
  }
  const posted: { type: string; data: unknown }[] = [];
  vi.spyOn(iframe.contentWindow, 'postMessage').mockImplementation((message: unknown) => {
    if (typeof message === 'string') {
      posted.push(JSON.parse(message));
    }
  });
  return posted;
};

describe('openEditor fetchDocument', () => {
  it('opens the file the configured fetchDocument reads, asked for the address of the document', async () => {
    const pageFetch = vi.spyOn(globalThis, 'fetch');
    const fetchDocument = vi.fn(() => Promise.resolve(new Blob(['%PDF-client'], { type: 'application/pdf' })));
    window.simplePDF?.setConfig({ fetchDocument });
    window.simplePDF?.openEditor({ href: 'https://cdn.example.com/form.pdf' });
    await settle();
    const posted = recordPostedMessages();
    announceEditorReady({ origin: readEditorOrigin() ?? '' });

    await vi.waitFor(() =>
      expect(posted.find((message) => message.type === 'LOAD_DOCUMENT')).toMatchObject({
        data: { data_url: `data:application/pdf;base64,${btoa('%PDF-client')}`, name: 'form.pdf' },
      }),
    );
    expect(fetchDocument).toHaveBeenCalledWith({
      url: 'https://cdn.example.com/form.pdf',
      signal: expect.any(AbortSignal),
    });
    expect(pageFetch).not.toHaveBeenCalled();
  });

  it('says in the console that fetchDocument failed, without the message of its error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.simplePDF?.setConfig({
      fetchDocument: () => Promise.reject(new TypeError('https://cdn.example.com/form.pdf?signature=secret')),
    });
    window.simplePDF?.openEditor({ href: 'https://cdn.example.com/form.pdf' });

    await vi.waitFor(() =>
      expect(consoleWarn).toHaveBeenCalledWith('@simplepdf/web-embed-pdf: fetchDocument failed', {
        reason: 'TypeError',
      }),
    );
  });

  it('reads nothing more when fetchDocument closes the editor', async () => {
    const pageFetch = vi.spyOn(globalThis, 'fetch');
    const signals: AbortSignal[] = [];
    window.simplePDF?.setConfig({
      fetchDocument: ({ signal }) => {
        signals.push(signal);
        window.simplePDF?.closeEditor();
        return Promise.resolve(null);
      },
    });
    window.simplePDF?.openEditor({ href: 'https://cdn.example.com/form.pdf' });
    await settle();

    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(pageFetch).not.toHaveBeenCalled();
  });
});

describe('openEditor document name', () => {
  it.each([
    {
      href: 'https://cdn.example.com/forms/Formul%C3%A1rio%20de%20inscri%C3%A7%C3%A3o.pdf',
      name: 'Formulário de inscrição.pdf',
    },
    { href: 'https://cdn.example.com/forms/100%zz.pdf', name: '100%zz.pdf' },
    { href: 'https://storage.example.com/v0/b/app/o/forms%2Fw9.pdf?alt=media', name: 'w9.pdf' },
  ])('names a linked document $name, its link file name decoded', async ({ href, name }) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('%PDF-1.4', { headers: { 'content-type': 'application/pdf' } }),
    );
    window.simplePDF?.openEditor({ href });
    await settle();
    const posted = recordPostedMessages();
    announceEditorReady({ origin: readEditorOrigin() ?? '' });

    await vi.waitFor(() =>
      expect(posted.find((message) => message.type === 'LOAD_DOCUMENT')).toMatchObject({ data: { name } }),
    );
  });
});

describe('openEditor timing', () => {
  it('opens with the configuration current when openEditor was called', async () => {
    window.simplePDF?.setConfig({ companyIdentifier: 'acme', locale: 'de' });
    window.simplePDF?.openEditor({ href: null });
    window.simplePDF?.setConfig({ companyIdentifier: 'globex', locale: 'fr' });
    await settle();

    const source = document.getElementById('simplePDF_iframe')?.getAttribute('src') ?? '';
    expect(source).toMatch(/^https:\/\/acme\.simplepdf\.com\/de\/editor/);
  });

  it('keeps WebMCP off when the page turns it on in place while opening', async () => {
    const registeredTools = recordRegisteredTools();
    const returned = window.simplePDF?.setConfig({ webMCP: { enabled: false } });
    window.simplePDF?.openEditor({ href: null });
    Object.assign(returned?.webMCP ?? {}, { enabled: true });
    await settle();
    announceEditorReady({ origin: 'https://embed.simplepdf.com' });
    await vi.dynamicImportSettled();

    expect(registeredTools).toEqual([]);
  });

  it('keeps WebMCP unrestricted when the page adds an exclusion in place while opening', async () => {
    const registeredTools = recordRegisteredTools();
    const returned = window.simplePDF?.setConfig({ webMCP: { enabled: true } });
    window.simplePDF?.openEditor({ href: null });
    Object.assign(returned?.webMCP ?? {}, { exclude: ['submit'] });
    await settle();
    announceEditorReady({ origin: 'https://embed.simplepdf.com' });

    await vi.waitFor(() => expect(registeredTools).toContain('simplepdf_embed_submit'));
  });

  it('keeps the WebMCP exclusions of the call when the page changes them in place while opening', async () => {
    const registeredTools = recordRegisteredTools();
    const exclude: MethodName[] = ['submit'];
    window.simplePDF?.setConfig({ webMCP: { enabled: true, exclude } });
    window.simplePDF?.openEditor({ href: null });
    exclude.length = 0;
    await settle();
    announceEditorReady({ origin: 'https://embed.simplepdf.com' });

    await vi.waitFor(() => expect(registeredTools).toContain('simplepdf_embed_get_fields'));
    expect(registeredTools).not.toContain('simplepdf_embed_submit');
  });
});

// The script tag passes untyped values: whatever a page puts in the attributes or in setConfig
// must either open the editor or refuse with a console error, never throw on the page.
describe('openEditor with untyped configuration', () => {
  it('treats a null baseDomain as absent and opens the production editor', async () => {
    Object.assign(window.simplePDF?.config ?? {}, { baseDomain: null });

    await expect(openAndSettle()).resolves.toBeUndefined();

    expect(readEditorOrigin()).toBe('https://embed.simplepdf.com');
  });

  it.each([
    ['simplepdf.com:00443', 'https://embed.simplepdf.com'],
    ['SIMPLEPDF.COM:08443', 'https://embed.simplepdf.com:8443'],
  ])('accepts the editor messages when baseDomain is %s', async (baseDomain, editorOrigin) => {
    const registeredTools = recordRegisteredTools();
    window.simplePDF?.setConfig({ baseDomain });

    await openAndSettle();
    announceEditorReady({ origin: editorOrigin });

    await vi.waitFor(() => expect(registeredTools).toContain('simplepdf_embed_get_fields'));
  });

  it.each(['simplepdf.com@evil.example', 'evil.example/x', '-.com', 'simplepdf', 42])(
    'refuses the baseDomain %s with a console error and opens nothing',
    async (baseDomain) => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      Object.assign(window.simplePDF?.config ?? {}, { baseDomain });

      await openAndSettle();

      expect(document.getElementById('simplePDF_modal')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('is not a domain name'));
    },
  );

  it('reports a companyIdentifier that is not a string and closes the modal instead of throwing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.assign(window.simplePDF?.config ?? {}, { companyIdentifier: 123 });

    await expect(openAndSettle()).resolves.toBeUndefined();

    expect(document.getElementById('simplePDF_modal')).toBeNull();
    expect(consoleError).toHaveBeenCalledWith('@simplepdf/web-embed-pdf: the editor could not open', expect.anything());
  });

  it('opens with the default WebMCP setting when webMCP is null', async () => {
    const registeredTools = recordRegisteredTools();
    Object.assign(window.simplePDF?.config ?? {}, { webMCP: null });

    await expect(openAndSettle()).resolves.toBeUndefined();
    announceEditorReady({ origin: 'https://embed.simplepdf.com' });

    await vi.waitFor(() => expect(registeredTools).toContain('simplepdf_embed_get_fields'));
  });

  it('keeps an exclusion list with an empty slot as the core reads it', async () => {
    const registeredTools = recordRegisteredTools();
    const exclude: MethodName[] = ['submit', 'download'];
    delete exclude[1];
    window.simplePDF?.setConfig({ webMCP: { enabled: true, exclude } });

    await openAndSettle();
    announceEditorReady({ origin: 'https://embed.simplepdf.com' });

    await vi.waitFor(() => expect(registeredTools).toContain('simplepdf_embed_get_fields'));
    expect(registeredTools).not.toContain('simplepdf_embed_submit');
  });

  it('reads WebMCP options a page exposes through getters', async () => {
    const registeredTools = recordRegisteredTools();
    class Options {
      get enabled(): true {
        return true;
      }
      get exclude(): MethodName[] {
        return ['submit'];
      }
    }
    Object.assign(window.simplePDF?.config ?? {}, { webMCP: new Options() });

    await openAndSettle();
    announceEditorReady({ origin: 'https://embed.simplepdf.com' });

    await vi.waitFor(() => expect(registeredTools).toContain('simplepdf_embed_get_fields'));
    expect(registeredTools).not.toContain('simplepdf_embed_submit');
  });

  it('reads each WebMCP option once', async () => {
    const reads: string[] = [];
    const options = Object.defineProperties(
      {},
      {
        enabled: {
          enumerable: true,
          get: (): boolean => {
            reads.push('enabled');
            return false;
          },
        },
        exclude: {
          enumerable: true,
          get: (): MethodName[] => {
            reads.push('exclude');
            return ['submit'];
          },
        },
      },
    );
    Object.assign(window.simplePDF?.config ?? {}, { webMCP: options });

    await openAndSettle();

    expect(reads).toEqual(['enabled', 'exclude']);
  });

  it('reports a getter that throws a value without a string form, instead of throwing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unprintable = Object.defineProperty({ enabled: true }, 'exclude', {
      enumerable: true,
      get: () => {
        throw Object.create(null);
      },
    });
    Object.assign(window.simplePDF?.config ?? {}, { webMCP: unprintable });

    await expect(openAndSettle()).resolves.toBeUndefined();

    expect(document.getElementById('simplePDF_modal')).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('could not be read'));
  });

  it('reports a configuration getter that throws and opens nothing, instead of throwing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const current = window.simplePDF?.config;
    if (current === undefined) {
      throw new Error('The script did not install window.simplePDF');
    }
    Object.defineProperty(current, 'locale', {
      configurable: true,
      enumerable: true,
      get: () => {
        throw new Error('locale unavailable');
      },
    });

    try {
      await expect(openAndSettle()).resolves.toBeUndefined();
      expect(document.getElementById('simplePDF_modal')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('could not be read'));
    } finally {
      Object.defineProperty(current, 'locale', { configurable: true, enumerable: true, writable: true, value: 'en' });
    }
  });

  it('honours a base domain set as a non-enumerable property', async () => {
    Object.defineProperty(window.simplePDF?.config ?? {}, 'baseDomain', {
      configurable: true,
      enumerable: false,
      value: 'simplepdf.com:8443',
    });

    await openAndSettle();

    expect(readEditorOrigin()).toBe('https://embed.simplepdf.com:8443');
  });

  it('refuses WebMCP options given as an array, saying so', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.assign(window.simplePDF?.config ?? {}, { webMCP: [] });

    await openAndSettle();

    expect(document.getElementById('simplePDF_iframe')).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ message: expect.stringContaining('array') }),
    );
  });

  it('still refuses a misspelled WebMCP option', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    Object.assign(window.simplePDF?.config ?? {}, {
      webMCP: { enabled: true, exclude: ['submit'], excludes: ['download'] },
    });

    await openAndSettle();

    expect(document.getElementById('simplePDF_iframe')).toBeNull();
    expect(consoleError).toHaveBeenCalled();
  });
});
