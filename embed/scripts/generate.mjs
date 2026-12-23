// Codegen: derive the package's typed surface from the committed embed-api.json
// (the canonical editor-interface contract). The editor iframe lib is the single
// source of truth; this script is the only consumer that re-materializes it as
// TypeScript. Run via `npm run generate` (wired into prebuild + pretest).
//
// Outputs, all derived from one source so they cannot hand-drift:
//   - src/generated/contract.ts          : plain TS types + const tables (locales, error codes,
//                                          operations, events), zero runtime deps.
//   - src/generated/bridge-vocabulary.ts : the few runtime values the zero-dep root imports
//                                          (method names, single-spelling request types, error prefixes),
//                                          kept apart so the root never loads the operations table.
//   - src/generated/schemas.ts           : zod schemas (peer dep), opt-in.
//   - src/generated/webmcp-tools.ts      : each operation's WebMCP tool record, verbatim, read
//                                          only by the lazily-loaded WebMCP module.
//   - src/generated/drift.ts             : compile-time guards tying the hand-written types and
//                                          the zod schemas to the contract.
//   - src/generated/tools.ts             : the agentic tool registry (object-root input schemas).
//
// The JSON Schema vocabulary in embed-api.json is closed and small (object/string/
// integer/number/boolean/null/array/enum/const/anyOf), so the emitter below covers
// it exhaustively rather than pulling a general json-schema-to-x dependency.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = join(HERE, '..')
const GENERATED_DIR = join(PKG_ROOT, 'src', 'generated')

const contract = JSON.parse(readFileSync(join(PKG_ROOT, 'embed-api.json'), 'utf8'))

// Join lines with exactly one trailing newline (no trailing blank lines that
// `git diff --check` would flag).
const renderFile = (lines) => `${lines.join('\n').replace(/\n+$/, '')}\n`

// Operations withheld from the /tools, /ai-sdk and /tanstack-ai subpaths (the WebMCP
// surface registers all of them, like the editor): load_document is a host/setup action
// there (the contract description says so).
const NON_AGENTIC_OPERATIONS = new Set(['load_document'])

// ---------------------------------------------------------------------------
// Naming helpers
// ---------------------------------------------------------------------------

/** snake_case / SCREAMING_SNAKE -> camelCase (GO_TO -> goTo, field_id -> fieldId).
 * Used for method/tool names AND object property keys: the SDK surface is camelCase,
 * while the wire stays snake_case (the bridge transforms between them). */
const toCamel = (name) =>
  name.toLowerCase().replace(/_([a-z])/g, (_, c) => c.toUpperCase())

/** snake_case request_type -> PascalCase type stem (go_to -> GoTo). */
const toPascal = (requestType) => {
  const camel = toCamel(requestType)
  return camel.charAt(0).toUpperCase() + camel.slice(1)
}

// Known enum sets mapped to named types for a readable generated surface.
// Comparison is order-insensitive on the enum members.
const enumSignature = (members) => [...members].sort().join('|')
const NAMED_ENUMS = new Map()

// ---------------------------------------------------------------------------
// JSON Schema -> TypeScript type
// ---------------------------------------------------------------------------

// The closed vocabulary the emitter understands. A node carrying any other
// keyword (minLength, pattern, format, minimum, oneOf, allOf, $ref, ...) fails
// loud so a new manifest constraint can never be silently dropped from the
// generated types/schemas. `additionalProperties:false` preserves strict objects; a schema
// on an object without properties describes a map (Record<string, T> / z.record).
const KNOWN_SCHEMA_KEYWORDS = new Set([
  'type',
  'enum',
  'const',
  'anyOf',
  'properties',
  'additionalProperties',
  'required',
  'items',
  'description',
])
const assertKnownKeywords = (node) => {
  for (const keyword of Object.keys(node)) {
    if (!KNOWN_SCHEMA_KEYWORDS.has(keyword)) {
      throw new Error(
        `Unsupported JSON Schema keyword '${keyword}' in ${JSON.stringify(node)} — extend the generator to honor it`,
      )
    }
  }
  if (node.additionalProperties !== undefined && node.additionalProperties !== false && !isMapNode(node)) {
    throw new Error(
      `Unsupported 'additionalProperties' in ${JSON.stringify(node)} — only false or a schema on an object without 'properties' is honored`,
    )
  }
  if (isMapNode(node) && node.required !== undefined) {
    throw new Error(`Unsupported 'required' on a map node ${JSON.stringify(node)} — a map has no fixed keys to require`)
  }
}

