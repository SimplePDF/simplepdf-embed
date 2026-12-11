// TanStack AI adapter. The same generated registry + bridge router as the Vercel
// `/ai-sdk` adapter, in TanStack's isomorphic tool shape: server-registerable
// definitions for `chat({ tools })`, and browser `.client()` tools bound to the live
// editor for `useChat({ connection, tools })`. The zod input schemas drop
// in directly (TanStack accepts any Standard Schema); `@tanstack/ai` is the only
// added peer, pulled solely by this subpath.

import { type AnyClientTool, convertSchemaToJsonSchema, type JSONSchema, toolDefinition } from '@tanstack/ai'
import { z } from 'zod'
import { TOOL_DEFINITIONS, type SimplePDFToolName } from './generated/tools'
import { isSimplePDFToolName, routeToolCall } from './tools'
import type { Embed } from './types'

export type { SimplePDFToolName } from './generated/tools'

const TOOL_NAMES: readonly SimplePDFToolName[] = Object.keys(TOOL_DEFINITIONS).filter(isSimplePDFToolName)

const acceptsNull = (schema: JSONSchema | undefined): boolean => {
  if (schema === undefined) {
    return false
  }
  const nullType = schema.type === 'null' || (Array.isArray(schema.type) && schema.type.includes('null'))
  return nullType || (schema.anyOf ?? []).some(acceptsNull)
}

// TanStack's OpenAI adapter sends tools in strict mode, which makes every optional property
// required-or-null: drop a null the schema does not accept on a property it does not require.
// CF: test/tanstack-ai.test.ts (accepts the nulls OpenAI strict mode sends)
const dropWidenedNulls = (value: unknown, schema: JSONSchema | undefined): unknown => {
  if (schema === undefined || typeof value !== 'object' || value === null) {
    return value
  }
  if (Array.isArray(value)) {
    const items: unknown[] = value
    const itemSchema = Array.isArray(schema.items) ? undefined : schema.items
    return items.map((item) => dropWidenedNulls(item, itemSchema))
  }
  const keys = Object.keys(value)
  const variant = schema.anyOf?.find((candidate) => keys.every((key) => key in (candidate.properties ?? {}))) ?? schema
  const required = variant.required ?? []
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, item]) => item !== null || required.includes(key) || acceptsNull(variant.properties?.[key]))
      .map(([key, item]) => [key, dropWidenedNulls(item, variant.properties?.[key])]),
  )
}

// One shared definition per tool (name + description + zod input schema): the unit
// `chat({ tools })` registers and `.client()` / `.server()` instantiate from. The
// preprocess leaves the JSON schema sent to the model unchanged.
const define = (name: SimplePDFToolName) => {
  const { description, inputSchema } = TOOL_DEFINITIONS[name]
  const sentSchema = convertSchemaToJsonSchema(inputSchema)
  return toolDefinition({
    name,
    description,
    inputSchema: z.preprocess((input) => dropWidenedNulls(input, sentSchema), inputSchema),
  })
}

// Server: execute-less definitions for `chat({ tools })`, so the model is aware of
// the tools. A fresh array each call so the host can pick/omit (e.g. gate submit XOR
// download) without mutating shared state.
export const simplePDFToolDefinitions = (): ReturnType<typeof define>[] => TOOL_NAMES.map(define)

// Browser: the same definitions bound to the live editor via `.client()`, passed
// straight to `useChat({ connection, tools })`. Each call validates input against the
// tool schema and dispatches to the matching editor action, resolving to a BridgeResult.
export const createSimplePDFTools = ({ embed }: { embed: Embed }): AnyClientTool[] =>
  TOOL_NAMES.map((name) => define(name).client((input) => routeToolCall(embed.actions, name, input)))
