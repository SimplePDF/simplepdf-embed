// @vitest-environment jsdom
import type { MethodName } from '@simplepdf/embed';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(async () => {
  await import('../index');
});

afterEach(() => {
  window.simplePDF?.closeEditor();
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

// Browsers ship no `document.modelContext` yet and jsdom loads no editor, so a recorder stands in for the WebMCP
// runtime and the editor's first message is dispatched by hand; everything between them is the real embed core.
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

describe('openEditor timing', () => {
  it('opens with the configuration current when openEditor was called', async () => {
    window.simplePDF?.setConfig({ companyIdentifier: 'acme', locale: 'en' });
    window.simplePDF?.openEditor({ href: null });
    window.simplePDF?.setConfig({ companyIdentifier: 'globex', locale: 'fr' });
    await settle();

    const source = document.getElementById('simplePDF_iframe')?.getAttribute('src') ?? '';
    expect(source).toMatch(/^https:\/\/acme\.simplepdf\.com\/en\/editor/);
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
    Object.assign(window.simplePDF?.config ?? {}, { baseDomain: undefined });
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
    Object.assign(window.simplePDF?.config ?? {}, { baseDomain: undefined });
  });

  it.each(['simplepdf.com@evil.example', 'evil.example/x', '-.com', 'simplepdf', 42])(
    'refuses the baseDomain %s with a console error and opens nothing',
    async (baseDomain) => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      Object.assign(window.simplePDF?.config ?? {}, { baseDomain });

      await openAndSettle();

      expect(document.getElementById('simplePDF_modal')).toBeNull();
      expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('is not a domain name'));
      Object.assign(window.simplePDF?.config ?? {}, { baseDomain: undefined });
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

  it('reports WebMCP options that cannot be read and opens nothing, instead of throwing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unreadable = Object.defineProperty({ enabled: true }, 'exclude', {
      enumerable: true,
      get: () => {
        throw new Error('settings unavailable');
      },
    });
    Object.assign(window.simplePDF?.config ?? {}, { webMCP: unreadable });

    await expect(openAndSettle()).resolves.toBeUndefined();

    expect(document.getElementById('simplePDF_modal')).toBeNull();
    expect(consoleError).toHaveBeenCalled();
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