// An object whose every key maps to one value schema (`{ additionalProperties: <schema> }`
// with no `properties`): emitted as Record<string, T> / z.record.
const isMapNode = (node) =>
  node.type === 'object' &&
  node.properties === undefined &&
  typeof node.additionalProperties === 'object' &&
  node.additionalProperties !== null

// Recursively assert every node in a schema tree carries only known keywords, so
// a new constraint anywhere in the manifest (op I/O, events, the error schema, or
// the protocol envelopes) fails the build instead of being silently ignored.
const preflightSchema = (node) => {
  if (typeof node !== 'object' || node === null) {
    return
  }
  assertKnownKeywords(node)
  if (node.properties !== undefined) {
    for (const sub of Object.values(node.properties)) {
      preflightSchema(sub)
    }
  }
  if (node.items !== undefined) {
    preflightSchema(node.items)
  }
  if (isMapNode(node)) {
    preflightSchema(node.additionalProperties)
  }
  if (Array.isArray(node.anyOf)) {
    for (const sub of node.anyOf) {
      preflightSchema(sub)
    }
  }
}

const tsForEnum = (members) => {
  const named = NAMED_ENUMS.get(enumSignature(members))
  if (named !== undefined) {
    return named
  }
  return members.map((m) => JSON.stringify(m)).join(' | ')
}

const tsForNode = (node, shape) => {
  assertKnownKeywords(node)
  if (node.const !== undefined) {
    return JSON.stringify(node.const)
  }
  if (Array.isArray(node.enum)) {
    return tsForEnum(node.enum)
  }
  if (Array.isArray(node.anyOf)) {
    return node.anyOf.map((sub) => tsForNode(sub, shape)).join(' | ')
  }
  switch (node.type) {
    case 'string':
      return 'string'
    case 'integer':
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'null':
      return 'null'
    case 'array': {
      const item = tsForNode(node.items, shape)
      return /[ |]/.test(item) ? `Array<${item}>` : `${item}[]`
    }
    case 'object':
      return tsForObject(node, shape)
    default:
      throw new Error(`Unsupported JSON Schema node for TS: ${JSON.stringify(node)}`)
  }
}

const tsForObject = (node, shape) => {
  if (isMapNode(node)) {
    return `Record<string, ${tsForNode(node.additionalProperties, shape)}>`
  }
  const properties = node.properties ?? {}
  const required = new Set(node.required ?? [])
  const keys = Object.keys(properties)
  if (keys.length === 0) {
    return 'Record<string, never>'
  }
  const members = keys.map((key) =>
    tsForMember({ key, type: tsForNode(properties[key], shape), isRequired: required.has(key), shape }),
  )
  return `{ ${members.join('; ')} }`
}

// OPERATION shapes take the SDK's camelCase keys (the bridge transforms them to snake on the
// wire); EVENT payloads are forwarded to onEmbedEvent VERBATIM, so they keep the editor's
// snake_case to stay compatible with the 1.x EmbedEvent contract. An 'argument' is what a method
// accepts: its optional members also accept `undefined`, so a consumer under
// exactOptionalPropertyTypes can pass a zod-parsed value (whose optional keys infer as
// `T | undefined`) straight through, while the exported 'input' stays exact and keeps
// `'key' in input` narrowing to `T`.
const tsForMember = ({ key, type, isRequired, shape }) => {
  switch (shape) {
    case 'event':
      return isRequired ? `${key}: ${type}` : `${key}?: ${type}`
    case 'input':
    case 'output':
      return isRequired ? `${toCamel(key)}: ${type}` : `${toCamel(key)}?: ${type}`
    case 'argument':
      return isRequired ? `${toCamel(key)}: ${type}` : `${toCamel(key)}?: ${type} | undefined`
    default:
      throw new Error(`Unknown TS shape '${shape}' (expected input | argument | output | event)`)
  }
}

