// TanStack AI adapter. The same generated registry + bridge router as the Vercel
// `/ai-sdk` adapter, in TanStack's isomorphic tool shape: server-registerable
// definitions for `chat({ tools })`, and browser `.client()` tools bound to the live
// editor for `useChat({ connection, tools })`. Each zod input schema is wrapped so the
// nulls OpenAI strict mode sends read as omitted fields; `@tanstack/ai` is the only
// added peer, pulled solely by this subpath.

import { type AnyClientTool, type SchemaInput, type ToolDefinition, toolDefinition } from '@tanstack/ai'
import { z } from 'zod'
import { isPlainObject } from './is-plain-object'
import { TOOL_DEFINITIONS, type SimplePDFToolName } from './generated/tools'
import { isSimplePDFToolName, routeToolCall } from './tools'
import type { Embed } from './types'

export type { SimplePDFToolName } from './generated/tools'

type JSONSchemaNode = z.core.JSONSchema._JSONSchema

type ToolInputSchema = (typeof TOOL_DEFINITIONS)[SimplePDFToolName]['inputSchema']

type SimplePDFToolDefinition = ToolDefinition<z.ZodPipe<z.core.$ZodTransform, ToolInputSchema>, SchemaInput, SimplePDFToolName>

const TOOL_NAMES: readonly SimplePDFToolName[] = Object.keys(TOOL_DEFINITIONS).filter(isSimplePDFToolName)

const acceptsNull = (node: JSONSchemaNode | undefined): boolean => {
  if (typeof node !== 'object') {
    return node === true
  }
  const nullType = node.type === 'null' || (Array.isArray(node.type) && node.type.includes('null'))
  return nullType || (node.anyOf ?? []).some(acceptsNull)
}

// TanStack's OpenAI adapter sends tools in strict mode, which makes every optional property
// required-or-null: drop a null on a declared, optional property that does not take null.
// Anything else stays as sent, for the tool schema to accept or reject.
// CF: test/tanstack-ai.test.ts (accepts the nulls OpenAI strict mode sends)
const dropWidenedNulls = (value: unknown, node: JSONSchemaNode | undefined): unknown => {
  if (typeof node !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    const items: unknown[] = value
    const itemNode = Array.isArray(node.items) ? undefined : node.items
    return items.map((item) => dropWidenedNulls(item, itemNode))
  }
  if (!isPlainObject(value)) {
    return value
  }
  const keys = Object.keys(value)
  const variant = node.anyOf
    ? node.anyOf.find((candidate) => keys.every((key) => Object.hasOwn(candidate.properties ?? {}, key)))
    : node
  if (variant === undefined) {
    return value
  }
  const properties = variant.properties ?? {}
  const required = variant.required ?? []
  const declaredNode = (key: string): JSONSchemaNode | undefined => (Object.hasOwn(properties, key) ? properties[key] : undefined)
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, item]) => item !== null || required.includes(key) || acceptsNull(declaredNode(key) ?? true))
      .map(([key, item]) => [key, dropWidenedNulls(item, declaredNode(key))]),
  )
}

// One definition per tool, built once (name + description + zod input schema): the unit
// `chat({ tools })` registers and `.client()` / `.server()` instantiate from. The
// preprocess leaves the JSON schema sent to the model unchanged.
const define = (name: SimplePDFToolName): SimplePDFToolDefinition => {
  const { description, inputSchema } = TOOL_DEFINITIONS[name]
  const sentSchema = z.toJSONSchema(inputSchema, { io: 'input' })
  return toolDefinition({
    name,
    description,
    inputSchema: z.preprocess((input) => dropWidenedNulls(input, sentSchema), inputSchema),
  })
}

const DEFINITIONS: readonly SimplePDFToolDefinition[] = TOOL_NAMES.map(define)

// Server: execute-less definitions for `chat({ tools })`, so the model is aware of
// the tools. A fresh array each call so the host can pick/omit (e.g. gate submit XOR
// download) without mutating shared state.
export const simplePDFToolDefinitions = (): SimplePDFToolDefinition[] => [...DEFINITIONS]

// Browser: the same definitions bound to the live editor via `.client()`, passed
// straight to `useChat({ connection, tools })`. Each call validates input against the
// tool schema and dispatches to the matching editor action, resolving to a BridgeResult.
export const createSimplePDFTools = ({ embed }: { embed: Embed }): AnyClientTool[] =>
  DEFINITIONS.map((definition) => definition.client((input) => routeToolCall(embed.actions, definition.name, input)))
