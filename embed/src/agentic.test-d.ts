// Type-stability assertions for the agentic adapters. No runtime: this file is picked up
// by `test:types` (tsc --noEmit includes `src`) but NOT by the build (explicit tsup entries)
// nor the vitest runner (which globs `*.test.ts`, not `*.test-d.ts`). A change to a public
// agentic type fails CI here, forcing a deliberate review.
import { expectTypeOf } from 'vitest'
import type { AnyClientTool } from '@tanstack/ai'
import { createSimplePDFTools, simplePDFToolDefinitions, type SimplePDFToolName } from './tanstack-ai'
import type { z } from 'zod'
import { SIMPLEPDF_TOOLS } from './tools'
import type {
  BatchSetFieldValuesInput as BatchSetFieldValuesInputSchema,
  DeleteFieldsInput as DeleteFieldsInputSchema,
  SetFieldValueInput as SetFieldValueInputSchema,
} from './generated/schemas'
import type { createEmbed, EmbedDocument } from './mount'
import type {
  BatchSetFieldValuesInput,
  BuildPdfOutput,
  DeleteFieldsInput,
  GetFieldsOutput,
  IframeActions,
  SetFieldValueInput,
} from './types'
import type { WebMCPOptions } from './webmcp-shared'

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
// An implementation takes the argument type: one typed with the exact input cannot handle the
// `undefined` a caller may now pass, so it does not fit.
expectTypeOf<(input?: DeleteFieldsInput) => ReturnType<IframeActions['deleteFields']>>().not.toExtend<
  IframeActions['deleteFields']
>()
// The exported inputs and a parsed tool call are writes the actions take, and so is a record read from the list with a new value
type SetFieldValueParameter = Parameters<IframeActions['setFieldValue']>[0]
type FieldRecord = GetFieldsOutput['fields'][number]
type BatchSetFieldValuesParameter = Parameters<IframeActions['batchSetFieldValues']>[0]
expectTypeOf<SetFieldValueInput>().toExtend<SetFieldValueParameter>()
expectTypeOf<z.infer<typeof SetFieldValueInputSchema>>().toExtend<SetFieldValueParameter>()
expectTypeOf<BatchSetFieldValuesInput>().toExtend<BatchSetFieldValuesParameter>()
expectTypeOf<z.infer<typeof BatchSetFieldValuesInputSchema>>().toExtend<BatchSetFieldValuesParameter>()
expectTypeOf<{ fieldId: string; value: null }>().toExtend<SetFieldValueParameter>()
expectTypeOf<SetFieldValueInput['value']>().toEqualTypeOf<string | null>()
expectTypeOf<BatchSetFieldValuesInput['updates'][number]['value']>().toEqualTypeOf<string | null>()
expectTypeOf<{ fieldId: string; segments: { text: string; bold: true }[] }>().not.toExtend<SetFieldValueParameter>()
expectTypeOf<{ fieldId: string; value: string; segments: { text: string; bold: true }[] }>().toExtend<SetFieldValueParameter>()
expectTypeOf<Omit<FieldRecord, 'value'> & { value: string }>().toExtend<SetFieldValueParameter>()
// Every optional option takes `undefined` as well (a member missing `| undefined` fails here):
// each optional key set to `undefined` must still be a valid value.
type OptionalKeysSetToUndefined<TObject> = {
  [TKey in keyof TObject]-?: {} extends Pick<TObject, TKey> ? undefined : TObject[TKey]
}
type CreateEmbedOptions = Parameters<typeof createEmbed>[0]
expectTypeOf<OptionalKeysSetToUndefined<CreateEmbedOptions>>().toExtend<CreateEmbedOptions>()
expectTypeOf<OptionalKeysSetToUndefined<NonNullable<CreateEmbedOptions['iframeAttrs']>>>().toExtend<
  NonNullable<CreateEmbedOptions['iframeAttrs']>
>()
expectTypeOf<OptionalKeysSetToUndefined<EmbedDocument>>().toExtend<EmbedDocument>()
// WebMCPOptions is also read back (web returns it in `config`), so its members stay exact.
expectTypeOf<{ enabled: true; exclude: undefined }>().not.toExtend<WebMCPOptions>()

// A successful build from an editor older than the lint report has no `lint`, so it stays optional.
type SucceededBuild = Extract<BuildPdfOutput, { status: 'succeeded' }>
expectTypeOf<Omit<SucceededBuild, 'lint'>>().toExtend<SucceededBuild>()
expectTypeOf<Required<SucceededBuild>['lint']['coverage']>().toEqualTypeOf<'complete' | 'partial' | 'unavailable'>()