// ---------------------------------------------------------------------------
// JSON Schema -> zod expression
// ---------------------------------------------------------------------------

const describe = (expr, node) =>
  typeof node.description === 'string' ? `${expr}.describe(${JSON.stringify(node.description)})` : expr

const zodForNode = (node, { withDescription }) => {
  assertKnownKeywords(node)
  const base = (() => {
    if (node.const !== undefined) {
      return `z.literal(${JSON.stringify(node.const)})`
    }
    if (Array.isArray(node.enum)) {
      return `z.enum([${node.enum.map((m) => JSON.stringify(m)).join(', ')}])`
    }
    if (Array.isArray(node.anyOf)) {
      // Collapse the common `{...} | { type: 'null' }` shape into `.nullable()`.
      const nonNull = node.anyOf.filter((sub) => sub.type !== 'null')
      const hasNull = node.anyOf.some((sub) => sub.type === 'null')
      if (hasNull && nonNull.length === 1) {
        return `${zodForNode(nonNull[0], { withDescription: false })}.nullable()`
      }
      return `z.union([${node.anyOf.map((sub) => zodForNode(sub, { withDescription: false })).join(', ')}])`
    }
    switch (node.type) {
      case 'string':
        return 'z.string()'
      case 'integer':
        return 'z.number().int()'
      case 'number':
        return 'z.number()'
      case 'boolean':
        return 'z.boolean()'
      case 'null':
        return 'z.null()'
      case 'array':
        return `z.array(${zodForNode(node.items, { withDescription: false })})`
      case 'object':
        return zodForObject(node)
      default:
        throw new Error(`Unsupported JSON Schema node for zod: ${JSON.stringify(node)}`)
    }
  })()
  return withDescription ? describe(base, node) : base
}

const zodForObject = (node) => {
  if (isMapNode(node)) {
    return `z.record(z.string(), ${zodForNode(node.additionalProperties, { withDescription: false })})`
  }
  const properties = node.properties ?? {}
  const required = new Set(node.required ?? [])
  const keys = Object.keys(properties)
  const constructor = node.additionalProperties === false ? 'z.strictObject' : 'z.object'
  if (keys.length === 0) {
    return `${constructor}({})`
  }
  const members = keys.map((key) => {
    const inner = zodForNode(properties[key], { withDescription: true })
    const withOptional = required.has(key) ? inner : `${inner}.optional()`
    return `  ${toCamel(key)}: ${withOptional},`
  })
  return `${constructor}({\n${members.join('\n')}\n})`
}

// ---------------------------------------------------------------------------
// Extract the closed editor-error code set from editor_error_schema.
// The schema is `anyOf` of object variants; codes appear as `const` on the
// `code` property (either directly, or inside an inner `anyOf` of consts).
// ---------------------------------------------------------------------------

const collectErrorCodes = (schema) => {
  const codes = new Set()
  const visitCodeNode = (codeNode) => {
    if (typeof codeNode.const === 'string') {
      codes.add(codeNode.const)
    }
    if (Array.isArray(codeNode.anyOf)) {
      for (const sub of codeNode.anyOf) {
        visitCodeNode(sub)
      }
    }
  }
  for (const variant of schema.anyOf ?? []) {
    const codeNode = variant.properties?.code
    if (codeNode !== undefined) {
      visitCodeNode(codeNode)
    }
  }
  return [...codes].sort()
}

// ---------------------------------------------------------------------------
// Resolve the named enum aliases against the real contract, then build outputs.
// ---------------------------------------------------------------------------

// Fail-loud preflight over every JSON Schema root in the manifest.
for (const op of contract.operations) {
  preflightSchema(op.input_schema)
  preflightSchema(op.output_schema)
}
for (const event of contract.events) {
  preflightSchema(event.payload_schema)
}
preflightSchema(contract.editor_error_schema)
preflightSchema(contract.protocol.request_envelope_schema)
preflightSchema(contract.protocol.result_envelope_schema)

// Keyed by lowercase request_type so the hardcoded lookups below are agnostic to
// the manifest's request_type casing (snake_case or SCREAMING_SNAKE).
const operationsByType = Object.fromEntries(
  contract.operations.map((op) => [op.request_type.toLowerCase(), op]),
)

