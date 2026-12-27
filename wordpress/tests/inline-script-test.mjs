// The inline script that gives web-embed-pdf the site's settings, run before and after web-embed-pdf itself.
//   php wordpress/tests/print-inline-scripts.php | node wordpress/tests/inline-script-test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const { aiOn, aiOff } = JSON.parse(readFileSync(0, 'utf8'))

const createWebEmbed = (companyIdentifier) => {
  const config = { companyIdentifier }
  return { config, setConfig: (settings) => Object.assign(config, settings) }
}

// `late` is the web-embed-pdf that appears once the inline script has run; null when it never does
const runInlineScript = ({ script, early, late }) => {
  const listeners = []
  const window = early === null ? {} : { simplePDF: early }
  const document = { addEventListener: (name, listener) => name === 'DOMContentLoaded' && listeners.push(listener) }
  runInNewContext(script, { window, document })
  if (late !== null) {
    window.simplePDF = late
  }
  listeners.forEach((listener) => listener())
  return JSON.parse(JSON.stringify(window.simplePDF?.config ?? null))
}

const AI_OFF = { webMCP: { enabled: false } }

for (const [label, script, webMCP] of [
  ['AI assistants on', aiOn, {}],
  ['AI assistants off', aiOff, AI_OFF],
]) {
  test(`${label}: the settings apply at once when web-embed-pdf ran first`, () => {
    const config = runInlineScript({ script, early: createWebEmbed('embed'), late: null })
    assert.deepEqual(config, { companyIdentifier: 'acme', ...webMCP })
  })

  test(`${label}: a web-embed-pdf that runs later, without the account, gets the settings`, () => {
    const config = runInlineScript({ script, early: null, late: createWebEmbed('embed') })
    assert.deepEqual(config, { companyIdentifier: 'acme', ...webMCP })
  })

  test(`${label}: an account the site set itself on a late web-embed-pdf is kept`, () => {
    const config = runInlineScript({ script, early: null, late: createWebEmbed('client-b') })
    assert.deepEqual(config, { companyIdentifier: 'client-b', ...webMCP })
  })

  test(`${label}: nothing throws when web-embed-pdf never runs`, () => {
    assert.equal(runInlineScript({ script, early: null, late: null }), null)
  })
}
