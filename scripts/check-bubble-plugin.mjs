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

const EXIT_CODES = { fetch_failed: 2, out_of_sync: 3, plugin_not_served: 4, version_not_live: 5 }

const DEMO_APP_URL = 'https://simplepdf.bubbleapps.io/version-test'
const PLUGIN_ID = '1673591701449x899138091362287600'
const PLUGIN_DIR = new URL('../bubble/plugin/', import.meta.url)
const CHANGELOG = new URL('../bubble/CHANGELOG.md', import.meta.url)
const SETTINGS_FILE = 'plugin.json'
const HEADER_FILE = 'header.html'
const FETCH_TIMEOUT_MS = 30_000
const MINIFY_PASSES = 5

const fail = (code, message) => {
  console.error(`✗ ${message}`)
  process.exit(EXIT_CODES[code])
}

const fetchText = (url) =>
  fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    .then((response) => (response.ok ? response.text() : Promise.reject(new Error(`answered ${response.status}`))))
    .catch((error) => fail('fetch_failed', `${url}: ${error.cause?.message ?? error.message}`))

const readPluginFile = (path) => readFileSync(new URL(path, PLUGIN_DIR), 'utf8')

const listEntries = (directory) => {
  try {
    return readdirSync(new URL(directory, PLUGIN_DIR)).filter((name) => !name.startsWith('.'))
  } catch {
    return []
  }
}

// Bubble may minify a published version's functions, and one terser pass is not a fixed point, so both sides get
// several. null: the source does not parse.
const normalizeFunction = (source) =>
  minify(`__fn=${source}`, { mangle: false, compress: { passes: MINIFY_PASSES }, format: { beautify: true } }).then(
    ({ code }) => code,
    () => null,
  )

const findFunctionPaths = (node, path) => {
  if (typeof node !== 'object' || node === null) {
    return []
  }
  return Object.entries(node).flatMap(([key, value]) => (key === 'fn' ? [path] : findFunctionPaths(value, [...path, key])))
}

const listDifferences = ({ directory, expected }) => {
  const repoEntries = listEntries(directory)
  const missing = expected.filter((name) => !repoEntries.includes(name)).map((name) => `${directory}${name} (missing)`)
  const extra = repoEntries.filter((name) => !expected.includes(name)).map((name) => `${directory}${name} (not in Bubble)`)
  return [...missing, ...extra]
}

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
    `the demo app runs version ${liveVersion}, the newest heading of bubble/CHANGELOG.md is ${newestHeading ?? 'missing'}: they must be the same version (publish the changelog's version and upgrade the demo app to it, or bring the changelog up to the live one)`,
  )
}

const live = JSON.parse(liveJson)
const liveSettings = JSON.parse(liveJson, (key, value) => (key === 'fn' ? undefined : value))
const repoSettings = (() => {
  try {
    return JSON.parse(readPluginFile(SETTINGS_FILE))
  } catch (error) {
    return fail('out_of_sync', `bubble/plugin/${SETTINGS_FILE} cannot be read: ${error.message}`)
  }
})()
const differences = isDeepStrictEqual(repoSettings, liveSettings) ? [] : [SETTINGS_FILE]

const elementDirectories = Object.fromEntries(
  Object.entries(liveSettings.plugin_elements ?? {}).map(([elementId, element]) => [
    elementId,
    element.display.toLowerCase().replaceAll(' ', '-'),
  ]),
)

for (const path of findFunctionPaths(live, [])) {
  const [section, , codeKey] = path
  const isElementFunction = section === 'plugin_elements' && codeKey === 'code' && path.length === 4
  if (!isElementFunction) {
    differences.push(`${path.join('.')} (code that has no file in bubble/plugin/)`)
  }
}

differences.push(...listDifferences({ directory: '', expected: [SETTINGS_FILE, ...Object.values(elementDirectories)] }))

for (const [elementId, directory] of Object.entries(elementDirectories)) {
  const liveFunctions = live.plugin_elements[elementId].code ?? {}
  // Bubble writes the element's header into the page after a comment naming the element, without its line breaks
  const liveHeaders = [...pageHtml.matchAll(new RegExp(`^<!-- ${elementId} -->\\n(.*)$`, 'gm'))].map((match) => match[1])
  if (liveHeaders.length > 1) {
    fail('plugin_not_served', `the demo app writes ${liveHeaders.length} headers for element ${elementId}, expected one`)
  }
  const liveHeader = liveHeaders[0]
  const expectedFiles = [
    ...(liveHeader === undefined ? [] : [HEADER_FILE]),
    ...Object.keys(liveFunctions).map((name) => `${name}.js`),
  ]
  differences.push(...listDifferences({ directory: `${directory}/`, expected: expectedFiles }))
  const repoFiles = listEntries(`${directory}/`)

  for (const [name, { fn }] of Object.entries(liveFunctions)) {
    const file = `${directory}/${name}.js`
    if (!repoFiles.includes(`${name}.js`)) {
      continue
    }
    const repoFunction = await normalizeFunction(readPluginFile(file))
    if (repoFunction === null) {
      differences.push(`${file} (does not parse)`)
      continue
    }
    const liveFunction = await normalizeFunction(fn)
    if (repoFunction !== liveFunction) {
      const repoLines = repoFunction.split('\n')
      const liveLines = (liveFunction ?? fn).split('\n')
      const index = repoLines.findIndex((line, lineIndex) => line !== liveLines[lineIndex])
      console.error(`${file}, first difference once both sides are minified:\n  repo: ${repoLines[index]?.trim()}\n  live: ${liveLines[index]?.trim()}`)
      differences.push(file)
    }
  }

  const headerFile = `${directory}/${HEADER_FILE}`
  const isHeaderInBoth = liveHeader !== undefined && repoFiles.includes(HEADER_FILE)
  const repoHeader = isHeaderInBoth ? readPluginFile(headerFile).replaceAll('\n', '') : null
  if (repoHeader !== null && repoHeader !== liveHeader) {
    console.error(`${headerFile}, without its line breaks:\n  repo: ${repoHeader}\n  live: ${liveHeader}`)
    differences.push(headerFile)
  }
}

if (differences.includes(SETTINGS_FILE)) {
  console.error(`The plugin.json Bubble serves, without its functions:\n${JSON.stringify(liveSettings, null, 2)}`)
}
if (differences.length > 0) {
  fail('out_of_sync', `version ${liveVersion}, live on the demo app, differs from bubble/plugin/ in: ${differences.join(', ')}`)
}
console.log(`✓ version ${liveVersion}, live on the demo app, is the newest in bubble/CHANGELOG.md and its code is bubble/plugin/`)