const fieldRecordSchema = operationsByType.get_fields.output_schema.properties.fields.items
const fieldTypes = fieldRecordSchema.properties.type.enum
const overlayToolTypes = operationsByType.create_field.input_schema.properties.type.enum
const extractionModes = operationsByType.get_document_content.input_schema.properties.extraction_mode.enum

NAMED_ENUMS.set(enumSignature(fieldTypes), 'FieldType')
NAMED_ENUMS.set(enumSignature(overlayToolTypes), 'OverlayToolType')
NAMED_ENUMS.set(enumSignature(extractionModes), 'ExtractionMode')
NAMED_ENUMS.set(enumSignature(contract.locales), 'Locale')

const editorErrorCodes = collectErrorCodes(contract.editor_error_schema)

const constArray = (name, values, typeName) => {
  const literals = values.map((v) => JSON.stringify(v)).join(', ')
  return (
    `export const ${name} = [${literals}] as const\n` +
    `export type ${typeName} = (typeof ${name})[number]\n`
  )
}

// A destructive tool whose every key is optional does the most when it gets none: deleteFields then
// deletes every field, so a misspelled key must be an error, never ignored. The agent tools refuse
// it before the editor does, naming the key as the agent spelled it.
const isDestructiveWhenEmpty = (op) => {
  const { properties = {}, required = [] } = op.input_schema
  const isAllOptional = Object.keys(properties).length > 0 && required.length === 0
  return isAllOptional && op.tool.annotations.destructiveHint === true
}

// --- contract.ts (zero runtime deps) ---------------------------------------

const contractLines = []
contractLines.push('// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.')
contractLines.push('// Zero runtime dependencies: the zero-dep root imports only from this module and bridge-vocabulary.ts.')
contractLines.push("import type { METHOD_NAMES } from './bridge-vocabulary.js'")
contractLines.push('')
contractLines.push(constArray('LOCALES', contract.locales, 'Locale'))
contractLines.push(constArray('EDITOR_ERROR_CODES', editorErrorCodes, 'EditorErrorCode'))
contractLines.push(constArray('FIELD_TYPES', fieldTypes, 'FieldType'))
contractLines.push(constArray('OVERLAY_TOOL_TYPES', overlayToolTypes, 'OverlayToolType'))
contractLines.push(constArray('EXTRACTION_MODES', extractionModes, 'ExtractionMode'))

// Per-operation input/output types.
for (const op of contract.operations) {
  const stem = toPascal(op.request_type)
  contractLines.push(`export type ${stem}Input = ${tsForNode(op.input_schema, 'input')}`)
  contractLines.push(`export type ${stem}Argument = ${tsForNode(op.input_schema, 'argument')}`)
  contractLines.push(`export type ${stem}Output = ${tsForNode(op.output_schema, 'output')}`)
}
contractLines.push('')

// Ergonomic aliases over the get_document_content output shape.
contractLines.push('export type DocumentContentResult = GetDocumentContentOutput')
contractLines.push("export type DocumentContentPage = GetDocumentContentOutput['pages'][number]")
contractLines.push('')

// The typed `details` payload of every error code that carries one, derived from
// editor_error_schema so the package's BridgeError never restates it: one
// `<Code>Details` type per code ('bad_request:missing_required_fields' ->
// MissingRequiredFieldsDetails) and the code -> details map BridgeError derives from.
const detailedErrorVariants = (contract.editor_error_schema.anyOf ?? []).filter(
  (variant) => typeof variant.properties?.code?.const === 'string' && variant.properties?.details !== undefined,
)
if (!detailedErrorVariants.some((variant) => variant.properties.code.const === 'bad_request:missing_required_fields')) {
  throw new Error('embed-api.json: the bad_request:missing_required_fields variant lacks a details schema')
}
const toDetailsTypeName = (code) => `${toPascal(code.split(':')[1])}Details`
for (const variant of detailedErrorVariants) {
  contractLines.push(
    `export type ${toDetailsTypeName(variant.properties.code.const)} = ${tsForNode(variant.properties.details, 'output')}`,
  )
}
contractLines.push('export type EditorErrorDetailsByCode = {')
for (const variant of detailedErrorVariants) {
  contractLines.push(`  '${variant.properties.code.const}': ${toDetailsTypeName(variant.properties.code.const)}`)
}
contractLines.push('}')
contractLines.push('')

