// Export-load guard, shared by the workspace packages. Loads every public subpath of a
// built package per its export conditions (require + import), so an entry that resolves
// but throws at load (e.g. a CJS bundle requiring an ESM-only peer) fails CI, not the
// consumer, and compares the two conditions' export names. Run after that package's build.
//
// Run with --no-experimental-require-module so `require` behaves as on Node 18 (no require(esm)):
// a `require` condition pointing at an ESM file then fails instead of loading on newer Node.
//
//   node --no-experimental-require-module ../scripts/check-exports.mjs <packageDir>

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const EXIT_CODES = { export_failed: 1, require_esm_enabled: 2 }

if (process.features.require_module === true) {
  console.error('✗ run with --no-experimental-require-module: with require(esm) on, an ESM `require` target would load')
  process.exit(EXIT_CODES.require_esm_enabled)
}

const packageDir = resolve(process.argv[2] ?? '.')
const pkg = JSON.parse(readFileSync(resolve(packageDir, 'package.json'), 'utf8'))
const require = createRequire(import.meta.url)
const load = { require: (spec) => require(spec), import: (spec) => import(spec) }

const results = []
for (const [subpath, conditions] of Object.entries(pkg.exports)) {
  const spec = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`
  const loaded = {}
  for (const condition of ['require', 'import']) {
    if (conditions[condition] === undefined) {
      continue
    }
    try {
      loaded[condition] = await load[condition](spec)
      console.log(`✓ ${spec} [${condition}]`)
      results.push(true)
    } catch (error) {
      console.error(`✗ ${spec} [${condition}]: ${error.code ?? error.message}`)
      results.push(false)
    }
  }
  // Both conditions loaded: they must expose the same runtime exports, so a `require` pointing at
  // another entry's bundle (which loads fine) fails, and so does an `import` pointing at a CommonJS
  // bundle (its namespace adds `default` and `module.exports`). `__esModule` is CommonJS interop
  // metadata.
  if (loaded.require !== undefined && loaded.import !== undefined) {
    const namesOf = (module) => Object.keys(module).filter((name) => name !== '__esModule').sort().join(',')
    const same = namesOf(loaded.require) === namesOf(loaded.import)
    if (same) {
      console.log(`✓ ${spec}: require and import expose the same exports`)
    } else {
      console.error(`✗ ${spec}: require and import expose different exports (require: ${namesOf(loaded.require)}; import: ${namesOf(loaded.import)})`)
    }
    results.push(same)
  }
}

process.exit(results.every(Boolean) ? 0 : EXIT_CODES.export_failed)
