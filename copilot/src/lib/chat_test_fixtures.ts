import type { ChatMode } from '../server/tools'
import { DEFAULT_FORM_ID, type FormId, getChatMode } from './demo/forms'

// The chat suites run their turns under TEST_FORM; the provider's tool calls
// follow that form's mode. A single-form fork changes it as its recipe says.
// CF: skills/fork-and-go/SKILL.md (Step 6)
export const TEST_FORM: FormId = 'create'

// Field hints only exist where ChatPane opens a form to fill.
export const FIELD_HINT_FORM: FormId = DEFAULT_FORM_ID

const CALL_FIXTURES = {
  create: {
    toolName: 'buildPdf',
    valid: '{"action":"build","code":"= Hi"}',
    invalid: '{"action":"explode"}',
    truncated: '{"action":"build","code":"= Inv',
    lookupToolName: 'getDocumentation',
    lookupArguments: '{"topic":"build_pdf"}',
    otherModeToolName: 'getFields',
    otherModeArguments: '{}',
  },
  fill: {
    toolName: 'setFieldValue',
    valid: '{"fieldId":"name","value":"Ada"}',
    invalid: '{"fieldId":42}',
    truncated: '{"fieldId":"name","value":"Ad',
    lookupToolName: 'getFields',
    lookupArguments: '{}',
    otherModeToolName: 'buildPdf',
    otherModeArguments: '{"action":"build","code":"= Hi"}',
  },
} as const satisfies Record<
  ChatMode,
  Record<
    | 'toolName'
    | 'valid'
    | 'invalid'
    | 'truncated'
    | 'lookupToolName'
    | 'lookupArguments'
    | 'otherModeToolName'
    | 'otherModeArguments',
    string
  >
>

// The tool calls of TEST_FORM's mode: a valid one, one the SDK rejects, one cut
// off mid-arguments, a lookup, and a call of the other mode's tools.
export const CALLS = CALL_FIXTURES[getChatMode(TEST_FORM)]
