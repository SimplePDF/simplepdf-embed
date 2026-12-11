import scss from 'rollup-plugin-scss';
import postcss from 'postcss';
import autoprefixer from 'autoprefixer';
import typescript6 from '@typescript/typescript6';
import typescript from 'rollup-plugin-typescript2';
import { dts } from 'rollup-plugin-dts';

import pkg from './package.json' with { type: 'json' };

// Dual CJS + ESM, for require() and import consumers.
// react / react-dom / zod / the core are external (peer or dependency), resolved at the
// consumer rather than bundled in.
const isExternal = (id) =>
  id === 'react' ||
  id === 'react-dom' ||
  id === 'zod' ||
  id === '@tanstack/ai' ||
  id === '@simplepdf/embed' ||
  id.startsWith('@simplepdf/embed/');

// Three entries mirroring the core: the zod-free root, plus the opt-in agentic /ai-sdk
// (pulls zod) and /tanstack-ai (pulls zod + @tanstack/ai). The root loads neither.
const input = { index: 'src/index.tsx', 'ai-sdk': 'src/ai-sdk.tsx', 'tanstack-ai': 'src/tanstack-ai.tsx' };

// The stylesheet is injected by the JS bundle; its import has no place in the declarations.
const dropStylesheets = {
  name: 'drop-stylesheets',
  resolveId: (id) => (id.endsWith('.scss') ? { id, external: false } : null),
  load: (id) => (id.endsWith('.scss') ? '' : null),
};

const code = {
  input,
  output: [
    {
      dir: 'dist',
      format: 'cjs',
      exports: 'named',
      entryFileNames: '[name].cjs',
      chunkFileNames: 'chunks/[name]-[hash].cjs',
    },
    {
      dir: 'dist',
      format: 'es',
      exports: 'named',
      entryFileNames: '[name].esm.js',
      chunkFileNames: 'chunks/[name]-[hash].esm.js',
    },
  ],
  plugins: [
    scss({
      processor: () => postcss([autoprefixer()]),
      outputStyle: 'compressed',
      insert: true,
    }),
    // TypeScript 7 ships no compiler API; the plugin compiles through the 6.x compatibility package.
    typescript({
      typescript: typescript6,
      tsconfigOverride: {
        exclude: ['node_modules', 'src/**/*.test.ts', 'src/**/*.test.tsx', 'src/**/*.test-d.ts', 'vitest.setup.ts'],
      },
    }),
  ],
  external: isExternal,
};

// Runs after the code build, whose per-file declarations stay for deep imports (dist/embed-pdf.d.ts,
// which `node10` reaches since it ignores `exports`) and whose entry declarations it replaces.
// One declaration file per entry and module format, with no extensionless relative imports:
// `.d.ts` for import, `.d.cts` for require (only the entries `exports` gives a `require`
// condition), so a CommonJS consumer under node16 resolution gets CommonJS types.
// CF: https://www.typescriptlang.org/docs/handbook/modules/reference.html#packagejson-exports
const declarationsFor = ({ entries, extension }) => ({
  input: entries,
  output: {
    dir: 'dist',
    format: 'es',
    entryFileNames: `[name].${extension}`,
    chunkFileNames: `chunks/[name]-[hash].${extension}`,
  },
  plugins: [dropStylesheets, dts()],
  external: isExternal,
});
const requireEntries = Object.fromEntries(
  Object.entries(input).filter(([name]) => pkg.exports[name === 'index' ? '.' : `./${name}`].require !== undefined),
);

export default [
  code,
  declarationsFor({ entries: input, extension: 'd.ts' }),
  declarationsFor({ entries: requireEntries, extension: 'd.cts' }),
];
