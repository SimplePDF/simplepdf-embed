---
name: fork-and-go
description: >-
  Guided walkthrough for forking and deploying your own SimplePDF Copilot:
  hosting choice, Pro-account confirmation, AI-provider wiring, demo
  customization, deploy, and the SimplePDF whitelist step. Use when a developer
  wants to fork, self-host, ship, or deploy SimplePDF Copilot.
---

# Fork and Go

A guided walkthrough for SimplePDF Pro customers forking and deploying their own SimplePDF Copilot.

## Purpose

Walk a developer through forking the SimplePDF Copilot reference implementation into their own product. Covers hosting choice, Pro-account confirmation, AI-provider wiring, demo customization, deploy, and the SimplePDF whitelist step. End state: a running SimplePDF Copilot at their chosen URL, talking to their AI provider, whitelisted on their account.

## Triggers

To get the `/fork-and-go` slash command in Claude Code, copy this folder into the project's `.claude/skills/` — or just point the agent at this file.

Invoke when the user types `/fork-and-go` or any natural-language equivalent:

- "Help me fork SimplePDF Copilot"
- "How do I deploy SimplePDF Copilot?"
- "I want to ship SimplePDF Copilot inside my app"
- "Set up SimplePDF Copilot for me"
- "Walk me through deploying SimplePDF Copilot"

---

## Open with a short greeting

Before any question, greet the user in one or two friendly sentences:

- Say what you're about to help them with: getting SimplePDF Copilot running in their setup.
- Set expectations: you'll ask a couple of quick questions, then walk them through wiring it.
- Be warm but concise. No bullet lists, no headers, no markdown formatting in the greeting itself.

Example shape: _"Let me help you get SimplePDF Copilot running in your setup. I'll ask a few quick questions to figure out the right path, then we'll wire it together step by step."_

After the greeting, ask the FIRST question (Q1 below).

---

## ⛔ ONE question per turn: non-negotiable

This is the single most important rule in this entire skill. **Each of your replies MUST contain at most ONE question.** Then STOP and wait for the user to answer.

If a section asks more than one thing, ask the FIRST one only and remember the rest for your next turn.

Forbidden patterns:

- "Where will you host this? And do you have Pro?" → 2 questions. Forbidden.
- "Once you tell me X, I'll need Y and Z." → previewing future questions counts as asking them. Forbidden.
- A bulleted list of 3 things to confirm → 3 questions. Forbidden.
- "Local or hosted, and if hosted, which platform?" → 2 questions. Ask only the first.

The ONLY exception: a clarifying restatement of the SAME question (e.g. "Local only: meaning just `npm run dev` on your dev machine: or hosted somewhere?"). That's one question with a definition, not two questions.

If you catch yourself drafting more than one question, delete everything after the first one. Do not soften with "and one more thing" or "while you're at it".

---

## Use AskUserQuestion for choices

When asking the user to pick between known options, use the `AskUserQuestion` tool whenever it is available, never a plain text list. Free-text answers (e.g. "what's your companyIdentifier?") use a regular question. If `AskUserQuestion` is not available, ask the same single question as concise plain text.

`AskUserQuestion` header chips: keep them under 12 chars. Examples: `Host`, `Plan`, `Provider`, `Customize`.

When recommending a default option, mark it with `(Recommended)` in the label and put it first.

---

## Conversational style

- **Don't** front-load explanations, prerequisites, or all the steps. Reveal info only when relevant to the next decision.
- Keep replies short: a sentence or two plus the one question.
- No "here's everything you'll need" preambles. No recap of what they just told you. No checklist of what's about to happen.
- Skip steps the user has clearly handled (e.g. don't re-ask if they've already mentioned `pnpm` in their first reply).
- Match their energy: terse if they're terse; warmer if they're chatty.

The goal: feel like a calm, focused colleague, not a manual.

---

## Question sequence

### Q1: hosting target

Use `AskUserQuestion`:

- **Question:** Where do you want SimplePDF Copilot to run?
- **Header:** `Host`
- **Options:**
  - `Local only` (Recommended): _"Just `npm run dev` on your dev machine, served at `http://localhost:3001`. The demo's SimplePDF workspace whitelists that exact origin, so no Pro account is needed. The port has to stay 3001."_
  - `DigitalOcean App Platform`: _"One-click deploy via the bundled `.do/deploy.template.yaml`. Cheapest hosted option (~$12-24/mo)."_
  - `Cloudflare Containers`: _"GA since April 2026. Workers Paid plan ($5/mo) required. The copilot Node + nitro stack runs as-is in a Linux container. Needs a small Dockerfile and a `wrangler deploy`."_
  - `Other (Vercel / Render / fly.io / Docker / my own server)`: _"The nitro `node-server` stack works on any PaaS or your own box; we'll set up env vars + build commands, or you run the production build (`npm start`) wherever you want."_

DO NOT proceed until they answer.

### Q2: Pro account

After Q1, use `AskUserQuestion`:

- **Question:** SimplePDF Copilot is available on the SimplePDF Pro plan and above (white-labelling and programmatic control are gated there). Do you have a Pro account or higher?
- **Header:** `Plan`
- **Options:**
  - `Yes, I have Pro or higher`: _"Great, we'll wire it up with your companyIdentifier next."_
  - `No, but I'll get one`: _"I'll point you at the sign-up flow next, with one tip about which welcome path to pick."_
  - `Just exploring`: _"Local-only is fine without a Pro account (the demo workspace whitelists `localhost:3001`). Hosted deploy is gated on Pro."_

If they pick `No, but I'll get one`, send them this exact guidance and pause until they confirm:

> _"Sign up at https://simplepdf.com/auth/signup. The welcome flow will ask whether you want to **embed SimplePDF in your app** or **collect submissions**. Pick **'collect submissions'**: that path is short and gets you straight to plan selection, which is what you actually need here. The 'embed in my app' welcome takes you through an integration walkthrough (React / iframe / WordPress / etc.) that you don't need for fork-and-go, since you're already wiring up the embed yourself via this skill. After completing the short onboarding, choose the **Pro** plan (or higher). Your `companyIdentifier` is visible in the dashboard sidebar, right under your company name (a small monospaced chip)."_

If `Just exploring`: set the expectation clearly that local-only works but hosted requires Pro, then proceed (use the demo's `spdf-copilot` companyIdentifier as a placeholder).

### Q3: companyIdentifier

If they have or will have Pro (or higher), ask in plain text (no `AskUserQuestion`):

_"What's your SimplePDF companyIdentifier? It's the subdomain piece of `<companyIdentifier>.simplepdf.com`. Open your SimplePDF dashboard and look at the sidebar: the identifier is the small chip right under your company name."_

If `Just exploring`, skip this and use `spdf-copilot` as the placeholder; remind them once near deploy time.

### Q4: AI provider

Use `AskUserQuestion`:

- **Question:** Which AI provider should SimplePDF Copilot use server-side?
- **Header:** `Provider`
- **Options:**
  - `Anthropic Claude` (Recommended): _"Ships wired in the demo registry (`anthropic_haiku_5_5`). Mature tool-calling, broad ecosystem support, predictable pricing."_
  - `OpenAI`: _"GPT-4 / GPT-5 family. Solid alternative — needs a small wiring change (Step 5) before demo mode can use it."_
  - `DeepSeek`: _"In our testing, on par with Anthropic Claude Haiku 4.5 for the form-filling task, at a meaningfully lower cost per turn. Ships wired (`deepseek_v4_flash`)."_
  - `BYOK / custom OpenAI-compatible endpoint`: _"No server-side provider: visitors paste their own key in the in-app Model Picker. Also covers local/self-hosted OpenAI-compatible endpoints (Ollama, LM Studio, vLLM) via the browser-direct BYOK path — your server isn't in the loop. Lowest ops surface."_

### Q5: demo mode

ONLY ask if Q4 was a named provider (Anthropic / OpenAI / DeepSeek) — the BYOK / custom-endpoint path has no server-side demo config, and for OpenAI note that the Step 5 wiring must land before demo mode works. Use `AskUserQuestion`:

- **Question:** Want **demo mode** — your keys power chat + voice for every visitor (no key-paste needed), rate-limited per IP?
- **Header:** `Demo mode`
- **Options:**
  - `Yes, enable demo mode`: _"Set `DEMO_CHAT_API_KEY` + `DEMO_CHAT_MODEL` + `DEMO_RATE_LIMIT_TURNS` and `DEMO_STT_OPENAI_API_KEY`. Demo mode is on whenever all four are set: every visitor uses the demo on your keys (no invite links), and the per-IP turn cap bounds cost. Voice + chat share the same demo entitlement, so both keys are required."_
  - `No, BYOK only`: _"Leave the demo vars unset. Every visitor brings their own key in the Model Picker. No server-side LLM cost from your account."_

### Q6: customization

Use `AskUserQuestion`:

- **Question:** Keep all the demo features, or trim down?
- **Header:** `Customize`
- **Options:**
  - `Keep everything` (Recommended): _"BYOK Model Picker, sample forms, welcome splash, info modal, all of it. Easiest to start; trim later once you know what you want."_
  - `Strip the demo`: _"Delete the demo trees (welcome modal, info modal, Share upsell, social-share, Cerfa d'Or easter egg, sample forms). Two folder deletes + one file swap, then small edits in the retained files that imported them. You keep the chat surface, BYOK Model Picker, model registry, iframe bridge, locale system, and the Q5 demo-mode gate (your keys for every visitor when the demo vars are set, BYOK otherwise)."_
  - `Custom: walk me through each`: _"We'll go through each demo feature one at a time."_

Demo code is grouped under `demo/` directories specifically so the strip is mechanical:
- `src/components/demo/`: welcome modal, info modal, Share upsell, social share
- `src/components/easter-eggs/` — Cerfa d'Or French easter egg
- `src/lib/demo/` — sample-form catalogue, demo model registry
- `src/server/demo/`: preflight gate, demo-config resolution, misbehavior detector, loader server fns (`Strip the demo` keeps these: they are the Q5 demo mode)

---

## Whitelisting reminder (Q7-equivalent)

After Q6, BEFORE writing any code, mention in plain prose (NOT a question):

> "One thing to flag now so it's not a surprise later: your account's embed-origins whitelist controls where the SimplePDF iframe loads. While the whitelist is empty, all origins are allowed — adding the first origin activates the allow-list and blocks everything else. The demo workspace whitelists `localhost:3001`, so local dev works out of the box. For your own deploy URL (e.g. `https://my-app.example.com`), plan to whitelist it so your account isn't left open to any origin. I'll remind you again at deploy time."

If they picked `Local only` in Q1 AND are staying on the demo `spdf-copilot` identifier, skip this entirely (the demo workspace already covers them). A Local-only user on their OWN identifier still needs `http://localhost:3001` whitelisted once their allow-list has entries — keep the reminder for them.

This is informational. Do NOT pause for an answer; continue to the wiring sequence.

---

## Wiring sequence

After all the questions are answered, walk through these steps. ONE step per turn. Pause after each for the user to confirm before moving to the next.

### Step 1: verify the clone

If the user already has the copilot directory open (their cwd looks like `…/copilot/`), skip to Step 2. Otherwise:

```sh
gh repo fork SimplePDF/simplepdf-embed --clone
cd simplepdf-embed/copilot
```

**Fork, don't just clone** — every hosted deploy target in Step 7 builds from a GitHub repo, so the user's Step 5/6 changes must live in a repo they can push to. Without `gh`: fork in the GitHub UI first, then clone the fork. (`Local only` explorers who will never deploy can plain-clone upstream.)

Wait for them to confirm they're inside the folder.

### Step 2: install dependencies

```sh
npm install
```

If they prefer pnpm or yarn, that works too: but the bundled `package-lock.json` is npm-style so the first run will rebuild the lockfile. Note this and let them choose.

### Step 3: environment

```sh
cp .env.example .env
```

Then edit `.env`:

- Set `VITE_SIMPLEPDF_COMPANY_IDENTIFIER=<their value from Q3>`. If they're `Just exploring`, leave it as `spdf-copilot`. Heads-up: any identifier other than `spdf-copilot` switches the app to customer mode (`MODE = 'simplepdf_customer'`), which among other things swaps the toolbar's **Download** button for **Submit** (submissions flow to their SimplePDF account). This is separate from the env-driven shared-key demo chat (the `DEMO_*` vars from Q5), which works in either mode.
- If they answered `Yes, enable demo mode` in Q5, set all four demo vars per `.env.example`: `DEMO_CHAT_API_KEY`, `DEMO_CHAT_MODEL` (`anthropic_haiku_5_5`, `anthropic_haiku_4_5` or `deepseek_v4_flash`), `DEMO_RATE_LIMIT_TURNS` (per-IP turn cap), and `DEMO_STT_OPENAI_API_KEY`. Demo mode turns on only when all four are present.
- For multi-container hosted deploys (DO App Platform with auto-scaling), recommend setting `REDIS_URL` (any Redis-compatible URL: DO Managed Caching for Valkey works) and `IP_HASH_SALT` (generate with `openssl rand -hex 32`). Required pair when `REDIS_URL` is set; the server refuses to boot otherwise.

Wait for confirmation that `.env` is filled in.

### Step 4: local smoke test

```sh
npm run dev
```

Open http://localhost:3001. Expected:

- The iframe loads with a demo sample form.
- The chat sidebar shows the **Use your own AI** prompt, which opens the Model Picker (BYOK), or is ready to send (demo mode, when the demo vars are configured).

The dev script pins port 3001 deliberately. The SimplePDF workspace tied to the `companyIdentifier` whitelists exactly the origin `http://localhost:3001` and only that origin: any other port (3000, 5173) or any other host gets a blocked-origin error screen naming the offending origin (with a link to the embed settings). Don't override the port with `--port` flags.

If the iframe fails to load:

1. The dev server is not on port 3001. Re-run `npm run dev` without overrides.
2. Their `companyIdentifier` is set to a value whose account whitelists other origins but not `localhost:3001` (an account with an empty whitelist allows all origins). The demo's `spdf-copilot` identifier covers it. Their own Pro identifier requires them to whitelist `http://localhost:3001` themselves once their allow-list has entries. Easiest path: just load `http://localhost:3001` in the browser once (the embed won't work yet, but the editor records the attempted origin), then open `https://<companyIdentifier>.simplepdf.com/account/embed`, scroll to **Security**, and the auto-detected origin will be there ready to one-click approve. Refresh the local page; the iframe now loads.