// Outbound event payload types.
for (const event of contract.events) {
  const stem = event.event_type
    .toLowerCase()
    .replace(/_([a-z])/g, (_, c) => c.toUpperCase())
    .replace(/^[a-z]/, (c) => c.toUpperCase())
  contractLines.push(`export type ${stem}Payload = ${tsForNode(event.payload_schema, 'event')}`)
}
contractLines.push('')

// Operation metadata table (the camelCase `method` is the SDK method name, also the /tools tool name).
const opMeta = contract.operations.map((op) => {
  const stem = toPascal(op.request_type)
  return (
    `  {\n` +
    `    request_type: ${JSON.stringify(op.request_type)},\n` +
    `    wire_type: ${JSON.stringify(op.request_type.toUpperCase())},\n` +
    `    method: ${JSON.stringify(toCamel(op.request_type))},\n` +
    `    description: ${JSON.stringify(op.description)},\n` +
    `    error_codes: [${op.error_codes.map((c) => JSON.stringify(c)).join(', ')}] as const,\n` +
    `    is_agentic_tool: ${!NON_AGENTIC_OPERATIONS.has(op.request_type.toLowerCase())},\n` +
    `    has_output: ${op.output_schema.type !== 'null'},\n` +
    `  } /* ${stem} */`
  )
})
contractLines.push(`export const OPERATIONS = [\n${opMeta.join(',\n')},\n] as const`)
contractLines.push('')
contractLines.push('export type WireType = (typeof OPERATIONS)[number]["wire_type"]')
contractLines.push('export type RequestType = (typeof OPERATIONS)[number]["request_type"]')
// The JS method name is the camelCase of the wire op (the SDK is camelCase; the
// bridge transforms to the snake_case wire). The names live in their own tiny module
// (createEmbed validates an untyped caller's `webMCP.exclude` against the runtime
// list, and must not pull this whole table into the zero-dep root); the type derives
// from it here, and drift.ts pins it to the OPERATIONS methods (and IframeActions to
// it) so the views of one fact cannot diverge.
contractLines.push('export type MethodName = (typeof METHOD_NAMES)[number]')
contractLines.push('')

const eventMeta = contract.events.map(
  (event) =>
    `  { event_type: ${JSON.stringify(event.event_type)}, description: ${JSON.stringify(event.description)} }`,
)
contractLines.push(`export const OUTBOUND_EVENTS = [\n${eventMeta.join(',\n')},\n] as const`)
contractLines.push('export type OutboundEventType = (typeof OUTBOUND_EVENTS)[number]["event_type"]')
contractLines.push('')

mkdirSync(GENERATED_DIR, { recursive: true })
writeFileSync(join(GENERATED_DIR, 'contract.ts'), renderFile(contractLines))

// --- schemas.ts (zod peer dep + compile-time drift guards) -----------------

const schemaLines = []
schemaLines.push('// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.')
schemaLines.push("import { z } from 'zod'")
schemaLines.push('')

// Variants sharing a literal-valued key parse as a discriminated union, so a rejected input
// names the offending field instead of zod's bare union "Invalid input". zod throws on the
// first parse when two variants share a value, so only a key with distinct values qualifies;
// an optional key also matches an absent one, which counts as the value `undefined`.
const discriminatorValuesOf = (variant, key) => {
  const node = variant.properties?.[key]
  const values = node?.const !== undefined ? [node.const] : node?.enum
  if (!Array.isArray(values)) {
    return null
  }
  return variant.required?.includes(key) ? values : [...values, undefined]
}

const discriminatorOf = (variants) =>
  Object.keys(variants[0].properties ?? {}).find((key) => {
    const values = variants.map((variant) => discriminatorValuesOf(variant, key))
    if (values.some((variantValues) => variantValues === null)) {
      return false
    }
    const allValues = values.flat()
    return new Set(allValues).size === allValues.length
  }) ?? null

