<br/>
<br/>
<div align="center">
  <a href="https://simplepdf.com" target="_blank">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://cdn.simplepdf.com/simple-pdf/assets/simplepdf-github-white.png?">
    <img src="https://cdn.simplepdf.com/simple-pdf/assets/simplepdf-github.png?" width="280" alt="Logo"/>
  </picture>
  </a>
</div>
<br/>
<div align="center">
AI that helps users fill PDF forms step by step, inside the SimplePDF editor.
</div>
<br/>
<br/>
<p align="center">
<br/>
<a href="https://copilot.simplepdf.com" rel="dofollow"><strong>Try the live demo »</strong></a>
<br/>
<br/>
<a href="https://cloud.digitalocean.com/apps/new?repo=https://github.com/SimplePDF/simplepdf-embed/tree/main"><img src="https://www.deploytodo.com/do-btn-blue.svg" alt="Deploy to DigitalOcean" /></a>
<br/>
<br/>
<a href="https://simplepdf.com/pricing">Pricing</a>
  ·
<a href="https://discord.gg/n6M8jb5GEP">Join our Discord</a>
  ·
<a href="https://twitter.com/simple_pdf">Follow us on Twitter</a>
</p>
<br/>
<br/>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-purple" alt="License: MIT"></a>
  <a href="https://simplepdf.com/pricing"><img src="https://img.shields.io/badge/SimplePDF-Pro-amber" alt="Powered by SimplePDF Pro"></a>
</p>

---

## About

SimplePDF Copilot is a turn-key, MIT-licensed reference implementation that pairs the SimplePDF editor with an AI chat sidebar. The assistant reads the document, fills fields, navigates pages, and submits the PDF, all through the SimplePDF iframe `postMessage` bridge.

Fork it, drop in your own `companyIdentifier`, wire up your AI provider, and ship SimplePDF Copilot inside your product without writing the iframe bridge, tool plumbing, or streaming chat from scratch.

## See it live

The hosted demo at **<https://copilot.simplepdf.com>** runs on SimplePDF [**Pro**](https://simplepdf.com/pricing). It relies on two capabilities, and white-labelling is the one that needs Pro:

- **White-labelling** (Pro and above): embed the editor with your own chrome (no SimplePDF branding)
- **Programmatic control** (Basic and above): drive the editor over the iframe `postMessage` API (load documents, fill fields, switch tools, submit)