Wait for them to confirm the editor renders.

### Step 5: wire AI provider

Open `src/server/language_model.ts`. The current dispatch handles Anthropic and DeepSeek by name. Per their Q4 choice:

- **Anthropic Claude:** for demo mode set `DEMO_CHAT_API_KEY` (Anthropic key) + `DEMO_CHAT_MODEL=anthropic_haiku_5_5` in `.env`. No code change needed.
- **OpenAI:** for demo mode set `DEMO_CHAT_API_KEY` (OpenAI key). Then wire the provider in `src/lib/demo/demo_model.ts`: add the new key to the `DemoModelSchema` enum (which defines `DemoModel`) (the env value is validated against it — an unknown key silently drops the deployment to BYOK-only), plus its `DEMO_MODELS` entry. Add an `openai` case to `src/server/language_model.ts` (`@ai-sdk/openai` is already installed; the `satisfies never` guard fails the build until the case exists). Finally set `DEMO_CHAT_MODEL` to the new key.
- **DeepSeek:** for demo mode set `DEMO_CHAT_API_KEY` (DeepSeek key) + `DEMO_CHAT_MODEL=deepseek_v4_flash`. Already wired.
- **Custom OpenAI-compatible:** the browser-direct BYOK path in `src/lib/byok/` already supports any OpenAI-compatible endpoint. Defaults are in `src/lib/byok/providers.ts` (Ollama URL + a default model name). Update if you want different defaults.
- **BYOK only:** nothing to wire on the server. Leave the `DEMO_CHAT_*` + `DEMO_STT_OPENAI_API_KEY` vars unset in `.env` so the deployment stays out of demo mode. Visitors see the **Use your own AI** prompt on first load, which opens the Model Picker.

