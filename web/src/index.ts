import { openEditor, closeEditor, config, setConfig } from './shared';
export type { SimplePDF } from './types.js';

window['simplePDF'] = window['simplePDF'] ?? {
  config,
  setConfig,
  openEditor,
  closeEditor,
  _ctx: {
    listenersMap: new Map(),
  },
};

const isScriptTagInvocation = typeof document !== 'undefined' && document.currentScript;

if (isScriptTagInvocation) {
  // The first copy of the script on a page holds its configuration: a second one adds nothing beside it.
  window.simplePDF.setConfig({ autoOpen: true });
}
