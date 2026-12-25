// Bubble keeps the plugin only in its plugin editor, and its GitHub sync can only create a repository of its own,
// so bubble/plugin/ is the source and its files are pasted into the editor by hand. This check fetches the demo app
// and fails unless the version it runs is the newest in bubble/CHANGELOG.md and that version's code is bubble/plugin/:
// a pull request merges once its version is live.
// CF: bubble/README.md
//
//   node scripts/check-bubble-plugin.mjs

import { readdirSync, readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { minify } from 'terser'

const EXIT_CODES = { out_of_sync: 1, fetch_failed: 2, plugin_not_served: 3, version_not_live: 4 }

const DEMO_APP_URL = 'https://simplepdf.bubbleapps.io/version-test'
const PLUGIN_ID = '1673591701449x899138091362287600'
const PLUGIN_DIR = new URL('../bubble/plugin/', import.meta.url)
const CHANGELOG = new URL('../bubble/CHANGELOG.md', import.meta.url)
const HEADER_FILE = 'header.html'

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

// Bubble serves a published version minified: both sides go through the same minifier
const normalizeFunction = async (source) => (await minify(`__fn=${source}`, { mangle: false })).code

const pageHtml = await fetchText(DEMO_APP_URL)
const staticJsPath = pageHtml.match(/src="(\/package\/static_js\/[^"]+)"/)?.[1]
if (staticJsPath === undefined) {
  fail('plugin_not_served', `${DEMO_APP_URL} loads no static_js bundle`)
}
const staticJs = await fetchText(new URL(staticJsPath, DEMO_APP_URL))
const liveJson = staticJs.match(new RegExp(`^window\\.plugins\\["${PLUGIN_ID}"\\] = (.*);$`, 'm'))?.[1]
const liveVersion = staticJs.match(new RegExp(`preloaded\\['plugin/third_party:${PLUGIN_ID}:([^']+)'\\]`))?.[1]
if (liveJson === undefined || liveVersion === undefined) {
  fail('plugin_not_served', `the demo app runs no version of plugin ${PLUGIN_ID}`)
}

const newestHeading = readFileSync(CHANGELOG, 'utf8').match(/^## (.*)$/m)?.[1].trim()
if (newestHeading !== liveVersion) {
  fail(
    'version_not_live',
    `the demo app runs version ${liveVersion}, the newest heading of bubble/CHANGELOG.md is ${newestHeading ?? 'missing'}: publish that version, then upgrade the demo app to it`,
  )
}

const live = JSON.parse(liveJson)
const liveSettings = JSON.parse(liveJson, (key, value) => (key === 'fn' ? undefined : value))
const repoSettings = JSON.parse(readPluginFile('plugin.json'))
const differences = isDeepStrictEqual(repoSettings, liveSettings) ? [] : ['plugin.json']

for (const [elementId, element] of Object.entries(repoSettings.plugin_elements)) {
  const directory = element.display.toLowerCase().replaceAll(' ', '-')
  const liveFunctions = live.plugin_elements[elementId]?.code ?? {}
  // Bubble writes the element's header into the page after a comment naming the element, without its line breaks
  const liveHeader = pageHtml.match(new RegExp(`^<!-- ${elementId} -->\\n(.*)$`, 'm'))?.[1]
  const expectedFiles = [
    ...(liveHeader === undefined ? [] : [HEADER_FILE]),
    ...Object.keys(liveFunctions).map((name) => `${name}.js`),
  ]
  const repoFiles = readdirSync(new URL(`${directory}/`, PLUGIN_DIR))
  for (const file of new Set([...expectedFiles, ...repoFiles])) {
    if (!repoFiles.includes(file) || !expectedFiles.includes(file)) {
      differences.push(`${directory}/${file} (${repoFiles.includes(file) ? 'not in Bubble' : 'missing'})`)
    }
  }

  for (const [name, { fn }] of Object.entries(liveFunctions)) {
    const file = `${directory}/${name}.js`
    if (!repoFiles.includes(`${name}.js`)) {
      continue
    }
    if ((await normalizeFunction(readPluginFile(file))) !== (await normalizeFunction(fn))) {
      differences.push(file)
    }
  }

  const headerFile = `${directory}/${HEADER_FILE}`
  const isHeaderInBoth = liveHeader !== undefined && repoFiles.includes(HEADER_FILE)
  if (isHeaderInBoth && readPluginFile(headerFile).replaceAll('\n', '') !== liveHeader) {
    differences.push(headerFile)
  }
}

if (differences.length > 0) {
  fail('out_of_sync', `version ${liveVersion}, live on the demo app, differs from bubble/plugin/ in: ${differences.join(', ')}`)
}
console.log(`✓ version ${liveVersion}, live on the demo app, is the newest in bubble/CHANGELOG.md and its code is bubble/plugin/`)
