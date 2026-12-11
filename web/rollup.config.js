import typescript6 from '@typescript/typescript6';
import typescript from 'rollup-plugin-typescript2';
import terser from '@rollup/plugin-terser';
import { nodeResolve } from '@rollup/plugin-node-resolve';
import { dts } from 'rollup-plugin-dts';

import pkg from './package.json' with { type: 'json' };

function createOutputConfig({ file, minify }) {
  return {
    file,
    format: 'umd',
    inlineDynamicImports: true,
    name: 'simplePDF',
    strict: true,
    plugins: minify ? [terser({ format: { comments: false } })] : [],
  };
}

const code = {
  input: 'src/index.ts',
  output: [
    createOutputConfig({ file: pkg.main, minify: false }),
    createOutputConfig({
      file: pkg.main.replace('.js', '.min.js'),
      minify: true,
    }),
  ],
  plugins: [
    nodeResolve({ browser: true }),
    typescript({ typescript: typescript6, tsconfigOverride: { compilerOptions: { declaration: false } } }),
  ],
  external: [],
};

// One declaration file with no relative imports, so ESM consumers under node16 / nodenext
// resolution load it (an extensionless `./types` import fails there with TS2834).
const declarations = {
  input: 'src/index.ts',
  output: { file: pkg.types, format: 'es' },
  plugins: [dts()],
  external: (id) => id === '@simplepdf/embed' || id.startsWith('@simplepdf/embed/'),
};

export default [code, declarations];
