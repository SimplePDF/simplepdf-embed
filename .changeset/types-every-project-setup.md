---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**The TypeScript types now load in more project setups.**
- `@simplepdf/react-embed-pdf`'s types no longer fail on TypeScript 6 and 7 with TS2882 (`import './styles.scss'` in the declarations).
- CommonJS projects (`require`) get CommonJS type declarations from `@simplepdf/embed` and `@simplepdf/react-embed-pdf`, so TypeScript no longer reports TS1479 under `node16` module resolution.
- `@simplepdf/react-embed-pdf`'s types also load in ESM projects that use `node16` or `nodenext` module resolution.
- Subpaths such as `@simplepdf/embed/schemas` now have types under `node10` module resolution, the TypeScript 5 default for `"module": "commonjs"`. The `/tanstack-ai` entries stay ESM-only: TanStack AI cannot be loaded with `require`.
- With `exactOptionalPropertyTypes` turned on, methods with optional input fields accept a value parsed by the schemas from `@simplepdf/embed/schemas` as is (each method's argument type is exported, e.g. `DeleteFieldsArgument`, which a custom implementation of the actions also takes), and `createEmbed` options and `<EmbedPDF>` props (except `mode`, which tells inline from modal) accept values that may be `undefined`. In that mode, `'locale' in options` no longer narrows an option to a defined value.
- The `/tanstack-ai` entries no longer ship a CommonJS bundle, which Node could not load (the package exports it only to `import`).