To run this code on your own domain, you need a SimplePDF account that includes those capabilities. [Compare plans →](https://simplepdf.com/pricing)

## How it works

```
Browser
  ┌─ Chat sidebar (SimplePDF Copilot)
  │     │
  │     └─ postMessage ──> SimplePDF editor iframe
  │
  └─ /api/chat ──> your server
                     └─ Vercel AI SDK ──> Anthropic / OpenAI / DeepSeek
```

- The PDF editor renders inside the SimplePDF iframe. **The PDF stays in the browser while it is edited**; on submission, a fork whose SimplePDF account has Bring Your Own Storage configured uploads the completed PDF from the editor straight to your storage (without it, submissions are stored in SimplePDF-managed storage). What the model works with travels with the chat stream (through your server, or browser-direct to the provider on BYOK): chat messages, the text and field values tools read from the document, and for a PDF Copilot creates, its Typst source, layout findings with page numbers and measured geometry and, when the provider reads images and the request fits, first-page preview image.
- SimplePDF Copilot drives the editor through `postMessage` (focus a field, set a value, navigate, submit)
- LLM streaming runs through your server via the Vercel AI SDK; you choose the provider
- Tool calls are executed in the browser, against the iframe. Your server only proxies the chat stream.
- **Voice input is different, it is a deliberate audio egress, on one of two paths.** Dictating into the composer records a short audio clip in the browser; recording starts when you tap the mic, and when you confirm it (✓) the clip is transcribed and the editable transcript drops into the textarea. Two routes, each named in the recorder before the audio is sent:
  - **Demo (server):** when the deployment is in demo mode (operator keys configured), the clip uploads to `/api/transcribe`, which forwards it to OpenAI (`gpt-transcribe`) and returns the transcript. So **audio leaves the browser to SimplePDF's server and then OpenAI** (the server keeps no audio, logs no transcript).
  - **BYOK (browser-direct):** configure a Speech-to-Text provider (OpenAI or a custom OpenAI-compatible endpoint) in the model picker's Speech-to-Text tab; the clip is sent **directly from the browser to that endpoint, never to SimplePDF**. The key lives only in this browser's encrypted vault, a demo/reference feature (a browser-held key is exposed to anything on the page).
  - In both cases PDF bytes still stay on-device, and audio is sent only when you confirm the recording (never automatically). The recorder prompt names the actual audio recipient before you confirm: the **demo** prompt reads "Speak to SimplePDF Copilot…" (its server→OpenAI flow is the one described above, and "What is this demo?" documents it); the **BYOK** prompt reads "Speak to OpenAI…" or "Speak to &lt;your endpoint&gt;…" (sent directly to that provider, not to SimplePDF).

## Built with

- [SimplePDF](https://simplepdf.com): the embedded PDF editor
- [TanStack Start](https://tanstack.com/start): React 19, Vite, Nitro fullstack
- [Vercel AI SDK](https://sdk.vercel.ai): `streamText` + tool calling
- [Anthropic](https://anthropic.com), [OpenAI](https://openai.com), [DeepSeek](https://deepseek.com), or any AI SDK provider
- [Tailwind CSS](https://tailwindcss.com)
- [Biome](https://biomejs.dev) (lint + format), [Vitest](https://vitest.dev) (tests)

## Getting started

> [!TIP]
> Using Claude Code, Codex, or another agentic coding tool? Point it at [`../skills/fork-and-go/SKILL.md`](../skills/fork-and-go/SKILL.md) and it will walk you through the entire fork → configure → deploy journey one question at a time. The skill is tool-agnostic markdown; works anywhere your AI assistant can read project files.

### Run the demo locally (no SimplePDF account needed)

> [!TIP]
> The demo runs **as-is** against the SimplePDF workspace that powers <https://copilot.simplepdf.com>. That workspace whitelists exactly one local origin: **`http://localhost:3001`** (the default dev-server port).
>
> Drop this into your `.env`:
>
> ```env
> VITE_SIMPLEPDF_COMPANY_IDENTIFIER=spdf-copilot
> ```

Then:

```sh
npm install               # pulls @simplepdf/embed from npm
cp .env.example .env      # then set VITE_SIMPLEPDF_COMPANY_IDENTIFIER as above
npm run dev               # http://localhost:3001
```

> Copilot depends on the published [`@simplepdf/embed`](https://www.npmjs.com/package/@simplepdf/embed)
> package (see `package.json`). To develop against unreleased changes to it inside
> this monorepo, build the package (`npm --prefix ../embed run build`) and point the
> dependency at `file:../embed` (or `npm link`) locally.

In the running app, choose **Settings → Configure AI** on mobile or **Use your own AI** in the desktop sidebar, select a model from Anthropic, OpenAI, DeepSeek, Google or Mistral and paste your key (or point at an OpenAI-compatible endpoint like Ollama or LM Studio), and you're filling forms.

> [!IMPORTANT]
> **Keep the dev port at 3001.** The SimplePDF demo workspace whitelists exactly one local origin, `http://localhost:3001`, and the editor will only load on a parent page served from that exact host and port. The browser enforces this on iframe load: any other port (e.g. 3000, 5173) or any other host is refused. The `dev` script in `package.json` pins port 3001; don't override it with `--port` flags. To run on your own domain or a different port, you need a SimplePDF [Pro](https://simplepdf.com/pricing) account so you can set your own `companyIdentifier` and whitelist your origin in the SimplePDF dashboard.

### Run the browser tests

The Chromium tests exercise the local demo with a fake microphone and make no model requests; the recording-limit journey sends one transcription request after its confirmation, which the placeholder key makes fail. Start it with placeholder keys in one terminal.

```sh
VITE_SIMPLEPDF_COMPANY_IDENTIFIER=spdf-copilot DEMO_RATE_LIMIT_TURNS=1000 DEMO_CHAT_API_KEY=unused DEMO_CHAT_MODEL=deepseek_v4_flash DEMO_STT_OPENAI_API_KEY=unused npm run dev
```

In a second terminal, run `npx playwright install chromium` once or set `CHROMIUM_PATH` to an installed Chromium executable. Run `npm run test:browser`.

### Run the demo without asking viewers for a key

Asking every visitor to paste a provider key is friction-heavy. To skip that, put the deployment **in demo mode**: configure a single chat key/model/turn-cap plus a transcription key in your `.env`, and the server pays for chat + voice under your account for every visitor. There are no invite links, demo mode is simply on whenever both are configured. The chat opens already wired up and the Model Picker stays out of the way (visitors can still bring their own key to override).

Demo mode requires **both**:

- `DEMO_CHAT_API_KEY` + `DEMO_CHAT_MODEL` + `DEMO_RATE_LIMIT_TURNS`, the chat key, the model, and the per-IP turn cap.
- `DEMO_STT_OPENAI_API_KEY`, the voice transcription key (transcription-only, never your chat key).

The demo supports these chat models.

- Anthropic Claude Haiku 5.5 (`DEMO_CHAT_MODEL=anthropic_haiku_5_5`)
- Anthropic Claude Haiku 4.5 (`DEMO_CHAT_MODEL=anthropic_haiku_4_5`)
- DeepSeek V4.1 Flash (`DEMO_CHAT_MODEL=deepseek_v4_flash`)

Leave the demo vars unset and the deployment runs **BYOK-only**: every visitor brings their own key via the Model Picker. Note: with no invite gating, demo mode is open to anyone who can reach the page, so the **per-IP turn cap (`DEMO_RATE_LIMIT_TURNS`) is the cost control**, size it accordingly. See [`.env.example`](./.env.example) for the exact vars.

### Voice input (dictation)

The chat composer shows a microphone whenever the browser can record. Clicking it needs **both** a Chat model and a Speech-to-Text provider configured (a transcript you can't send is useless), so it opens the model picker on whichever is missing, else it records. Two transcription routes:

- **Demo (server):** when the deployment is in demo mode (the demo vars above are set, including `DEMO_STT_OPENAI_API_KEY`), the clip is transcribed via `/api/transcribe` on the operator's key. Voice and chat share the same demo entitlement, so both require the keys to be configured; without the transcription key the deployment isn't in demo mode and voice + demo chat are unavailable (BYOK still works).
- **BYOK (browser-direct):** in the picker's **Speech-to-Text** tab, configure OpenAI (`gpt-transcribe`) or a custom OpenAI-compatible endpoint. The clip is transcribed directly browser→provider, never touching SimplePDF's server. No env var needed.

See the privacy notes above for the per-route audio-egress disclosure.

### Load a specific document via `?url=`

To open a specific document instead of the bundled demo forms, append `?url=<document-url>`. The value is passed as the `document` to `<EmbedPDF>`; a SimplePDF documents URL (a `/documents/<id>` link, optionally with a recipient link's `?link=<id>`) is navigated to directly by the embed core, so pass a valid one:

```
http://localhost:3001/?url=https%3A%2F%2Fdemo.simplepdf.com%2Fdocuments%2Fc28f061b-1974-4251-ba7a-d08bedc3ef28%3Flink%3D35fdf39e-2e06-4712-bb9d-f62d2f88ce50
```

URL-encode the value whenever it carries its own query string (e.g. `?link=`), otherwise the nested params get parsed as part of the page URL and dropped.

The value must be an absolute `http(s)` URL on your configured base-domain family (`*.simplepdf.com` by default, or whatever host `VITE_SIMPLEPDF_BASE_DOMAIN` resolves to). Third-party origins are rejected on purpose: the iframe is granted clipboard access and is wired to the `postMessage` bridge, so framing an arbitrary site would hand it both. A malformed or off-domain `?url=` silently falls back to the default demo form. `?url=` combines with `?lang=`; when set, it wins for what the editor loads.

### Ship it on your own domain

Running SimplePDF Copilot anywhere other than `localhost:3001` or the hosted demo URL requires a SimplePDF [Pro](https://simplepdf.com/pricing) account (or higher) so that:

1. You get your own `companyIdentifier`
2. You can whitelist your serving origin in the SimplePDF dashboard
3. White-labelling (Pro and above) and programmatic control (Basic and above) are enabled on your account

Then in `.env`:

- `VITE_SIMPLEPDF_COMPANY_IDENTIFIER`: your company subdomain (the only required env var; base domain defaults to `https://simplepdf.com`)

The iframe will refuse to load on origins that aren't whitelisted, so add your serving origin (e.g. `https://app.example.com`) before deploying.

For multi-container deployments (or any deploy where you want per-IP rate-limit counters to survive restarts), set `REDIS_URL` to a Redis-protocol-compatible instance (Valkey on DO Managed Caching is the canonical fit at $15/mo). When `REDIS_URL` is set, `IP_HASH_SALT` is also required (the server refuses to boot otherwise) so the persisted hashes can't be brute-forced against a leaked snapshot. Generate one with `openssl rand -hex 32`. Without `REDIS_URL`, counters live in memory per container, which is fine for local dev, single-instance hosts, or BYOK-only deployments.

> **DO App Platform gotcha, wire the database from the App side.** If you're using DO Managed Caching, **don't** start by adding a Trusted Source on the cluster. Open your App Platform app → **Settings** → **App Spec** → **+ Create or Attach Database** → pick the existing cluster (or provision a new one). DO then auto-handles trusted sources, VPC routing, and injects the connection string into the app's env. Wiring from the cluster side leaves the App on a public-egress IP that can't be matched to a Trusted Source, and you'll get `ETIMEDOUT` even with the source allowlisted. Same shape as adding a custom domain: it has to be done from the App, not from the resource.
>
> Once attached, DO injects the connection string as `DATABASE_URL` (the bind variable's default name), **rename it** to `REDIS_URL` in the App's env vars, OR add a separate `REDIS_URL` entry whose value is `${cluster-name.DATABASE_URL}` to alias it. The copilot server only reads `REDIS_URL`.

#### One-click deploy to DigitalOcean

[![Deploy to DigitalOcean](https://www.deploytodo.com/do-btn-blue.svg)](https://cloud.digitalocean.com/apps/new?repo=https://github.com/SimplePDF/simplepdf-embed/tree/main)

The button reads [`.do/deploy.template.yaml`](https://github.com/SimplePDF/simplepdf-embed/blob/main/.do/deploy.template.yaml) at the repo root: Node 24 buildpack, single instance, builds from `/copilot`. DigitalOcean prompts you for the env vars at setup time:

- `VITE_SIMPLEPDF_COMPANY_IDENTIFIER` (required, no default): your SimplePDF company subdomain (Pro plan or higher)
- `DEMO_CHAT_API_KEY` / `DEMO_CHAT_MODEL` / `DEMO_RATE_LIMIT_TURNS` + `DEMO_STT_OPENAI_API_KEY` (optional secrets): set **all** of them to put the deployment in demo mode (the server pays for chat + voice, capped per IP by the turn count); leave unset for BYOK-only
- `REDIS_URL` (optional secret): a Redis-protocol connection URL (Valkey on DO Managed Caching works as-is). Required for multi-container deployments where per-IP rate-limit counters must be shared. Leave empty for single-instance / BYOK-only.
- `IP_HASH_SALT` (required when `REDIS_URL` is set): salts the SHA-256 IP hash so persisted snapshots aren't brute-forceable. Generate with `openssl rand -hex 32`.
- `DEMO_STT_OPENAI_API_KEY` (optional secret): an OpenAI key for the **demo** voice path only (`gpt-transcribe` via `/api/transcribe`). Never the chat key, never a BYOK key. It is part of demo mode (see the combined bullet above): without it the deployment is **not** in demo mode, so demo chat **and** voice are both off and every visitor falls back to BYOK (which is browser-direct and needs no server key).

Once deployed, copy the `.ondigitalocean.app` URL DigitalOcean assigns and add it to your SimplePDF dashboard's whitelist before opening the app.

#### Other deploy targets

The stack runs unmodified anywhere a Node 24 server can. Tested + documented targets:

- **DigitalOcean App Platform** (one-click button above)
- **Cloudflare Containers** (GA since April 2026, Workers Paid plan): wrap the build in a small Dockerfile, reference it from the wrangler config's container settings, and `npx wrangler deploy`. Cloudflare's edge sits in front for free, with WAF rate-limiting and global caching. See <https://developers.cloudflare.com/containers/>.
- **Vercel**: the nitro `node-server` preset works on Vercel's Node runtime. `vercel deploy` from the `copilot/` folder.
- **Render**, **fly.io**, **Railway**: point at the repo, set build = `npm run build`, start = `npm start`, configure env vars in the dashboard. fly.io expects a Dockerfile.
- **Self-hosted Docker**: `npm run build` produces `.output/`. `node .output/server/index.mjs`, expose port 3000.

The skill at [`../skills/fork-and-go/SKILL.md`](../skills/fork-and-go/SKILL.md) walks you through whichever target you pick.

### Wire up your AI provider

Server-side streaming lives in `src/routes/api/chat.ts`. Replace the bundled key resolution with whatever your app uses (env var, secret manager, per-tenant config) and pick a provider in `src/server/language_model.ts`. The Vercel AI SDK abstracts everything behind `streamText`.

If you want users to bring their own keys (BYOK), the browser-direct path in `src/lib/byok/` runs `streamText` straight from the browser to the provider; your server is bypassed entirely.

## Tools exposed to the LLM

The chat sidebar advertises these tools to the model. Each runs inside the iframe via `postMessage`; the server only proxies the stream.

| Tool | Purpose |
|------|---------|
| `getFields` | List form fields currently on the document |
| `getDocumentContent` | Extract text content per page |
| `detectFields` | Auto-detect missing fields on scanned PDFs |
| `focusField` | Highlight + scroll to a field |
| `setFieldValue` | Write a value into a field |
| `batchSetFieldValues` | Write several values in one call, all or none, as one undo step (used when the user gives many answers at once) |
| `deleteFields` | Remove fields by id, on a page, or across the document |
| `selectTool` | Switch the editor toolbar (`TEXT`, `COMB_TEXT`, `CHECKBOX`, `SIGNATURE`, `PICTURE`) |
| `goTo` | Navigate to a specific page (1-indexed) |
| `movePage` | Reorder a visible page (`fromPage` → `toPage`, both 1-indexed). Destructive, only fired on explicit user request |
| `deletePages` | Remove visible pages and their fields (last remaining page can't be deleted). Destructive, only fired on explicit user request |
| `rotatePage` | Rotate a visible page 90° clockwise per call. Destructive, only fired on explicit user request |
| `submit` (Pro mode) / `download` (demo mode) | Finalize: real iframe `SUBMIT` on a Pro fork (lands in your storage when Bring Your Own Storage is configured, otherwise in SimplePDF-managed storage, and notifies any configured webhook) vs. an in-browser `DOWNLOAD` on the hosted demo |
| `getDocumentation` | Read the editor's PDF authoring guide (Typst) and its tested templates |
| `buildPdf` | Design a new PDF from Typst source in an empty editor (no document loaded), display it, and return layout feedback and a clean first-page preview; poll a `running` job with `action: 'status'` |

Choose **Fill** or **Create** in chat. The selected card is highlighted in blue and its examples appear below. Fill offers a sample, your own PDF and, where available, more examples. Selecting a sample loads it and offers help filling or understanding it. During a reply, the square **Stop** button replaces Send.

Phones and smaller tablets open in **Chat**. Use the **PDF**, **Chat** and **Settings** icons at the bottom. Your draft and document stay open when switching tabs. Create and Fill keep separate drafts across mode and language changes. While you’re in PDF or Settings, the Chat badge spins during a Create turn and shows a blue information icon for a new reply. A red exclamation mark flags an error. Opening Chat clears reply and error badges. Settings contains the language picker and inline chat and speech configuration. Select a model grouped by provider to reveal its credentials and actions. This browser stores encrypted copies of your keys. Copilot clears those copies after 30 days of vault inactivity. The provider keys remain valid. When browser storage is blocked on startup, Chat uses the validated configuration only in the open tab. Speech requires browser storage. Saving a configuration closes Settings. **Forget configuration** clears the selected credential and its draft after removal succeeds. Settings stays open on the same Chat or Speech-to-Text tab. If a browser storage operation fails, the picker reports it. You can switch profiles or forget a saved key. Editing a custom endpoint clears the key in the form. A change to the saved speech destination during recording prevents dispatch to the new endpoint. A model configuration link opens Settings on mobile and the model dialog on desktop. Rotating a tablet between the two layouts keeps unsaved provider entries. The **Fill** and **Create** cards in Settings highlight the active mode. Choose the other card to open its chat. The mobile question mark opens [SimplePDF AI](https://simplepdf.us/ai) in a new tab. Desktop keeps the in-app information dialog. Picking your own PDF opens the editor first. In Create, the editor opens with `loadingPlaceholder=true&loadingPlaceholderType=build` on desktop and mobile. You can open the PDF tab before the first build. The editor replaces the animation when the first document loads. Tap **View PDF** to review a generated document, then return to **Chat** to ask for changes. Download and Share float over the full-height mobile editor in the hosted demo. Share explains how SimplePDF for Business collects forms. It never uploads the document or creates a link. Customer deployments keep Submit. Swipe up at the end of the document to move the bottom fields above the button. Desktop keeps the field toolbar.

With DeepSeek, **Create a PDF** requests high reasoning effort on Flash in the hosted demo and on the selected Flash or Pro model in browser-direct chat. Reasoning and the PDF source share the output budget. The demo allows 20,000 output tokens and two minutes per DeepSeek Create request. When thinking uses the whole budget, Copilot sends the request once more with thinking disabled, within the same two minutes in the demo, so the reply can still produce a PDF. With your own DeepSeek key, Copilot leaves the output limit to the provider. Longer responses can cost more. Flash keeps thinking disabled for form filling. Saved DeepSeek chat and reasoner aliases use Flash, with thinking enabled for the reasoner alias. Flash receives the latest build's first-page preview as an image, as described below. Pro has no vision and gets the build result without it.

In Create, use **+** to choose pictures, paste an image from the clipboard or paste a direct image URL. Pasting an HTTP or HTTPS URL on its own line immediately contacts its host to check for an image, even when the link has no file extension. Within prose, Copilot checks Markdown images, direct Unsplash photo links and links with image extensions or image format parameters such as `auto=format`. Ordinary links in sentences stay in place. It takes these links out of the pasted text before adding it to your draft. The browser requests the image directly without credentials or a referrer. The host must allow cross-origin reads. Remove a thumbnail with its ×. Create examples stay disabled while you have text or pictures in your draft. If a link fails, remove it or explicitly keep it as text before sending.

Image assets are held in memory with the conversation until reload or eviction. The composer accepts up to 20 images per conversation, up to 10 MiB and 25 million pixels each, with a combined limit of 20 MiB. Pictures are checked one at a time. If adding a picture would exceed the conversation limit, Copilot skips it and shows a warning. PNG and JPEG keep their original bytes with the media type determined from the file contents. Other browser-decodable images become static PNGs. The model receives generated paths and dimensions. Copilot binds the requested files locally for each build, including revisions. An image may be visible to the provider in the rendered page preview described below.

In the demo, **Download** starts a local save immediately. Its spinner replaces the icon until the editor responds. A blocked download can be retried from the same button. **Share** opens the SimplePDF for Business information. Customer deployments keep **Submit**.

Download and Submit run one at a time: the button and the model's own call share one request to the editor, and the button shows a spinner and stays disabled until the editor answers. A Submit then ends in one of these states:

- **Sent**: the editor confirmed it, by its reply or by its `SUBMISSION_SENT` event, whichever comes first.
- **Required fields**: "Fill in the required fields first."
- **Failed**: "Submission failed. Try again."
- **Unconfirmed**: the editor did not answer within 60 seconds, or reloaded before answering, so the submission may have gone through: "We couldn’t confirm your submission. Check before submitting again." The model is told it may have gone through and must not resubmit; while the submission stays unconfirmed, a submit the model retries on its own is answered with that same result instead of reaching the editor. The visitor's own click on Submit, or their next message, sends again normally.

A `SUBMISSION_SENT` that arrives after the timeout clears the toolbar message. Confirmations carry nothing tying them to a request, so they are matched in submission order: while an earlier submission of the same editor still owes its confirmation (the editor replied first, or never answered), the editor's next confirmation is that one's, and a newer submission waits for its own reply. A confirmation an editor still owed is dropped when the editor is replaced or reports that it reloaded, since it can no longer arrive. A late confirmation does not rewrite what the model was told: "it may have gone through" stays true in the conversation. The hold on the model's retries belongs to the document: a bundled form or a linked document keeps it across editors, and each upload is a new document.

Tool calls use compact Trace rows with expandable groups. Chat shows the latest PDF build result per reply, including retries after documentation lookups. Intermediate builds appear in the editor while a spinner marks the active build in chat. Each successful build updates the mobile preview immediately. It stays visible through automatic steps until you send another message. An interruption before the closing reply leaves a draft. Reading a guide while a build is running keeps the spinner active. An unconfirmed status appears in neutral text only after the turn ends. A layout issue stays in review while the model is working. Tap the red info message in chat to see a reply error. When Copilot cannot read a provider response, it explains what happened and how to continue, separately from the editor outcome. Only a successful build shows a checkmark. If generation times out or reaches the reply limit, chat explains why it stopped, even if the model produced no visible text. When a reply ends before a call is complete for any other reason, or the provider stops it (a content filter, a provider error), chat says the reply stopped early, without naming a cause. A failed stream shows its error, and when the reply holds a tool call, chat also says the reply stopped early.

When the browser tab is hidden, Copilot waits for it to become visible before starting a new PDF build. The editor needs animation frames to display the document. An already dispatched build can still time out, and browsers may suspend the entire tab. Switching between Chat and PDF inside Copilot keeps both views mounted.

An empty Create chat offers a patient intake form on desktop and mobile. **More examples** reveals a rental application, expense approval form and illustrated calendar for the current year. Choosing an example sends the full localized request as a chat message. Expanding or collapsing the list leaves the draft untouched and makes no model request. The labels and prompts live under `createExamples` in the locale files.

For every new PDF, the default Create prompt directs the model to build the pages immediately, even if they are still empty. It then builds the layout, native fields where needed, details, illustrations and pictures, and final polish separately. After the final build and each revision, the model checks the brief, page count, warnings, layout geometry and field placement on every page, inspecting only the first page visually when a preview is available. If it finds a defect, it corrects the source, rebuilds and checks again. Each stage checks the previous result and sends complete source with the generated assets it uses. A failed stage gets one retry before the model reports what remains unfinished. Revisions start from the existing PDF and change only the relevant stages. Copilot leaves sequencing to the model, so timing and adherence depend on the provider. Each reply may run a limited number of builds (`BUILD_BUDGET` in `src/lib/tools/tool_output.ts`), status polls excluded, and the prompt states that budget. Copilot refuses a build past it and asks the model to end the reply by saying what the last PDF contains and what remains unfinished. Chat keeps showing the last PDF's outcome. The four localized examples include specific composition and field requirements. The prompt pairs vector artwork with SimplePDF shader recipes for sea-glass waves, a layered skyline, a halftone receipt and a seasonal panorama. For illustrated calendars it suggests seasonal artwork and sizes the grid to accommodate six-week months. For fillable documents it requests native PDF controls with distinct names for independent fields and stacked editable rows across larger writing areas.

For repeated layouts, Create can use the optional `lint-region` helper in `build_pdf.troubleshooting`. The current build’s feedback can identify a marked region by its source line, column and layout instance. For low contrast, the provider receives both solid colors, their ratio, the minimum and one suggested replacement with its resulting ratio. Copilot asks the model to review shared colors before editing the source. A skipped contrast check may include an example box on its first page. All listed pages still need verification.

Copilot sends the latest successful build’s layout report once per request, including separate locations for repeated issues. Later turns resend the conversation with the current report. BYOK forwards the full report the editor returned. On the hosted route, if the request exceeds 256 KiB, Copilot removes the preview first. It then keeps as many whole findings as fit in priority order, adding removed findings to `omittedFindingCount`. If even the summary cannot fit, missing feedback means unchecked. The editor and local chat keep the full result. In Create, a request to DeepSeek carries the complete source of the visible PDF's build and of any attempt after it, or of every attempt before a first PDF; earlier builds keep a short marker in place of their source and assets, and a shortened error. The other providers receive every build's source. Create sends DeepSeek only the latest step's reasoning and Claude none; the other providers get all of it that their AI SDK adapter forwards. A conversation that exceeds the limit on its own can still fail.

Each entry gets its own tool set and system prompt, picked from the validated form id by whoever runs the model (the chat route for the hosted demo, the browser on BYOK; `src/lib/tools/definitions.ts`, `src/server/tools.ts`): the forms get the field and page tools above and the form-filling prompt; the **Create a PDF** entry of the form picker (`?form=create`) gets `buildPdf`, `getDocumentation`, `goTo` and the finalisation tool, and a prompt to design, build, review and rebuild. `buildPdf` builds in an empty editor, which that entry opens with the chat ready, and revises its own generated PDF until someone edits it (`conflict:editor_modified`); a loaded document answers `conflict:unmanaged_document`. The editor's preview is re-encoded in the browser (WebP, or JPEG where the browser cannot encode WebP) and sent only to a provider that reads tool-result images (Anthropic, OpenAI, Google, DeepSeek Flash), only the latest one, and on the demo key only when the request stays within the chat route's size cap; otherwise the model reads `image: "omitted"` and never the data URL.

Tool input + output schemas + the bridge that posts these events into the iframe live in the [`@simplepdf/embed`](../embed) package (generated from the editor contract); copilot's tool catalogue + middleware live in `src/lib/tools/` (`definitions.ts`, `middleware.ts`, `tool_output.ts` for what the model reads back). System prompt: `src/server/tools.ts`. Public iframe contract these tools exercise: [`documentation/IFRAME.md`](../documentation/IFRAME.md).

## Common fork points

| File | What lives there |
|------|------------------|
| `src/server/tools.ts` | System prompt + tool registry |
| `src/server/language_model.ts` | AI provider wiring |
| `src/components/chat/chat_pane.tsx` | Chat UI + streaming + tool routing |
| `src/lib/byok/` | Browser-direct provider plumbing (delete if you don't need BYOK) |
| `src/locales/` | 23 locale files (en / fr / de / es / it / pt / nl / …) |
| `src/lib/demo/forms.ts` | Sample-form catalogue (replace with your own) |
| `src/routes/__root.tsx` | `<head>` (title, meta, favicon) |

## Privacy by design

The architecture is deliberate:

- **PDF files stay in the browser while they are edited.** SimplePDF processes PDFs client-side. The iframe never uploads the file bytes to SimplePDF while they are edited; on submission they go to your storage when Bring Your Own Storage is configured (below). What the model works with (chat messages, the field values and text it reads from the document, and a created PDF's Typst source, layout findings with page numbers and measured geometry and, when the provider reads images and the request fits its size limit, first-page preview) is part of the chat traffic below.
- **Chat traffic flows through your server.** You control the provider, the keys, the logs, and any RAG / internal data layered in. A visitor who brings their own key chats browser-direct with their provider instead (below).
- **With Bring Your Own Storage, submission is direct to your storage.** With [Bring Your Own Storage](https://simplepdf.com/pricing) configured (S3, Azure Blob Storage, or SharePoint), completed PDFs upload from the browser to your storage, never to SimplePDF servers. Without it, submissions are stored in SimplePDF-managed storage.
- **Voice input is a separate, opt-in egress.** Dictation sends the recorded audio clip out of the browser, unlike PDF bytes, dictated audio (which can contain PII/PHI) leaves the device. Two routes, each disclosed before recording: the **demo** route uploads to SimplePDF's server and on to OpenAI (the server keeps no audio and logs no transcript text, only an IP hash, byte size, and elapsed time); the **BYOK** route sends audio **directly to the user's chosen provider, never to SimplePDF** (SimplePDF makes no retention claim for user-selected providers, that's the provider's policy). Audio is sent only when the visitor confirms the recording (✓), never automatically, including at the 2-minute limit.

### Using the demo account

What's actually running when you open <https://copilot.simplepdf.com> or `npm run dev` against the demo's shared `companyIdentifier`:

<!-- Column invariants (alignment is manual): Browser outer wall at col 37; brand box 21 chars wide with the down-arrow at col 17; demo server box 32 chars wide; Hosted AI box 21 chars wide; SimplePDF server bottom box 27 chars wide. Renaming a label or padding a cell requires re-balancing connector dashes / inner padding. -->

```
  ┌──────────── Browser ────────────┐       ┌── SimplePDF Copilot server ──┐       ┌── Hosted AI ──────┐
  │                                 │       │                              │       │                   │
  │   ┌───────────────────┐   chat  │       │  LLM proxy                   │       │                   │
  │   │ SimplePDF Copilot │ ────────┼─────► │  (or BYOK direct)            │ ────► │     Demo LLM      │
  │   └─────────┬─────────┘         │       │                              │       │                   │
  │             │                   │       └──────────────────────────────┘       └───────────────────┘
  │             │                   │
  │             │ ⇅ postMessage     │
  │             │   (client-side    │       ┌─── SimplePDF server ────┐
  │             │    tool calls)    │       │                         │
  │             ▼                   │       │                         │
  │   ┌───────────────────────┐     │       │  Telemetry and metadata │
  │   │                       │ ────┼─────► │           only          │
  │   │   SimplePDF editor    │     │       │                         │
  │   │       (iframe)        │     │       │                         │
  │   │                       │     │       └─────────────────────────┘
  │   └───────────────────────┘     │
  │                                 │
  └─────────────────────────────────┘
```

The PDF file stays in the browser (the demo downloads it, it never submits it); the chat sidebar drives the editor iframe through `postMessage`. What the model works with (chat messages, the field values and text it reads from the document, and for a PDF Copilot creates its Typst source, layout findings with page numbers and measured geometry and, when the provider reads images (Anthropic, OpenAI, Google, DeepSeek Flash) and, on the hosted route, the request fits its size limit, first-page preview) flows through the SimplePDF Copilot server to a hosted AI provider, or browser-direct when you bring your own API key. The SimplePDF editor server is separate: it records only telemetry and metadata; no webhooks, no document storage, no document content.

### Using your own SimplePDF account

What you ship when you fork this repo onto your own [Pro](https://simplepdf.com/pricing) account: your server, your AI stack, your storage (with Bring Your Own Storage configured), optional webhooks back to your backend.

<!-- Column invariants (alignment is manual): Browser outer wall at col 37; brand box 21 chars wide with the down-arrow at col 17; "Your server" box 19 chars wide; "Your AI stack" box 21 chars wide; "SimplePDF server" box 26 chars wide; "Your storage (BYOS)" box 42 chars wide. Renaming a label or padding a cell requires re-balancing connector dashes / inner padding. -->

```
  ┌──────────── Browser ────────────┐       ┌── Your server ──┐       ┌── Your AI stack ──┐
  │                                 │       │                 │       │                   │
  │   ┌───────────────────┐   chat  │       │   LLM proxy     │       │  Provider + keys  │
  │   │ SimplePDF Copilot │ ────────┼─────► │   (streaming)   │ ────► │  RAG + data       │
  │   └─────────┬─────────┘         │       │                 │       │                   │
  │             │                   │       └─┬───────────────┘       └───────────────────┘
  │             │                   │         ▲
  │             │ ⇅ postMessage     │         │ webhook (optional)
  │             │   (client-side    │         │
  │             │    tool calls)    │         │
  │             ▼                   │       ┌─┴─ SimplePDF server ───┐
  │   ┌───────────────────────┐     │       │                        │
  │   │                       │     │       │  Telemetry + metadata  │
  │   │                       │ ────┼─────► │   pre-signed URLs      │
  │   │                       │     │       │   never sees the doc   │
  │   │   SimplePDF editor    │     │       └────────────────────────┘
  │   │       (iframe)        │     │
  │   │                       │     │
  │   │                       │     │       ┌────────── Your storage (BYOS) ─────────┐
  │   │                       │ ════┼══════►│                                        │
  │   └───────────────────────┘     │       │  S3 / Azure Blob Storage / SharePoint  │
  │                                 │       │  direct upload                         │
  └─────────────────────────────────┘       └────────────────────────────────────────┘
```

Chat messages traverse your server, your AI stack, your logs (or go browser-direct to the provider when a visitor brings their own key). With Bring Your Own Storage configured, completed PDFs go straight from the browser to your storage and the SimplePDF server only sees pre-signed upload URLs and submission metadata, never the PDF or its field values, except one opt-in, off by default: when an owner marks a field as the submission name, that field's value is stored by SimplePDF to label the submission. An optional webhook notifies your server when a submission lands. Without Bring Your Own Storage, submissions are stored in SimplePDF-managed storage.

## Scripts

| Script | Purpose |
|--------|---------|
| `npm run dev` | Start the dev server |
| `npm run build` | Production build (Nitro `node-server` preset) |
| `npm start` | Run the production build |
| `npm run preview` | Preview the production build via Vite |
| `npm test` | Run Vitest unit tests |
| `npm run check` | Biome format + lint |

## License

MIT. See [LICENSE](./LICENSE). Use it, fork it, ship it inside your product.

The MIT license covers this code. The SimplePDF editor itself is a hosted service: running this app on your own domain requires a SimplePDF account with white-labelling and programmatic control. [See pricing →](https://simplepdf.com/pricing)
