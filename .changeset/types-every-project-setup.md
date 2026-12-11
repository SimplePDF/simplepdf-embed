---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**The TypeScript types now load in projects that use `node16`, `nodenext` or `node10` module resolution.**
- CommonJS projects (`require`) get CommonJS type declarations from `@simplepdf/embed` and `@simplepdf/react-embed-pdf`, so TypeScript no longer reports TS1479 under `node16` module resolution.
- `@simplepdf/react-embed-pdf`'s types also load in ESM projects that use `node16` or `nodenext` module resolution.
- Subpaths such as `@simplepdf/embed/schemas` now have types under `node10` module resolution, the TypeScript 5 default for `"module": "commonjs"`.
- With `exactOptionalPropertyTypes` turned on, methods with optional input fields accept a value parsed by the schemas from `@simplepdf/embed/schemas` as is, and `createEmbed` options and `<EmbedPDF>` props accept values that may be `undefined`.
- The `/tanstack-ai` entry no longer ships CommonJS files, which nothing could load.