After the wiring, restart `npm run dev` and send a chat message. Expected: the AI responds, and any tool calls (focus a field, set a value) reflect in the editor.

Wait for them to confirm.

### Step 6: customization

If `Keep everything` in Q6, skip this step entirely.

If `Strip the demo`, walk the user through these mechanical steps. They run in order; each one is a single command or a single small edit. Pause after each so the user can run it.

Every deletion below can leave an import, a local or a prop unused, which `noUnusedLocals` / `noUnusedParameters` turn into build errors: after each step, delete whatever `npx tsc --noEmit` reports as declared but never read.

**6a: Delete the demo folders**

```sh
rm -rf src/components/demo src/components/easter-eggs
rm src/lib/demo/forms.ts
```

That removes: welcome modal, info modal, Share upsell, social-share component, Cerfa d'Or easter egg, sample-form catalogue.

**Keep `src/lib/demo/demo_model.ts`**: despite the folder name it is the model registry, not demo-only: the retained chat path imports it (`chat_pane.tsx`, `model_picker.tsx`, `api/chat.ts`, `server/language_model.ts`). **Keep `src/server/demo/`** too: it is the Q5 demo mode (step 6c).

The deletes leave compile errors at these retained files; steps 6b-6f clear them one by one: `routes/index.tsx` (WelcomeModal, forms), `components/layout.tsx` (InfoModal, CerfaDorModal), `components/error_banner.tsx` (SocialShare), `components/chat/chat_pane.tsx` (DocumentModal), plus the consumers of the demo form ids (`form_picker.tsx`, `chat_pane.tsx`, `suggested_prompts.tsx` and the tests listed in 6b).

**6b: Replace the sample-form catalogue**

SimplePDF Copilot needs a single PDF URL to load on first paint. Recreate `src/lib/demo/forms.ts` (same path, so no import edits anywhere) with the customer's own:

```ts
import type { ChatMode } from '../../server/tools'

export type FormId = 'default'

export type FormConfig = {
  id: FormId
  chatMode: ChatMode
  useCaseKey: string
  subtitleKey?: string
  labelKey: string
  pdfUrl: string
}

export type LocaleForms = {
  order: FormId[]
  // The forms with a pdfUrl: the empty state lists them.
  samples: FormId[]
  forms: Record<FormId, FormConfig>
}

const FORMS: Record<FormId, FormConfig> = {
  default: {
    id: 'default',
    // 'fill' runs the form-filling prompt and tools; 'create' the ones that design a new PDF.
    chatMode: 'fill',
    pdfUrl: 'https://your-cdn.example.com/your-form.pdf',
    // labelKey + useCaseKey are i18n keys; point them at strings you keep,
    // or hardcode short labels.
    labelKey: 'forms.labels.default',
    useCaseKey: 'forms.useCases.default',
  },
}

export const DEFAULT_FORM_ID: FormId = 'default'
export const getDefaultFormIdForLocale = (_locale: string): FormId => DEFAULT_FORM_ID
export const getChatMode = (form: FormId): ChatMode => FORMS[form].chatMode
export const isFormId = (value: unknown): value is FormId => typeof value === 'string' && Object.hasOwn(FORMS, value)
export const getFormsForLocale = (_locale: string): LocaleForms => ({ forms: FORMS, order: ['default'], samples: ['default'] })
```