const inputSchemaLines = (stem, schema) => {
  const discriminator = schema.anyOf ? discriminatorOf(schema.anyOf) : null
  if (discriminator === null) {
    return [`export const ${stem}Input = ${zodForNode(schema, { withDescription: false })}`]
  }
  const variantNames = schema.anyOf.map((_variant, index) => `${stem}InputVariant${index}`)
  return [
    ...schema.anyOf.map((variant, index) => `const ${variantNames[index]} = ${zodForNode(variant, { withDescription: false })}`),
    `export const ${stem}Input = z.discriminatedUnion(${JSON.stringify(toCamel(discriminator))}, [${variantNames.join(', ')}])`,
  ]
}

for (const op of contract.operations) {
  const stem = toPascal(op.request_type)
  // The description lives on the tool (src/generated/tools.ts); repeating it here sends it to the model twice
  schemaLines.push(...inputSchemaLines(stem, op.input_schema))
  // Value + type share the PascalCase name (the canonical zod idiom).
  schemaLines.push(`export type ${stem}Input = z.infer<typeof ${stem}Input>`)
}
schemaLines.push('')

writeFileSync(join(GENERATED_DIR, 'schemas.ts'), renderFile(schemaLines))

// --- bridge-vocabulary.ts (the small runtime subset used by the root) ---

const methodNames = contract.operations.map((op) => toCamel(op.request_type))
const isStrictInput = (schema) => (schema.anyOf ?? [schema]).every((variant) => variant.additionalProperties === false)
// A strict operation takes one spelling of its keys: camelCase from SDK callers, snake_case from a WebMCP agent. A tool
// with `acceptedKeys` (below) takes both, so the bridge has to convert them.
const singleSpellingRequestTypes = contract.operations
  .filter((op) => isStrictInput(op.input_schema) && !isDestructiveWhenEmpty(op))
  .map((op) => op.request_type)
const codeWithoutPrefix = editorErrorCodes.find((code) => !code.includes(':'))
if (codeWithoutPrefix !== undefined) {
  throw new Error(`Editor error code '${codeWithoutPrefix}' has no '<category>:' prefix`)
}
const editorErrorPrefixes = [...new Set(editorErrorCodes.map((code) => code.slice(0, code.indexOf(':') + 1)))]
const toConstArray = (values) => `[${values.map((value) => JSON.stringify(value)).join(', ')}] as const`
writeFileSync(
  join(GENERATED_DIR, 'bridge-vocabulary.ts'),
  renderFile([
    '// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.',
    '// Kept separate from the full manifest to preserve the root entry bundle boundary.',
    `export const METHOD_NAMES = ${toConstArray(methodNames)}`,
    `export const SINGLE_SPELLING_REQUEST_TYPES = ${toConstArray(singleSpellingRequestTypes)}`,
    `export const EDITOR_ERROR_PREFIXES = ${toConstArray(editorErrorPrefixes)}`,
  ]),
)

// --- webmcp-tools.ts (zero runtime deps, loaded only by the WebMCP module) ---
// The manifest's `tool` record per operation, verbatim: the same record the editor
// registers on its own page. The generator only checks the record's shape (a new key
// or hint fails loud) and renames `input_schema` to WebMCP's `inputSchema`. `wireType` and
// `acceptedKeys` are for the SDK's own dispatch and never reach the page.

const WEBMCP_ANNOTATION_KEYS = new Set(['destructiveHint', 'openWorldHint', 'readOnlyHint', 'untrustedContentHint'])

// A host page's model context is one flat namespace shared with the page's own tools.
// CF: client/lib/iframe/contract.ts (WebMCPToolName) in the SimplePDF editor
const WEBMCP_TOOL_NAME_PREFIX = 'simplepdf_embed_'

