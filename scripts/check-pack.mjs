// Packed-files guard, shared by the workspace packages. Lists what `npm pack` would publish and
// fails when a file the manifest points at (`main`, `module`, `unpkg`, `types`, every `exports`
// and `typesVersions` target) or a path passed as an argument is missing, so a `files` change
// that drops a published file fails CI instead of the release. The other checks read the
// workspace build, which a tarball can silently lack. Run after that package's build.
//
//   node ../scripts/check-pack.mjs <packageDir> [extra packed path...]

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [packageArgument, ...extraPaths] = process.argv.slice(2)
const packageDir = resolve(packageArgument ?? '.')
const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))

const leaves = (value) => {
  if (typeof value === 'string') {
    return [value]
  }
  if (Array.isArray(value)) {
    return value.flatMap(leaves)
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).flatMap(leaves)
  }
  return []
}
const normalize = (path) => path.replace(/^\.\//, '')

const required = [
  ...new Set(
    [pkg.main, pkg.module, pkg.unpkg, pkg.types, ...leaves(pkg.exports), ...leaves(pkg.typesVersions), ...extraPaths]
      .filter((path) => typeof path === 'string')
      .map(normalize),
  ),
]
const packed = new Set(
  JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: packageDir, encoding: 'utf8' }))[0].files.map(
    (file) => file.path,
  ),
)

const missing = required.filter((path) => !packed.has(path))
for (const path of missing) {
  console.error(`✗ ${pkg.name}: ${path} is not in the packed files`)
}
if (missing.length > 0) {
  process.exit(1)
}
console.log(`✓ ${pkg.name}: ${required.length} published paths are packed`)
