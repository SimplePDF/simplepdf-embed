// Bubble keeps the plugin only in its plugin editor, and its GitHub sync can only create a repository of its own,
// so bubble/plugin/ is the source and its files are pasted into the editor by hand. This check fetches what the
// demo app serves and fails when the editor's current version differs from bubble/plugin/, or when the demo app
// runs another version than the newest one in bubble/CHANGELOG.md: a pull request merges once both hold.
// CF: bubble/README.md
//
//   node scripts/check-bubble-plugin.mjs

import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const EXIT_CODES = { out_of_sync: 1, fetch_failed: 2, plugin_not_served: 3, version_not_published: 4 }

const DEMO_APP_URL = 'https://simplepdf.bubbleapps.io/version-test'
const PLUGIN_ID = '1673591701449x899138091362287600'
const PLUGIN_DIR = new URL('../bubble/plugin/', import.meta.url)
const CHANGELOG = new URL('../bubble/CHANGELOG.md', import.meta.url)

const fail = (code, message) => {
  console.error(`✗ ${message}`)
  process.exit(EXIT_CODES[code])
}

const fetchText = async (url) => {
  const response = await fetch(url).catch((error) => fail('fetch_failed', `${url}: ${error.message}`))
  if (!response.ok) {
    fail('fetch_failed', `${url} answered ${response.status}`)
  }
  return response.text()
}

const readPluginFile = (path) => readFileSync(new URL(path, PLUGIN_DIR), 'utf8')

const pageHtml = await fetchText(DEMO_APP_URL)
const staticJsPath = pageHtml.match(/src="(\/package\/static_js\/[^"]+)"/)?.[1]
if (staticJsPath === undefined) {
  fail('plugin_not_served', `${DEMO_APP_URL} loads no static_js bundle`)
}
const staticJs = await fetchText(new URL(staticJsPath, DEMO_APP_URL))
const servedJson = staticJs.match(new RegExp(`^window\\.plugins\\["${PLUGIN_ID}_current"\\] = (.*);$`, 'm'))?.[1]
if (servedJson === undefined) {
  fail('plugin_not_served', `the demo app serves no current version of plugin ${PLUGIN_ID}`)
}
const served = JSON.parse(servedJson)

const differences = []

const repoPlugin = JSON.parse(readPluginFile('plugin.json'))
for (const [elementId, element] of Object.entries(repoPlugin.plugin_elements)) {
  const directory = element.display.toLowerCase().replaceAll(' ', '-')
  for (const [functionName, code] of Object.entries(element.code)) {
    code.fn = readPluginFile(`${directory}/${functionName}.js`).replace(/\n$/, '')
    if (served.plugin_elements[elementId]?.code[functionName]?.fn !== code.fn) {
      differences.push(`${directory}/${functionName}.js`)
    }
  }
}
if (!isDeepStrictEqual(repoPlugin, served)) {
  differences.push('plugin.json')
}

// Bubble serves the shared header with its line breaks removed
const header = readPluginFile('shared-header.html').replaceAll('\n', '')
if (!pageHtml.includes(header)) {
  differences.push('shared-header.html')
}

if (differences.length > 0) {
  fail('out_of_sync', `the Bubble plugin editor differs from bubble/plugin/ in: ${[...new Set(differences)].join(', ')}`)
}
console.log('✓ the Bubble plugin editor matches bubble/plugin/')

const changelogVersion = readFileSync(CHANGELOG, 'utf8').match(/^## (\d+\.\d+\.\d+)$/m)?.[1]
const demoVersion = staticJs.match(new RegExp(`preloaded\\['plugin/third_party:${PLUGIN_ID}:(\\d+\\.\\d+\\.\\d+)'\\]`))?.[1]
if (changelogVersion !== demoVersion) {
  fail(
    'version_not_published',
    `the demo app runs version ${demoVersion ?? 'none'}, bubble/CHANGELOG.md names ${changelogVersion ?? 'none'}: publish it, then upgrade the demo app to it`,
  )
}
console.log(`✓ the demo app runs version ${demoVersion}, the newest in bubble/CHANGELOG.md`)