const webmcpToolRecord = (op) => {
  const tool = op.tool
  if (typeof tool !== 'object' || tool === null) {
    throw new Error(`Operation ${op.request_type} publishes no tool record`)
  }
  const { name, description, input_schema: inputSchema, annotations, ...unknownKeys } = tool
  if (Object.keys(unknownKeys).length > 0) {
    throw new Error(
      `Unsupported tool record keys on ${op.request_type}: ${Object.keys(unknownKeys).join(', ')} — extend the generator to honor them`,
    )
  }
  const isWellFormed =
    typeof name === 'string' &&
    typeof description === 'string' &&
    inputSchema?.type === 'object' &&
    typeof annotations === 'object' &&
    annotations !== null
  if (!isWellFormed) {
    throw new Error(`Malformed tool record on ${op.request_type}: ${JSON.stringify(tool)}`)
  }
  if (!name.startsWith(WEBMCP_TOOL_NAME_PREFIX)) {
    throw new Error(`Tool '${name}' on ${op.request_type} lacks the '${WEBMCP_TOOL_NAME_PREFIX}' prefix every host-page tool carries`)
  }
  for (const hint of Object.keys(annotations)) {
    if (!WEBMCP_ANNOTATION_KEYS.has(hint)) {
      throw new Error(`Unsupported tool annotation '${hint}' on ${op.request_type} — extend the generator to honor it`)
    }
  }
  // The bridge takes both spellings of these keys from an agent.
  const acceptedKeys = Object.keys(inputSchema.properties ?? {}).flatMap((key) => [...new Set([key, toCamel(key)])])
  return {
    name,
    description,
    inputSchema,
    annotations,
    wireType: op.request_type.toUpperCase(),
    ...(isDestructiveWhenEmpty(op) ? { acceptedKeys } : {}),
  }
}

const webmcpToolLines = []
webmcpToolLines.push('// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.')
webmcpToolLines.push('// The WebMCP tool each operation publishes (the manifest `tool`: name, description,')
webmcpToolLines.push('// input schema, behavior hints), verbatim, keyed by SDK method name so `webMCP.exclude`')
webmcpToolLines.push('// maps straight onto it. The editor registers the same record on its own page. Read')
webmcpToolLines.push('// only by src/webmcp.ts, which is lazy-loaded, so this table never lands in an entry')
webmcpToolLines.push('// that did not opt in. `wireType` is the operation the record dispatches to, carried')
webmcpToolLines.push('// here so the lazy module needs nothing from the OPERATIONS table.')
webmcpToolLines.push("import type { MethodName, WireType } from './contract'")
webmcpToolLines.push('')
webmcpToolLines.push('export type WebMCPToolRecord = {')
webmcpToolLines.push('  readonly wireType: WireType')
webmcpToolLines.push('  readonly acceptedKeys?: readonly string[]')
webmcpToolLines.push(`  readonly name: \`${WEBMCP_TOOL_NAME_PREFIX}${'${string}'}\``)
webmcpToolLines.push('  readonly description: string')
webmcpToolLines.push('  readonly inputSchema: {')
webmcpToolLines.push("    readonly type: 'object'")
webmcpToolLines.push('    readonly properties?: Readonly<Record<string, unknown>>')
webmcpToolLines.push('    readonly required?: readonly string[]')
webmcpToolLines.push('    readonly anyOf?: readonly unknown[]')
webmcpToolLines.push('    readonly additionalProperties?: false')
webmcpToolLines.push('  }')
webmcpToolLines.push('  readonly annotations: {')
for (const hint of WEBMCP_ANNOTATION_KEYS) {
  webmcpToolLines.push(`    readonly ${hint}?: boolean`)
}
webmcpToolLines.push('  }')
webmcpToolLines.push('}')
webmcpToolLines.push('')
webmcpToolLines.push('export const WEBMCP_TOOLS = {')
for (const op of contract.operations) {
  webmcpToolLines.push(`  ${toCamel(op.request_type)}: ${JSON.stringify(webmcpToolRecord(op))},`)
}
webmcpToolLines.push('} as const satisfies Record<MethodName, WebMCPToolRecord>')

writeFileSync(join(GENERATED_DIR, 'webmcp-tools.ts'), renderFile(webmcpToolLines))

// --- drift.ts (compile-time drift guards; type-checked, not bundled) --------
// One exported tuple gathers every guard so noUnusedLocals stays happy while the
// type-parameter constraints still fail the build the instant a representation
// diverges. Imported by nothing; pure type-level (no runtime).

