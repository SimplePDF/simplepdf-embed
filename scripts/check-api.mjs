// Customer-facing API drift gate, shared by the workspace packages. For every public export
// subpath (those whose `import` condition has `types`), api-extractor rolls the chunked .d.ts up
// into a stable, reviewable etc/<entry>.api.md report; the committed report is diffed on every CI
// run. The subpath's `require` declarations (.d.cts) must render the same report, warning comments
// aside (those name the entry and chunk files, which differ by extension and hash), so the
// CommonJS surface cannot drift from the ESM one. A change to any customer-facing type fails CI;
// an intentional change is re-blessed with UPDATE_API_SNAPSHOT=1 (from the `import` side).
//
// One run per entry (not a single namespaced barrel): api-extractor does not support wrapping a
// star-re-exporting module in a namespace, and a per-subpath report pinpoints what changed.
// Reused for every typed package, with no per-package config: a temporary api-extractor config
// is generated per entry from the package's own `exports`.
//
//   node ../scripts/check-api.mjs .                          (check, from a package dir)
//   UPDATE_API_SNAPSHOT=1 node ../scripts/check-api.mjs .    (re-bless an intentional change)

import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const EXIT_CODES = { api_drifted: 1, report_without_entry: 2 }

const packageDir = resolve(process.argv[2] ?? '.')
const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
const reBless = process.env.UPDATE_API_SNAPSHOT === '1'
const apiExtractor = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules/.bin/api-extractor')

// Only the public type surface matters; api-extractor's doc-tag policing is silenced.
const MESSAGES = {
  compilerMessageReporting: { default: { logLevel: 'warning' } },
  extractorMessageReporting: {
    default: { logLevel: 'warning' },
    'ae-missing-release-tag': { logLevel: 'none' },
    'ae-forgotten-export': { logLevel: 'none' },
    'ae-internal-missing-underscore': { logLevel: 'none' },
    'ae-unresolved-link': { logLevel: 'none' },
  },
  tsdocMessageReporting: { default: { logLevel: 'none' } },
}

const entries = Object.entries(pkg.exports)
  .filter(([, conditions]) => conditions.import?.types !== undefined)
  .map(([subpath, conditions]) => ({
    subpath,
    name: basename(conditions.import.types).replace(/\.d\.ts$/, ''),
    types: conditions.import.types,
    requireTypes: conditions.require?.types ?? null,
  }))
  .sort((a, b) => a.name.localeCompare(b.name))

mkdirSync(join(packageDir, 'etc'), { recursive: true })
mkdirSync(join(packageDir, 'tmp'), { recursive: true })

const checkEntry = ({ entry, types, reportFolder, writeReport }) => {
  const tempConfigPath = join(packageDir, 'tmp', `api-extractor.${entry.name}.json`)
  writeFileSync(
    tempConfigPath,
    JSON.stringify({
      projectFolder: packageDir,
      mainEntryPointFilePath: resolve(packageDir, types),
      compiler: { tsconfigFilePath: resolve(packageDir, 'tsconfig.json') },
      apiReport: {
        enabled: true,
        reportFolder,
        reportTempFolder: resolve(packageDir, 'tmp'),
        reportFileName: `${entry.name}.api.md`,
      },
      docModel: { enabled: false },
      dtsRollup: { enabled: false },
      tsdocMetadata: { enabled: false },
      messages: MESSAGES,
    }),
  )
  return (() => {
    try {
      execFileSync(apiExtractor, ['run', '-c', tempConfigPath, ...(writeReport ? ['--local'] : [])], { stdio: 'inherit' })
      return true
    } catch {
      console.error(`✗ ${pkg.name} ${entry.subpath} (${types}): API drift or extraction error`)
      return false
    } finally {
      rmSync(tempConfigPath, { force: true })
    }
  })()
}

const committedReportFolder = resolve(packageDir, 'etc')
const requireReportFolder = resolve(packageDir, 'tmp', 'require-reports')
const withoutWarnings = (report) =>
  report
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !/^\/\/ .*\(ae-[a-z-]+\)/.test(line) && line !== '//')
    .join('\n')

const checkImportSide = (entry) =>
  checkEntry({ entry, types: entry.types, reportFolder: committedReportFolder, writeReport: reBless })

// Rendered into a scratch folder, then compared with the committed (import-side) report.
const checkRequireSide = (entry) => {
  if (entry.requireTypes === null) {
    return true
  }
  mkdirSync(requireReportFolder, { recursive: true })
  const rendered = checkEntry({ entry, types: entry.requireTypes, reportFolder: requireReportFolder, writeReport: true })
  const reportName = `${entry.name}.api.md`
  const same =
    rendered &&
    withoutWarnings(readFileSync(join(requireReportFolder, reportName), 'utf8')) ===
      withoutWarnings(readFileSync(join(committedReportFolder, reportName), 'utf8'))
  if (rendered && !same) {
    console.error(`✗ ${pkg.name} ${entry.subpath}: ${entry.requireTypes} declares a different API than ${entry.types}`)
  }
  return same
}

const drifted = entries
  .map((entry) => ({ entry, ok: checkImportSide(entry) && checkRequireSide(entry) }))
  .filter((result) => !result.ok)
rmSync(requireReportFolder, { recursive: true, force: true })

// A committed report no entry renders means a public entry left `exports`: removing one is a
// deliberate change, made by deleting its report too.
const renderedReports = new Set(entries.map((entry) => `${entry.name}.api.md`))
const orphanedReports = readdirSync(committedReportFolder).filter(
  (fileName) => fileName.endsWith('.api.md') && !renderedReports.has(fileName),
)
for (const fileName of orphanedReports) {
  console.error(`✗ ${pkg.name}: etc/${fileName} matches no entry in exports (delete it if the entry was removed on purpose)`)
}
if (orphanedReports.length > 0) {
  process.exit(EXIT_CODES.report_without_entry)
}

if (drifted.length > 0) {
  console.error(
    `\n${drifted.length} entr${drifted.length === 1 ? 'y' : 'ies'} drifted or errored. Review the change; re-bless with UPDATE_API_SNAPSHOT=1 if intended.`,
  )
  process.exit(EXIT_CODES.api_drifted)
}
console.log(`✓ ${pkg.name}: public API surface matches (${entries.length} entries)`)
