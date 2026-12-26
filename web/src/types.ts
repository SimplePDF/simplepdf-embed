import type { BridgeResult, Embed, Locale, WebMCPOptions } from '@simplepdf/embed';

export type { Locale };

export type EditorContext = {
  log: (message: string, details: Record<string, unknown>) => void;
  autoOpenListeners: Map<Element, EventListener>;
  activeEmbed: Embed | null;
  activeModal: { settle: (result: BridgeResult) => void } | null;
  autoOpenObserver: MutationObserver | null;
  pageTools: { controller: AbortController; hasOtherEditor: boolean; webMCP: WebMCPOptions } | null;
};

export type EditorConfig = {
  companyIdentifier: string;
  locale: Locale;
  autoOpen: boolean;
  baseDomain?: string;
  webMCP?: WebMCPOptions;
};

export type ConfigSetter = (params: Partial<EditorConfig>) => EditorConfig;

export type SimplePDF = {
  config: EditorConfig;
  setConfig: ConfigSetter;
  closeEditor: () => void;
  openEditor: (params: { href: string | null; context?: Record<string, unknown> }) => void;
  _ctx: {
    listenersMap: Map<Element, EventListener>;
  };
};
