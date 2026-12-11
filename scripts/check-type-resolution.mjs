// Type-resolution guard, shared by the workspace packages. A scratch consumer imports every
// public subpath of a built package from a CommonJS file (when the subpath has a `require`
// condition) and from an ESM file, and tsc checks both under node16 resolution, so a
// declaration that resolves to the wrong module format (TS1479) or carries an extensionless
// relative import (TS2834) fails CI instead of a consumer's build. Run after that package's build.
//
//   node ../scripts/check-type-resolution.mjs <packageDir>   (defaults to the cwd)
//
// Errors inside third-party declarations (any path under node_modules) are not ours to fix
// and are ignored.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = resolve(process.argv[2] ?? '.')
const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'))
const tsc = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules/.bin/tsc')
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

const output = (() => {
  try {
    return execFileSync(tsc, ['-p', consumerDir], { encoding: 'utf8' })
  } catch (error) {
    // tsc exits non-zero on any type error, third-party ones included; only a failure to run it is fatal.
    if (typeof error.status !== 'number') {
      throw error
    }
    return `${error.stdout ?? ''}${error.stderr ?? ''}`
  }
})()
rmSync(consumerDir, { recursive: true, force: true })

const errors = output
  .split('\n')
  .filter((line) => / error TS\d+:/.test(line) && !line.includes('node_modules/'))
for (const error of errors) {
  console.error(`✗ ${error}`)
}
if (errors.length === 0) {
  console.log(`✓ ${pkg.name}: ${subpaths.length} subpaths resolve under node16 (require + import)`)
}
process.exit(errors.length === 0 ? 0 : 1)
