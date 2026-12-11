// Type-stability assertions for the agentic adapters. No runtime: this file is picked up
// by `test:types` (tsc --noEmit includes `src`) but NOT by the build (explicit tsup entries)
// nor the vitest runner (which globs `*.test.ts`, not `*.test-d.ts`). A change to a public
// agentic type fails CI here, forcing a deliberate review.
import { expectTypeOf } from 'vitest'
import type { AnyClientTool } from '@tanstack/ai'
import { createSimplePDFTools, simplePDFToolDefinitions, type SimplePDFToolName } from './tanstack-ai'
import type { z } from 'zod'
import { SIMPLEPDF_TOOLS } from './tools'
import type { DeleteFieldsInput as DeleteFieldsInputSchema } from './generated/schemas'
import type { createEmbed } from './mount'
import type { DeleteFieldsInput, IframeActions, Locale } from './types'

// `loadDocument` is not part of the agentic tool set (it is excluded from TOOL_DEFINITIONS).
expectTypeOf<SimplePDFToolName>().not.toEqualTypeOf<SimplePDFToolName | 'loadDocument'>()

// Server definitions stay name-strict: each element's `name` is the literal union, not `string`.
expectTypeOf<ReturnType<typeof simplePDFToolDefinitions>[number]['name']>().toEqualTypeOf<SimplePDFToolName>()

// Browser tools are the documented `AnyClientTool[]`, passed straight to useChat({ tools }).
expectTypeOf<ReturnType<typeof createSimplePDFTools>>().toEqualTypeOf<AnyClientTool[]>()

// Provider-compatible JSON must retain the canonical discriminated input in TypeScript.
type AdvertisedBuildInput = z.infer<typeof SIMPLEPDF_TOOLS.buildPdf.inputSchema>
expectTypeOf<AdvertisedBuildInput>().toExtend<Parameters<IframeActions['buildPdf']>[0]>()
expectTypeOf<{ action: 'build' }>().not.toExtend<AdvertisedBuildInput>()
expectTypeOf<Extract<AdvertisedBuildInput, { action: 'build' }>['code']>().toEqualTypeOf<string>()

// Under exactOptionalPropertyTypes, an exported input stays exact (so `'page' in input`
// narrows to `number`) while the method accepts a zod-parsed value, whose optional keys
// infer as `T | undefined`.
expectTypeOf<Required<DeleteFieldsInput>['page']>().toEqualTypeOf<number>()
expectTypeOf<z.infer<typeof DeleteFieldsInputSchema>>().toExtend<Parameters<IframeActions['deleteFields']>[0]>()
// The same holds for createEmbed's options: a value that may be undefined passes as is.
expectTypeOf<{
  target: string
  companyIdentifier: string
  document: { url: string; page: number | undefined }
  locale: Locale | undefined
  webMCP: { enabled: true; exclude: undefined } | undefined
}>().toExtend<Parameters<typeof createEmbed>[0]>()
