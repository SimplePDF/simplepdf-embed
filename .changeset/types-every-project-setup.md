---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**The TypeScript types now load in more project setups.**
- `@simplepdf/react-embed-pdf`'s entry points (`@simplepdf/react-embed-pdf`, `/ai-sdk`, `/tanstack-ai`) no longer fail on TypeScript 6 and 7 with TS2882 (`import './styles.scss'` in the declarations).
- CommonJS projects (`require`) get CommonJS type declarations from `@simplepdf/embed` and `@simplepdf/react-embed-pdf`, so TypeScript no longer reports TS1479 under `node16` module resolution.
- `@simplepdf/react-embed-pdf`'s types also load in ESM projects that use `node16` or `nodenext` module resolution.
- Subpaths such as `@simplepdf/embed/schemas` now have types under `node10` module resolution, the TypeScript 5 default for `"module": "commonjs"`. The `/tanstack-ai` entries stay `import`-only, as in `exports`.
- With `exactOptionalPropertyTypes` turned on, methods with optional input fields accept a value parsed by the schemas from `@simplepdf/embed/schemas` as is. Each method's argument type is exported, e.g. `DeleteFieldsArgument`; in that mode, a custom implementation of the actions (a test mock, for example) types its parameters with these argument types, not the stricter `*Input` ones.
- In the same mode, `createEmbed` options and `<EmbedPDF>` props accept values that may be `undefined`, except `mode` (which tells inline from modal) and `webMCP.exclude`.
- As a result, in that mode `'locale' in options` no longer narrows an option to a defined value.
