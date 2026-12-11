// Post-build step, shared by the workspace packages. The bundlers emit a CommonJS bundle (`.cjs`)
// for every entry, but Node never loads one whose subpath has no `require` condition (an
// ESM-only peer, e.g. TanStack AI: `exports` is enforced at runtime), so it is deleted instead of
// shipped. Its `.d.cts` stays: `node10` ignores `exports`, so a type-only deep import of
// `dist/<entry>.cjs` still resolves to it. Derived from the package's own `exports`.
//
//   node ../scripts/drop-unreachable-cjs.mjs <packageDir>   (defaults to the cwd)

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const packageDir = resolve(process.argv[2] ?? '.')
const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))

const unreachable = Object.values(pkg.exports)
  .filter((conditions) => conditions.require === undefined)
  .map((conditions) => conditions.import.types.replace(/\.d\.ts$/, ''))
  .map((stem) => `${stem}.cjs`)

// A missing file means the bundler's output names changed: fail rather than ship it under a new name.
const missing = unreachable.filter((file) => !existsSync(join(packageDir, file)))
if (missing.length > 0) {
  console.error(`✗ expected build outputs not found: ${missing.join(', ')}`)
  process.exit(1)
}
for (const file of unreachable) {
  rmSync(join(packageDir, file))
  console.log(`dropped ${file} (no require condition)`)
}
