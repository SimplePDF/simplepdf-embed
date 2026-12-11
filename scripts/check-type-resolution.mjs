// Type-resolution guard, shared by the workspace packages. Scratch consumers import every
// public subpath of a built package and tsc checks them, so a broken declaration fails CI
// instead of a consumer's build. Run after that package's build. Each project runs on the
// package's own TypeScript (7) and on TypeScript 5, the major most consumers still compile with.
//   - node16: a CommonJS file value-imports every subpath with a `require` condition and an
//     ESM file every subpath, so a declaration of the wrong module format (TS1479) or an
//     extensionless relative import (TS2834) fails; the ESM file also compares the exports
//     each subpath's `require` and `import` declarations name, so a `require` condition
//     pointing at the wrong file fails.
//   - nodenext: a CommonJS file type-imports every subpath, so an ESM-only subpath stays
//     nameable in types from CommonJS (what a flat `types` fallback provides).
//   - node10 (TypeScript 5 only; 7 removed it) ignores `exports`: a file imports every subpath
//     with a `require` condition, so one missing from `typesVersions` fails.
// Before compiling, the exports map's shape is asserted: `import.types` is a .d.ts, `require.types`
// a .d.cts, a flat `types` fallback equals `import.types`, and `typesVersions` maps exactly the
// subpaths with a `require` condition (an ESM-only subpath must not compile under node10, where
// it would only fail at runtime). A package without `exports` (web) is checked through its root.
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
const scratchDir = join(packageDir, 'tmp', 'type-resolution')

const tscFrom = ({ from, name }) => {
  const manifest = createRequire(from).resolve(`${name}/package.json`)
  return join(dirname(manifest), JSON.parse(readFileSync(manifest, 'utf8')).bin.tsc)
}
// The package's own TypeScript, resolved as Node would from the package (never the 6.x that
// api-extractor hoists to the root), and the root's `typescript5` alias.
const compilers = [
  { label: 'ts7', tsc: tscFrom({ from: join(packageDir, 'package.json'), name: 'typescript' }), node10: false },
  { label: 'ts5', tsc: tscFrom({ from: import.meta.url, name: 'typescript5' }), node10: true },
]

const exportsMap = pkg.exports ?? { '.': {} }
const subpaths = Object.entries(exportsMap).map(([subpath, conditions]) => ({
  spec: subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`,
  hasRequire: conditions.require !== undefined,
}))

const shapeErrors =
  pkg.exports === undefined
    ? []
    : [
        ...Object.entries(pkg.exports).flatMap(([subpath, conditions]) => [
          ...(conditions.import?.types?.endsWith('.d.ts') ? [] : [`${subpath}: import.types must be a .d.ts`]),
          ...(conditions.require === undefined || conditions.require.types?.endsWith('.d.cts')
            ? []
            : [`${subpath}: require.types must be a .d.cts`]),
          ...(conditions.types === undefined || conditions.types === conditions.import?.types
            ? []
            : [`${subpath}: the flat types fallback must equal import.types`]),
        ]),
        ...(() => {
          const expected = {
            '*': Object.fromEntries(
              Object.entries(pkg.exports)
                .filter(([subpath, conditions]) => subpath !== '.' && conditions.require !== undefined)
                .map(([subpath, conditions]) => [subpath.slice(2), [conditions.import.types]]),
            ),
          }
          return JSON.stringify(pkg.typesVersions) === JSON.stringify(expected)
            ? []
            : [`typesVersions must be ${JSON.stringify(expected)}`]
        })(),
      ]
for (const error of shapeErrors) {
  console.error(`✗ exports: ${error}`)
}
if (shapeErrors.length > 0) {
  process.exit(EXIT_CODES.resolution_errors)
}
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
    compilerOptions: { module: 'node16', moduleResolution: 'node16' },
    files: { 'consumer.cts': valueImports(requireSpecs), 'consumer.mts': `${valueImports(allSpecs)}\n${sameExports(requireSpecs)}` },
  },
  {
    resolution: 'nodenext',
    compilerOptions: { module: 'nodenext', moduleResolution: 'nodenext' },
    files: { 'consumer.cts': typeImports(allSpecs) },
  },
  {
    resolution: 'node10',
    // zod's own declarations need interop under node10; every CommonJS consumer of zod sets it.
    compilerOptions: { module: 'commonjs', moduleResolution: 'node10', esModuleInterop: true },
    files: { 'consumer.ts': typeImports(pkg.exports === undefined ? allSpecs : requireSpecs) },
  },
]

// A diagnostic is `<file>(<line>,<col>): error TSn: ...`, or `error TSn: ...` with no location.
const checkProject = ({ compiler, project }) => {
  const label = `${compiler.label} ${project.resolution}`
  const projectDir = join(scratchDir, `${compiler.label}-${project.resolution}`)
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(join(projectDir, 'package.json'), JSON.stringify({ private: true, type: 'commonjs' }))
  writeFileSync(
    join(projectDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { ...project.compilerOptions, target: 'es2022', lib: ['es2022', 'dom'], strict: true, noEmit: true, types: [] },
      include: Object.keys(project.files),
    }),
  )
  for (const [name, source] of Object.entries(project.files)) {
    writeFileSync(join(projectDir, name), `${source}\n`)
  }
  const run = spawnSync(process.execPath, [compiler.tsc, '-p', projectDir], { encoding: 'utf8' })
  const diagnostics = `${run.stdout ?? ''}${run.stderr ?? ''}`
    .split('\n')
    .map((line) => line.match(/^(?:(.+?)\(\d+,\d+\): )?error TS\d+:/))
    .filter((match) => match !== null)
  // tsc exits non-zero on any type error, third-party ones included; a non-zero exit with no
  // diagnostic at all means it never type-checked (a crash, a spawn failure).
  const ran = run.status === 0 || diagnostics.length > 0
  const ownErrors = diagnostics
    .filter((match) => match[1] === undefined || !match[1].includes('node_modules/'))
    .map((match) => `${label}: ${match.input}`)
  return { label, ran, ownErrors, failure: `status ${run.status}, ${run.error?.message ?? run.stderr}` }
}

rmSync(scratchDir, { recursive: true, force: true })
const results = compilers
  .flatMap((compiler) =>
    projects.filter((project) => project.resolution !== 'node10' || compiler.node10).map((project) => ({ compiler, project })),
  )
  .map(checkProject)
rmSync(scratchDir, { recursive: true, force: true })

const notRun = results.filter((result) => !result.ran)
for (const result of notRun) {
  console.error(`✗ tsc did not run (${result.label}): ${result.failure}`)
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
console.log(`✓ ${pkg.name}: ${subpaths.length} subpaths resolve (${results.map((result) => result.label).join(', ')})`)
