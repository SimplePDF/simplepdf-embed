// Type-resolution guard, shared by the workspace packages. Scratch consumers import every
// public subpath of a built package and tsc checks them, so a broken declaration fails CI
// instead of a consumer's build. Run after that package's build.
//   - node16: a CommonJS file value-imports every subpath with a `require` condition and an
//     ESM file every subpath, so a declaration of the wrong module format (TS1479) or an
//     extensionless relative import (TS2834) fails; the ESM file also compares the exports
//     each subpath's `require` and `import` declarations name, so a `require` condition
//     pointing at the wrong file fails.
//   - nodenext: a CommonJS file type-imports every subpath, so an ESM-only subpath stays
//     nameable in types from CommonJS (what a flat `types` fallback provides).
//   - node10 ignores `exports` and reads subpath types from `typesVersions`, which TypeScript 7
//     can no longer compile against, so that map is checked to equal the one `exports` implies.
//
//   node ../scripts/check-type-resolution.mjs <packageDir>   (defaults to the cwd)
//
// Errors located inside third-party declarations (a file under node_modules) are not ours
// to fix and are ignored.

import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'

const EXIT_CODES = { resolution_errors: 1, tsc_failed: 2 }

const packageDir = resolve(process.argv[2] ?? '.')
const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
// The package's own TypeScript, resolved as Node would from the package, never the 6.x that
// api-extractor hoists to the root.
const typescriptManifest = createRequire(join(packageDir, 'package.json')).resolve('typescript/package.json')
const tsc = join(dirname(typescriptManifest), JSON.parse(readFileSync(typescriptManifest, 'utf8')).bin.tsc)
const scratchDir = join(packageDir, 'tmp', 'type-resolution')

const subpaths = Object.entries(pkg.exports).map(([subpath, conditions]) => ({
  spec: subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`,
  hasRequire: conditions.require !== undefined,
}))
const requireSpecs = subpaths.filter((entry) => entry.hasRequire).map((entry) => entry.spec)
const allSpecs = subpaths.map((entry) => entry.spec)

const valueImports = (specs) => specs.map((spec, index) => `import * as entry${index} from '${spec}'`).join('\n')
const typeImports = (specs) => specs.map((spec, index) => `import type * as entry${index} from '${spec}'`).join('\n')
const sameExports = (specs) =>
  [
    // A CommonJS module seen from ESM gains a synthetic `default` export; it is not a difference.
    "type SameKeys<TEsm, TCjs> = [Exclude<keyof TEsm, keyof TCjs> | Exclude<keyof TCjs, keyof TEsm | 'default'>] extends [never] ? true : false",
    ...specs.flatMap((spec, index) => [
      `import type * as esm${index} from '${spec}' with { 'resolution-mode': 'import' }`,
      `import type * as cjs${index} from '${spec}' with { 'resolution-mode': 'require' }`,
      `export const same${index}: SameKeys<typeof esm${index}, typeof cjs${index}> = true`,
    ]),
  ].join('\n')

const projects = [
  {
    resolution: 'node16',
    files: { 'consumer.cts': valueImports(requireSpecs), 'consumer.mts': `${valueImports(allSpecs)}\n${sameExports(requireSpecs)}` },
  },
  { resolution: 'nodenext', files: { 'consumer.cts': typeImports(allSpecs) } },
]

// A diagnostic is `<file>(<line>,<col>): error TSn: ...`, or `error TSn: ...` with no location.
const checkProject = ({ resolution, files }) => {
  const projectDir = join(scratchDir, resolution)
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(join(projectDir, 'package.json'), JSON.stringify({ private: true, type: 'commonjs' }))
  writeFileSync(
    join(projectDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { module: resolution, moduleResolution: resolution, strict: true, noEmit: true, types: [] },
      include: Object.keys(files),
    }),
  )
  for (const [name, source] of Object.entries(files)) {
    writeFileSync(join(projectDir, name), `${source}\n`)
  }
  const run = spawnSync(process.execPath, [tsc, '-p', projectDir], { encoding: 'utf8' })
  const diagnostics = `${run.stdout ?? ''}${run.stderr ?? ''}`
    .split('\n')
    .map((line) => line.match(/^(?:(.+?)\(\d+,\d+\): )?error TS\d+:/))
    .filter((match) => match !== null)
  // tsc exits non-zero on any type error, third-party ones included; a non-zero exit with no
  // diagnostic at all means it never type-checked (a crash, a spawn failure).
  const ran = run.status === 0 || diagnostics.length > 0
  const ownErrors = diagnostics
    .filter((match) => match[1] === undefined || !match[1].includes('node_modules/'))
    .map((match) => `${resolution}: ${match.input}`)
  return { resolution, ran, ownErrors, failure: `status ${run.status}, ${run.error?.message ?? run.stderr}` }
}

const expectedTypesVersions = {
  '*': Object.fromEntries(
    Object.entries(pkg.exports)
      .filter(([subpath]) => subpath !== '.')
      .map(([subpath, conditions]) => [subpath.slice(2), [conditions.import.types]]),
  ),
}
if (JSON.stringify(pkg.typesVersions) !== JSON.stringify(expectedTypesVersions)) {
  console.error(`✗ node10: typesVersions must be ${JSON.stringify(expectedTypesVersions)}`)
  process.exit(EXIT_CODES.resolution_errors)
}

rmSync(scratchDir, { recursive: true, force: true })
const results = projects.map(checkProject)
rmSync(scratchDir, { recursive: true, force: true })

const notRun = results.filter((result) => !result.ran)
for (const result of notRun) {
  console.error(`✗ tsc did not run (${result.resolution}): ${result.failure}`)
}
if (notRun.length > 0) {
  process.exit(EXIT_CODES.tsc_failed)
}
const ownErrors = results.flatMap((result) => result.ownErrors)
for (const error of ownErrors) {
  console.error(`✗ ${error}`)
}
if (ownErrors.length > 0) {
  process.exit(EXIT_CODES.resolution_errors)
}
console.log(`✓ ${pkg.name}: ${subpaths.length} subpaths resolve under node16 (require + import), nodenext (type-only from CommonJS) and node10 (typesVersions)`)
