// Type-resolution guard, shared by the workspace packages. A scratch consumer imports every
// public subpath of a built package from a CommonJS file (when the subpath has a `require`
// condition) and from an ESM file, and tsc checks both under node16 resolution, so a
// declaration that resolves to the wrong module format (TS1479) or carries an extensionless
// relative import (TS2834) fails CI instead of a consumer's build. Run after that package's build.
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
const consumerDir = join(packageDir, 'tmp', 'type-resolution')

const subpaths = Object.entries(pkg.exports).map(([subpath, conditions]) => ({
  spec: subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`,
  hasRequire: conditions.require !== undefined,
}))
const toImports = (specs) =>
  `${specs.map((spec, index) => `import * as entry${index} from '${spec}'`).join('\n')}\nexport const entries = [${specs.map((_, index) => `entry${index}`).join(', ')}]\n`

rmSync(consumerDir, { recursive: true, force: true })
mkdirSync(consumerDir, { recursive: true })
writeFileSync(join(consumerDir, 'package.json'), JSON.stringify({ private: true, type: 'commonjs' }))
writeFileSync(
  join(consumerDir, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: { module: 'node16', moduleResolution: 'node16', strict: true, noEmit: true, jsx: 'react-jsx', types: [] },
    include: ['consumer.cts', 'consumer.mts'],
  }),
)
writeFileSync(join(consumerDir, 'consumer.cts'), toImports(subpaths.filter((entry) => entry.hasRequire).map((entry) => entry.spec)))
writeFileSync(join(consumerDir, 'consumer.mts'), toImports(subpaths.map((entry) => entry.spec)))

const run = spawnSync(process.execPath, [tsc, '-p', consumerDir], { encoding: 'utf8' })
rmSync(consumerDir, { recursive: true, force: true })

// A diagnostic is `<file>(<line>,<col>): error TSn: ...`, or `error TSn: ...` with no location.
const diagnostics = `${run.stdout ?? ''}${run.stderr ?? ''}`
  .split('\n')
  .map((line) => line.match(/^(?:(.+?)\(\d+,\d+\): )?error TS\d+:/))
  .filter((match) => match !== null)
const isThirdParty = (match) => match[1] !== undefined && match[1].includes('node_modules/')
const ownErrors = diagnostics.filter((match) => !isThirdParty(match)).map((match) => match.input)

// tsc exits non-zero on any type error, third-party ones included; a non-zero exit with no
// diagnostic at all means it never type-checked (a crash, a spawn failure).
if (run.status !== 0 && diagnostics.length === 0) {
  console.error(`✗ tsc did not run: status ${run.status}, ${run.error?.message ?? run.stderr}`)
  process.exit(EXIT_CODES.tsc_failed)
}
for (const error of ownErrors) {
  console.error(`✗ ${error}`)
}
if (ownErrors.length > 0) {
  process.exit(EXIT_CODES.resolution_errors)
}
console.log(`✓ ${pkg.name}: ${subpaths.length} subpaths resolve under node16 (require + import)`)
