---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
---

**The TypeScript types now load in CommonJS projects and under `node16` and `nodenext` module resolution.**
- CommonJS projects (`require`) get CommonJS type declarations from `@simplepdf/embed` and `@simplepdf/react-embed-pdf`, so TypeScript no longer reports TS1479 under `node16` module resolution.
- `@simplepdf/react-embed-pdf`'s types also load in ESM projects that use `node16` or `nodenext` module resolution.
- With `exactOptionalPropertyTypes` turned on, a value parsed by the SDK's zod schemas now passes straight to the matching method.