const driftLines = []
driftLines.push('// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.')
driftLines.push("import type { EditorEvent, IframeActions } from '../types'")
driftLines.push("import type * as Schemas from './schemas'")
driftLines.push("import type * as Contract from './contract'")
driftLines.push('')
driftLines.push('type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false')
driftLines.push('type AssertTrue<T extends true> = T')
driftLines.push('')
driftLines.push('// IframeActions method set must exactly equal the generated operation methods,')
driftLines.push('// each zod schema must stay mutually assignable to the argument its method accepts, and')
driftLines.push('// the hand-maintained EditorEvent union must exactly match the generated outbound events')
driftLines.push("// (so React's onEmbedEvent forwarders, guarded against EditorEvent, can't miss or invent one).")
driftLines.push('export type DriftGuards = [')
driftLines.push("  AssertTrue<Exact<keyof IframeActions, Contract.MethodName>>,")
driftLines.push('  AssertTrue<Exact<Contract.MethodName, (typeof Contract.OPERATIONS)[number]["method"]>>,')
driftLines.push("  AssertTrue<Exact<Contract.OutboundEventType, EditorEvent['type']>>,")
for (const op of contract.operations) {
  const stem = toPascal(op.request_type)
  driftLines.push(`  AssertTrue<Exact<Schemas.${stem}Input, Contract.${stem}Argument>>,`)
}
driftLines.push(']')
driftLines.push('')

writeFileSync(join(GENERATED_DIR, 'drift.ts'), renderFile(driftLines))

// --- tools.ts (agentic tool registry: name -> { description, inputSchema }) --

const agenticOperations = contract.operations.filter(
  (op) => !NON_AGENTIC_OPERATIONS.has(op.request_type.toLowerCase()),
)
// Provider tools require an object root. The broad advertisement is derived from the
// same variants; dispatch still validates the exact action-specific input union.
const distinctSchemas = (schemas) => [...new Map(schemas.map((schema) => [JSON.stringify(schema), schema])).values()]
const toolInputObject = (schema) => {
  if (!schema.anyOf) {
    return null
  }
  const variants = schema.anyOf
  if (variants.some((variant) => variant.type !== 'object')) {
    throw new Error('Tool input variants must be objects')
  }
  const keys = [...new Set(variants.flatMap((variant) => Object.keys(variant.properties ?? {})))]
  return {
    type: 'object',
    additionalProperties: false,
    properties: Object.fromEntries(keys.map((key) => {
      const values = distinctSchemas(variants.flatMap((variant) => variant.properties?.[key] ?? []))
      return [key, values.length === 1 ? values[0] : { anyOf: values }]
    })),
    required: keys.filter((key) => variants.every((variant) => variant.required?.includes(key))),
  }
}

const toolLines = []
toolLines.push('// AUTO-GENERATED from embed-api.json by scripts/generate.mjs. Do not edit by hand.')
toolLines.push("import * as Schemas from './schemas'")
toolLines.push("import { z } from 'zod'")
toolLines.push('')
toolLines.push('// The agentic tool registry. Each tool name is the camelCase operation name;')
toolLines.push('// load_document is excluded here (a host/setup action; the WebMCP surface registers it).')
toolLines.push('export const TOOL_DEFINITIONS = {')
for (const op of agenticOperations) {
  const stem = toPascal(op.request_type)
  const advertisement = toolInputObject(op.input_schema)
  const inputSchema = advertisement
    ? `${zodForObject(advertisement)}.refine((input): input is z.infer<typeof Schemas.${stem}Input> => Schemas.${stem}Input.safeParse(input).success, { error: (issue) => { const parsed = Schemas.${stem}Input.safeParse(issue.input); return parsed.success ? undefined : z.prettifyError(parsed.error) } })`
    : `Schemas.${stem}Input`
  toolLines.push(
    `  ${toCamel(op.request_type)}: { description: ${JSON.stringify(op.description)}, inputSchema: ${inputSchema} },`,
  )
}
toolLines.push('} as const')
toolLines.push('')
toolLines.push('export type SimplePDFToolName = keyof typeof TOOL_DEFINITIONS')
toolLines.push('')

writeFileSync(join(GENERATED_DIR, 'tools.ts'), renderFile(toolLines))

console.log(
  `Generated contract.ts (${contract.operations.length} ops, ${contract.events.length} events, ` +
    `${contract.locales.length} locales, ${editorErrorCodes.length} editor error codes) + schemas.ts + bridge-vocabulary.ts + webmcp-tools.ts`,
)
