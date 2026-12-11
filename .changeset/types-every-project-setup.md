---
'@simplepdf/embed': patch
'@simplepdf/react-embed-pdf': patch
'@simplepdf/web-embed-pdf': patch
---

**The TypeScript types now load in every project setup.**
- CommonJS projects (`require`) get CommonJS type declarations from `@simplepdf/embed` and `@simplepdf/react-embed-pdf`, so TypeScript no longer reports TS1479 under `node16` or `nodenext` module resolution.
- `@simplepdf/react-embed-pdf`'s types also load in ESM projects that use `node16` or `nodenext` module resolution.
- With `exactOptionalPropertyTypes` turned on, a value parsed by the SDK's zod schemas now passes straight to the matching method.
- `@simplepdf/web-embed-pdf` no longer ships its test files.