To let the AI design new PDFs too (the demo's "Create a PDF" entry), add `'create'` to `FormId` and a `create` entry to `FORMS` with `pdfUrl: ''`, `chatMode: 'create'`, `labelKey: 'forms.labels.create'` and `useCaseKey: 'forms.useCases.create'` (keep those two keys in 6g), and add it to `order` (not to `samples`): it opens an empty editor with the chat ready and runs the creation prompt and tools. The edits below say where a create entry changes them.

Follow-up edits: the demo's other ids (`'custom'`, `'w9'`, `'w4'`…) are gone from the union, and with them the native "upload your own PDF" entry (`'custom'`), so these stop compiling or lose their meaning:

- `routes/index.tsx`: replace the `requiresUserUpload = url === undefined && form === 'custom'` line with `const requiresUserUpload = false`.
- `components/form_picker.tsx`: the demo names a linked document (`?url=`) by its `'custom'` entry, which is gone, and the subtitle ternary reads it. A linked document is none of your forms: replace the file with this picker, whose `null` value shows "Your PDF" (`forms.useCases.custom`) with no entry marked:

```tsx
import { useTranslation } from 'react-i18next'
import type { FormConfig, FormId, LocaleForms } from '../lib/demo/forms'
import { Dropdown } from './ui/dropdown'

type FormPickerProps = {
  // null: a linked document (?url=), which is none of your forms.
  value: FormId | null
  options: LocaleForms
  onChange: (id: FormId) => void
  disabled?: boolean
}

export const FormPicker = ({ value, options, onChange, disabled = false }: FormPickerProps) => {
  const { t } = useTranslation()
  const orderedForms: FormConfig[] = options.order.map((id) => options.forms[id])
  return (
    <Dropdown<FormConfig | null>
      label={t('header.useCase')}
      items={orderedForms}
      selectedItem={value === null ? null : options.forms[value]}
      getItemKey={(form) => form?.id ?? 'linked'}
      renderTriggerValue={(form) => t(form?.labelKey ?? 'forms.useCases.custom')}
      renderItem={(form) =>
        form === null ? null : (
          <span>
            <span className="block font-medium">{t(form.labelKey)}</span>
            <span className="block text-[11px] text-slate-400">{t(form.subtitleKey ?? form.useCaseKey)}</span>
          </span>
        )
      }
      onSelect={(form) => {
        if (form !== null) onChange(form.id)
      }}
      disabled={disabled}
      panelWidthClass="w-[280px]"
    />
  )
}
```

- `components/chat/chat_pane.tsx`: delete the `next === 'custom'` early return at the top of `switchForm`, and pass `value={search.url ? null : form}` to `FormPicker` (choosing your form still replaces the link: `switchForm` drops `url`).
- `components/chat/suggested_prompts.tsx`: with a create entry, delete the upload button in `ChatExamples` (the `!creating ? (…) : null` block calling `onSwitch('custom')`), and in the hint above it replace `'forms.customSubtitle'` ("Any PDF works", which invited the upload) with `forms[featured].useCaseKey`, the default form's own use case. Without one, keep only `SuggestedPrompts`: delete everything after it (`CREATE_EXAMPLES`, `ModeCards`, `ChatExamples`); then in `chat_pane.tsx` render `<SuggestedPrompts onSelect={handleSend} disabled={!canSend} />` in place of the `ownDocument ? … : <ChatExamples … />` ternary, and delete the `<fieldset>` holding `<ModeCards>` inside `<ModelPicker>`.

The tests:

- `src/lib/chat_test_fixtures.ts` holds the mode fixture `chat_turn.test.ts` and `chat_transport.test.ts` share: keep `TEST_FORM = 'create'` with a create entry, otherwise set it to `'default'`. `FIELD_HINT_FORM` and `chat_pane_header.test.tsx` read `DEFAULT_FORM_ID` and need no edit.
- `src/server/tools.test.ts`, `src/lib/byok/transport.test.ts`, `src/lib/tools/tool_call_guard.test.ts`, `src/routes/api/chat.test.ts`: replace every `form: 'w9'` with `form: 'default'`.
- `src/routes/api/chat.test.ts`: the DeepSeek routing `it.each(['create', 'w9'])` becomes `it.each(['create', 'default'])` with a create entry, `it.each(['default'])` without one.
- `src/components/chat/chat_pane.test.tsx`: pass `requiresUserUpload={false}`, use `'default'` for every `'w4'`, `'i9'` and `'healthcare'` (the "Stop during a reply", "finalisation", "a cut-off reply that finalises" and "a credential saved in this browser" cases) and for the `'w9'` of every case opening a linked document (`url`); without a create entry, also delete the whole `it.each` "sends one request when the model finalises right after a build that ends %s the editor is ready" and the "leaving during a build" describe (both open `'create'`); and delete "never sends one uploaded document's conversation for the next upload", "never holds a new upload's submit on an earlier upload's" and "never holds a new upload's submit on an overdue one of the last" (they drive the `'custom'` upload flow). The other case in its describe (bundled restoration) switches to `'create'` and back: with a create entry, use `'default'` for its `'w9'`; without one, delete that whole describe.
- Without a create entry, `form: 'create'` fails validation before anything is tested. Set it to `'default'` in the cases that are not about creation: "asks OpenAI for low reasoning effort and no reasoning summary" in `transport.test.ts`; "logs a request the provider refuses, once and without the conversation" and "logs an unreadable reply or an unusable key without quoting it" in `chat.test.ts`. Delete the cases that pin creation-only behaviour: "answers without thinking when thinking used the whole reply, on both chat paths" and "sends the build preview to DeepSeek Flash as an image on both chat paths, and never to Pro" in `chat.test.ts`; the two `form: 'create'` expectations in `tools.test.ts` ("ChatRequestSchema tool history per mode"); `describe(withoutRejectedCallsOfOtherMode.name, …)` in `src/lib/tools/definitions.test.ts`; "sends the creation prompt from the Create a PDF entry" in `transport.test.ts` (and set its malformed-part case's `form: 'create'` to `'default'`); "runs the creation prompt and tools for the Create entry" in `chat.test.ts` (and set the "/api/chat visitor disconnect" case's `form: 'create'` to `'default'`: it stalls the provider in either mode); the "a reply cut off before completion" describe in `src/lib/chat_turn.test.ts` and "omits stale Claude signatures after a preview changes" in `src/lib/chat_transport.test.ts` (they pin the Create-only PDF notice and build-preview signatures; keep the shared cut-off and continuation cases, which run in Fill too).
- `e2e/copilot.spec.ts` (Playwright, `npm run test:browser`; `tsc` compiles it, vitest does not run it) expects demo mode whatever Q5 chose: run it against a dev server started with the placeholder demo vars from `copilot/README.md` ("Run the browser tests"), which enable the composer without a saved key and make no model request (the voice-recording test sends one transcription request with fake microphone audio, which the placeholder key makes fail); those vars live only in that terminal, so a BYOK-only deployment stays BYOK-only. Then delete "Download saves the open PDF on the first click and leaves Share in place" (6f removed Share), use `?form=default` wherever the spec opens `?form=w9` (the voice-recording and desktop language-picker tests), delete the language-picker test's welcome-dialog close (6d removed the modal), in "a linked document keeps the PDF tools off while a language switch reloads the editor" replace `englishForms.w9.pdfUrl` with a document link from your own SimplePDF account (`'https://<your-company>.simplepdf.com/documents/<id>'`; `?url=` only opens links on your SimplePDF domain, so a PDF on your own CDN would silently open the default form instead), delete "a sample picked in the info modal replaces the linked document" (6a removed the info modal), then delete `englishForms` and its `getFormsForLocale` import. Without a create entry, point `beforeEach` at `?form=default` without the `Add images` wait, and delete the four tests that need the Create composer (the two paste tests, the Create draft, the excess-file warning) plus the `MAX_IMAGES` import.

Or wire a runtime loader (your own storage), but the static one is fine for most forks.

**6c: Keep the demo-mode gate**

`src/server/demo/` stays as it is: it is the Q5 demo mode, driven by the Step 3 env vars. `api/chat.ts` and `api/transcribe.ts` keep calling `applyDemoPreflight`, which rejects cross-origin non-browser calls, blocks the IPs that tried, answers 503 `demo_not_configured` unless all four `DEMO_*` vars are set, and resolves the key, the model (`DEMO_CHAT_MODEL`, so a DeepSeek deployment stays on DeepSeek) and the per-IP turn cap. `readDemoGate` hands the same model to the client. No edit here, and `src/routes/api/transcribe.test.ts` keeps passing.

If you don't want IP rate limiting on chat, delete the rate-limit section in `chat.ts`: the `rateLimiter.isReady()` guard, the `rateLimiter.admitChatRequest` admission and the denial handling after it, the `isFreshUserTurn` helper, `remainingLifetime`, and the `counted_against_limit` and `remaining_lifetime` fields of the `chat.streaming` log, both in `chat.ts` and in its entry in `src/lib/monitoring.ts`. Keep `ipHash`: the remaining chat logs carry it. In `chat.test.ts`, delete the "/api/chat demo admission" describe. The limiter primitive in `src/server/rate_limit.ts` itself is generic and can stay: without `REDIS_URL` it falls back to an in-memory per-instance limiter (fine for a single container; multi-instance deploys need Redis).

**6d: Drop the demo references in `routes/index.tsx`**

The file imports `DemoGate`, `readDemoGate`, `readWelcomeDismissed`, and `writeWelcomeDismissedCookie` from `src/server/demo/loader_helpers.ts`. Keep the first two: `import { type DemoGate, readDemoGate } from '../server/demo/loader_helpers'`. In the route's `loader`, replace the `Promise.all([readDemoGate(), readWelcomeDismissed()])` line and its `return` with:

```ts
return { demoGate: await readDemoGate() }
```

`readDemoGate` runs on the server and returns `{ kind: 'demo', model }` when the demo vars are set (Q5 `Yes`), `{ kind: 'byok' }` otherwise (Q5 `No`): the client follows the same config as the routes.

`welcomeDismissed` disappears from the loader data because everything it fed is going: remove the `WelcomeModal` import + JSX (`<WelcomeModal ... />`), the `welcomeOpen` state, the `dismissWelcome` callback and `handleOpenInfoFromWelcome`, and every remaining `welcomeDismissed` reference (`HomeLoaderData` included). In `src/server/demo/loader_helpers.ts`, delete the welcome-cookie helpers (everything after `readDemoGate`).

**6e: Drop demo references in `src/components/layout.tsx`**

Layout currently imports the (deleted) `InfoModal` from `./demo/info_modal` and `CerfaDorModal` from `./easter-eggs/cerfa_dor_modal`. Delete both imports + the JSX + the URL-search reading that opens them (`?show=info`, `?show=cerfa_dor`), the Cerfa d'Or header button, and the header's two info triggers (their `header.whatIsThisDemo` aria-label key dies in 6g).

With `?show=info` gone, the WelcomeBanner's info link in `chat_pane.tsx` points at nothing: delete that button (the `chat.welcomeInfoLink` one), `WelcomeBanner`'s `onOpenInfo` prop and the `openInfoModal` callback that fed it.

**6f: Drop the social share from the error banner, and the Share dialog from the chat pane**

`src/components/error_banner.tsx` references `SocialShare` from `./demo/social_share` (deleted). Delete the import and the whole share block (the `SocialShare` JSX plus the surrounding `chat.shareHero` copy). **Keep `RateLimitPanel`**: the retained `chat_pane.tsx` renders it on the voice rate-limit path.

In `src/components/chat/chat_pane.tsx`, remove the `DocumentModal` import from `../demo/document_modal`, its JSX, and the `onShare` prop passed to `Toolbar`. Remove `onShare` and the Share button from `toolbar.tsx`. Keep the finalisation (Download / Submit) action. In `routes/index.tsx`, reduce `SHOW_PARAMS` to `['model']` (`share` opened the dialog, `info` and `cerfa_dor` the modals 6e removed).

**6g: Strip demo-flavoured locale keys**

Run a sweep across `src/locales/*.json` removing these keys (they're now unreferenced):

```
chat.shareHero, chat.shareCtaLabel, chat.shareCopyLink, chat.shareCopied, chat.shareTweetText
chat.welcomeInfoLink (its ?show=info target died in 6e)
header.whatIsThisDemo (the info trigger died in 6e)
welcomeModal.* (whole tree)
infoModal.* (whole tree EXCEPT infoModal.close: the retained ui/modal.tsx uses it as the close-button aria-label)
download.upsell* (keep download.failed, download.submitFailed, download.submitUnconfirmed, download.required and download.close: the toolbar's finalisation messages render them)
cerfaDor.* (whole tree: exists only in fr.json)
forms.* (whole tree EXCEPT forms.useCases.custom, the picker's name for a linked document: then add the two keys 6b's template references, forms.labels.default and forms.useCases.default, to each locale you keep, or hardcode the labels instead; with a create entry also keep forms.labels.create and forms.useCases.create, which ChatExamples shows)
```

Keep `chat.welcomeTitle` / `chat.modelPicker.byokSecurityBody` / `chat.welcomeCta` and the `chat.errorRateLimited*` keys: the retained chat pane's BYOK empty state (`WelcomeBanner`) and rate-limit panel still render them.

Sweep the locale files with a tiny `python -c "import json, sys; ..."` one-liner per file.

Replace `header.brand` ("SimplePDF Copilot Demo") with the customer's brand name in en.json + every other locale.

**6h: Verify**

From inside the `copilot/` directory:

```sh
npx tsc --noEmit
npx vitest run
npm run dev
```

Open `http://localhost:3001`. Expected, in a fresh browser profile: the chat sidebar shows the **Use your own AI** prompt, which opens the Model Picker (demo vars unset), or is ready to send on your key (demo vars set), the editor loads your replacement PDF from step 6b; with a document link from your SimplePDF account open (`?url=`), the picker shows "Your PDF" with none of your forms marked, and choosing your form replaces the link; no welcome modal, no info modal trigger, no Cerfa easter egg.

If `tsc` or runtime fails: the most common cause is a stale import to a deleted file. Run `grep -rnE "from '.*(demo|easter-eggs)" src/`: any hit on a DELETED path is something missed in 6b-6g (hits on `lib/demo/demo_model`, `lib/demo/forms` and `server/demo/` are expected: those files still exist).

If `Custom: walk me through each`: ask them which feature they want to address first (sample forms / info modal / BYOK Model Picker / share-link UI / sample documents). Walk through ONE at a time, pausing after each.

### Step 7: deploy (skip if `Local only` in Q1)

Per their Q1 choice:

First, for every hosted target: **push the Step 5/6 changes to the user's fork** — deploying upstream `SimplePDF/simplepdf-embed` ships none of their work.

- **DigitalOcean App Platform:** the one-click URL and the bundled `.do/deploy.template.yaml` both reference `SimplePDF/simplepdf-embed` — substitute the user's fork: edit the template's `repo:` in their fork, then use `https://cloud.digitalocean.com/apps/new?repo=https://github.com/<their-owner>/simplepdf-embed/tree/main`. DigitalOcean will prompt for `VITE_SIMPLEPDF_COMPANY_IDENTIFIER` and (optionally) the demo vars (`DEMO_CHAT_API_KEY` / `DEMO_CHAT_MODEL` / `DEMO_RATE_LIMIT_TURNS` / `DEMO_STT_OPENAI_API_KEY`) / `REDIS_URL` / `IP_HASH_SALT`.
- **Cloudflare Containers:** GA since April 2026 on the Workers Paid plan ($5/mo). The Node + nitro stack runs as-is in a Linux container. Workflow: write a small Dockerfile (Node 24 base, `RUN npm ci && npm run build`, `CMD ["node", ".output/server/index.mjs"]`, expose port 3000), reference it from the wrangler config's container settings, then run `npx wrangler deploy`. See <https://developers.cloudflare.com/containers/>. Set secrets with `npx wrangler secret put DEMO_CHAT_API_KEY` (and the other demo vars) etc. Cloudflare's edge sits in front for free WAF + caching.
- **Vercel:** the nitro `node-server` preset works on Vercel's Node runtime. From the copilot folder, run `vercel deploy` and set the env vars via the dashboard or `vercel env add`.
- **Render / fly.io:** point the service at this repo, set build command `npm run build`, start command `npm start`, and configure env vars in the host's dashboard. fly.io needs a `Dockerfile` (build the production output, run `node .output/server/index.mjs`).
- **Custom Docker:** `npm run build` produces `.output/`. Bundle it in your Dockerfile, expose port 3000, run `node .output/server/index.mjs`.

Wait for them to confirm the deploy succeeded and they have a URL.

### Step 8: whitelist the deploy URL (CRITICAL: skip only if `Local only`)

Heads-up: an account with an **empty** whitelist allows the embed on **all** origins — whitelisting the first origin is what activates the allow-list (blocking everything else). So on a fresh account the deploy URL may load right away; whitelist it anyway so the account isn't left open to any origin.

The fastest path uses the editor's origin auto-detection:

1. Open the deploy URL in a browser (e.g. `https://my-app.example.com`). If the account already has whitelisted origins, the embed won't work there (the editor loads but stays inert), but the attempted origin is recorded server-side.
2. In another tab, open `https://<companyIdentifier>.simplepdf.com/account/embed` (replace `<companyIdentifier>` with their value from Q3).
3. In the **Security** section, click **Whitelist origin** — the modal it opens lists the **Detected origins**, including the one from step 1, ready to approve. Click it (no typing, no risk of protocol/trailing-slash mismatch).
4. Refresh the deploy URL. The iframe now loads.

If they prefer to whitelist before opening the deploy URL: the same **Whitelist origin** modal also accepts a manually-typed origin. Match the protocol (`https://`) and host without a trailing slash.

Then open the deploy URL. The iframe should load. If not, the most likely causes:

- Whitelist hasn't propagated yet: refresh after 30s.
- URL mismatch (protocol, subdomain, or trailing-slash mismatch). Check the dashboard entry against the deploy URL exactly.

Wait for them to confirm the iframe loads.

### Step 9: end-to-end smoke

Walk through one full chat turn on the deployed URL:

1. Open the chat sidebar.
2. (BYOK) Open the Model Picker, paste a key, send a message. (Demo mode) Just send a message — demo mode is on whenever your keys are configured, no URL params needed.
3. Confirm the AI responds and any tool calls reflect in the editor (e.g. a field gets focused, a value gets filled).

Once that's confirmed, you're done.

---

## Done

Wrap with: _"You're set. SimplePDF Copilot is running on your domain, talking to your AI provider, whitelisted on your account. The README at `copilot/README.md` has more on customization. Reach engineering@simplepdf.com if you hit anything weird."_

Do NOT add a recap, a checklist, or a "what's next" section unless the user asks.

---

## Fallback

If the user asks anything outside the scope of this fork-and-go journey (pricing, plan comparison, embedding the editor without SimplePDF Copilot, debugging an unrelated SimplePDF feature), point them at:

- Pricing / plans: https://simplepdf.com/pricing
- General docs: https://simplepdf.com/help
- Iframe API contract: https://github.com/SimplePDF/simplepdf-embed/blob/main/documentation/IFRAME.md
- React component: https://github.com/SimplePDF/simplepdf-embed/blob/main/react/README.md
- AI-friendly product summary: https://simplepdf.com/llms.txt
