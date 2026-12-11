// Post-build step, shared by the workspace packages. The bundlers emit CommonJS (`.cjs` +
// `.d.cts`) for every entry, but a subpath whose `exports` entry has no `require` condition
// (an ESM-only peer, e.g. TanStack AI) can never reach them, so they are deleted instead of
// shipped. Derived from the package's own `exports`, so a new ESM-only subpath needs no edit here.
//
//   node ../scripts/drop-unreachable-cjs.mjs <packageDir>   (defaults to the cwd)

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const packageDir = resolve(process.argv[2] ?? '.')
const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))

const unreachable = Object.values(pkg.exports)
  .filter((conditions) => conditions.require === undefined)
  .map((conditions) => conditions.import.types.replace(/\.d\.ts$/, ''))
  .flatMap((stem) => [`${stem}.cjs`, `${stem}.d.cts`])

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
