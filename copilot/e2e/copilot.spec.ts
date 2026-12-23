import { expect, type Locator, type Page, test } from '@playwright/test'
import type { DB_NAME, DB_VERSION } from '../src/lib/byok/key_vault'
import { getFormsForLocale } from '../src/lib/demo/forms'
import { MAX_IMAGES } from '../src/lib/tools/build_images'

const origin = 'http://localhost:3001'
const probeUrl = `${origin}/v1/chat/completions`
test.use({
  viewport: { width: 390, height: 844 },
  // A fake microphone, so the voice journeys record without hardware or a permission prompt.
  launchOptions: {
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
  permissions: ['clipboard-read', 'clipboard-write'],
})

// The PDF actions stay hidden on Chat, and while disabled on a phone, so the queries include hidden elements.
const pdfAction = (page: Page, name: string): Locator =>
  page.getByRole('button', { name, exact: true, includeHidden: true })

test.beforeEach(async ({ page }) => {
  await page.goto(`${origin}/?form=create&lang=en`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'Add images' })).toBeEnabled()
})

test('pasting before a word keeps a failed link out of the draft until explicitly restored', async ({
  page,
}) => {
  const draft = page.getByRole('textbox')
  const url = `${origin}/?form=create&lang=en`
  await draft.fill('Design a poster')
  await draft.press('Home')
  await page.evaluate((link) => navigator.clipboard.writeText(link), url)
  await draft.press('ControlOrMeta+v')
  const send = page.getByRole('button', { name: 'Send', exact: true })
  const keep = page.getByRole('button', { name: 'Keep link as text' })
  await expect(keep).toBeVisible()
  await expect(draft).toHaveValue('Design a poster')
  await draft.press('End')
  await draft.press('!')
  await expect(send).toBeDisabled()
  await keep.click()
  await expect(draft).toHaveValue(`Design a poster!\n${url}`)
  await expect(send).toBeEnabled()
})

test('a Create draft survives language changes and stays out of Fill', async ({ page }) => {
  const draft = page.locator('#chat textarea')
  await draft.fill('Design a poster')
  const picture = await page.getByRole('button', { name: 'Add images' }).screenshot()
  const choice = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Add images' }).click()
  await (await choice).setFiles({ name: 'icon.jpg', mimeType: 'image/jpeg', buffer: picture })
  const thumbnail = page.locator('form img')
  await expect(thumbnail).toBeVisible()
  await expect(page.getByRole('button', { name: 'Patient intake form' })).toBeDisabled()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Settings').click()
  const settings = page.locator('#settings')
  await expect(settings.getByRole('button', { name: 'Create', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await settings.getByRole('button', { name: 'Fill', exact: true }).click()
  await expect(button('Chat')).toHaveAttribute('aria-pressed', 'true')
  await expect(draft).toHaveValue('')
  await expect(thumbnail).toHaveCount(0)
  await button('Settings').click()
  await expect(settings.getByRole('button', { name: 'Fill', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await settings.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(button('Chat')).toHaveAttribute('aria-pressed', 'true')
  await expect(draft).toHaveValue('Design a poster')
  await expect(thumbnail).toHaveAttribute('src', /^data:image\/png;/)
  await button('Settings').click()
  await page.getByText('English', { exact: true }).click()
  await page.getByText('French').click()
  await expect(page).toHaveURL(/lang=fr/)
  await expect(draft).toHaveValue('Design a poster')
  await expect(thumbnail).toBeVisible()
})

test('Download saves the open PDF on the first click and leaves Share in place', async ({ page }) => {
  await page.goto(`${origin}/?form=w9&lang=en`)
  // The PDF tab renders before it handles taps: an enabled Download proves hydration and the loaded document.
  const download = pdfAction(page, 'Download')
  const share = page.getByRole('button', { name: 'Share', exact: true })
  await expect(download).toBeEnabled({ timeout: 30_000 })
  const pdfTab = page.getByRole('button', { name: 'PDF', exact: true })
  await pdfTab.click()
  await expect(pdfTab).toHaveAttribute('aria-pressed', 'true')
  await expect(download).toBeVisible()
  const position = await share.boundingBox()
  const actions = await download.boundingBox()
  const tabs = page.locator('.mobile-tabs')
  const drawer = await tabs.boundingBox()
  const firstTab = await tabs.getByRole('button').first().boundingBox()
  if (!drawer || !firstTab || !position || !actions) throw new Error('Missing PDF controls')
  const padding = firstTab.y - drawer.y
  expect(padding).toBeGreaterThan(0)
  expect(drawer.y - position.y - position.height).toBe(padding)
  expect(drawer.y - actions.y - actions.height).toBe(padding)
  const file = page.waitForEvent('download')
  await download.click()
  const saved = await file
  expect(await saved.failure()).toBeNull()
  expect(saved.suggestedFilename()).toMatch(/\.pdf$/i)
  await expect(download).toBeEnabled()
  expect(await share.boundingBox()).toEqual(position)
  await share.click()
  await expect(page.getByRole('dialog', { name: 'SimplePDF for Business' })).toBeVisible()
})

test('one excess file gives one visible warning and leaves valid pictures sendable', async ({ page }) => {
  const picker = page.getByRole('button', { name: 'Add images' })
  const picture = { name: 'icon.png', mimeType: 'image/png', buffer: await picker.screenshot() }
  const choice = page.waitForEvent('filechooser')
  await picker.click()
  await (await choice).setFiles(Array(MAX_IMAGES + 1).fill(picture))
  await expect(page.locator('form img')).toHaveCount(MAX_IMAGES)
  await expect(page.locator('form [role="alert"]')).toContainText('Image limit')
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled()
})

const englishForms = getFormsForLocale('en').forms

test('a linked document keeps the PDF tools off while a language switch reloads the editor', async ({
  page,
}) => {
  await page.goto(`${origin}/?url=${encodeURIComponent(englishForms.w9.pdfUrl)}&lang=en`)
  await expect(pdfAction(page, 'Download')).toBeEnabled({ timeout: 30_000 })
  const pdfTab = page.getByRole('button', { name: 'PDF', exact: true })
  await pdfTab.click()
  await expect(pdfTab).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByText('English', { exact: true }).click()
  await page.getByText('French').click()
  await expect(page).toHaveURL(/lang=fr/)
  await expect(pdfAction(page, 'Télécharger')).toBeDisabled()
  await expect(pdfAction(page, 'Télécharger')).toBeEnabled({ timeout: 30_000 })
  await expect(pdfTab).toHaveAttribute('aria-pressed', 'true')
})

test('a sample picked in the info modal replaces the linked document', async ({ page }) => {
  await page.goto(`${origin}/?url=${encodeURIComponent(englishForms.w4.pdfUrl)}&lang=en&show=info`)
  const samplePdf = page.waitForRequest(englishForms.i9.pdfUrl)
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /HR onboarding/ })
    .click()
  await samplePdf
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(/form=i9/)
  await expect(page).not.toHaveURL(/[?&]url=/)
  await expect(pdfAction(page, 'Download')).toBeEnabled({ timeout: 30_000 })
})

test('editing custom instructions during a key check cancels the check and keeps the edit', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('combobox', { name: 'Model' }).selectOption('custom')
  await page.locator('#custom-base-url').fill(`${origin}/v1`)
  await page.getByText('Advanced: custom instructions', { exact: true }).click()
  const apply = page.getByRole('button', { name: 'Use this AI', exact: true })
  const instructions = page.locator('#settings textarea')
  // A finished check's error is about the endpoint: an instructions edit keeps it.
  await apply.click()
  const endpointError = page.getByText(/Model not found on this server/)
  await expect(endpointError).toBeVisible()
  await instructions.fill('Answer briefly.')
  await page.getByText('Replace entirely', { exact: true }).click()
  await expect(endpointError).toBeVisible()
  const network = await page.context().newCDPSession(page)
  await network.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 20_000,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  // A running check would save the pre-edit draft: each edit (text, then mode) cancels it at once.
  for (const edit of [
    () => instructions.fill('Answer in short sentences.'),
    () => page.getByText('Append to default', { exact: true }).click(),
  ]) {
    const probe = page.waitForRequest(probeUrl)
    await apply.click()
    await probe
    const cancelled = page.waitForEvent('requestfailed', {
      predicate: (request) => request.url() === probeUrl,
      timeout: 3_000,
    })
    await edit()
    await cancelled
    await expect(apply).toBeEnabled()
  }
  await expect(instructions).toHaveValue('Answer in short sentences.')
  await expect(page.getByRole('radio', { name: /Append to default/ })).toBeChecked()
  await network.detach()
})

test('editing a custom destination clears the previous Chat and Speech keys', async ({ page }) => {
  const settings = page.getByRole('button', { name: 'Settings', exact: true })
  await settings.click()
  const select = page.getByRole('combobox', { name: 'Model' })
  await select.selectOption('custom')
  const key = page.locator('input[type=password]')
  await expect(key).toHaveCSS('font-size', '16px')
  await page.getByText('Advanced: custom instructions', { exact: true }).click()
  await expect(page.locator('#settings textarea')).toHaveCSS('font-size', '16px')
  await key.fill('temporary')
  await page.locator('#custom-base-url').fill('http://localhost:8001/v1')
  await expect(key).toHaveValue('')
  await page.getByRole('tab', { name: 'Speech-to-Text' }).click()
  await select.selectOption('custom')
  await page.locator('#stt-base-url').fill('http://localhost:8000/v1')
  await page.locator('#stt-model').fill('local')
  await key.fill('temporary')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await settings.click()
  await page.getByRole('tab', { name: 'Speech-to-Text' }).click()
  await expect(key).toHaveValue('temporary')
  await page.locator('#stt-base-url').fill('http://localhost:8001/v1')
  await expect(key).toHaveValue('')
  const forget = page.getByRole('button', { name: 'Forget configuration' })
  const save = page.getByRole('button', { name: 'Save', exact: true })
  const size = (button: typeof save) =>
    button.evaluate((element) => {
      const { width, height } = element.getBoundingClientRect()
      return [width, height]
    })
  expect(await size(forget)).toEqual(await size(save))
  // A slow Chat check must release its controls when forgetting Speech cancels it.
  const chat = page.getByRole('tab', { name: 'Chat', exact: true })
  await chat.click()
  await select.selectOption('custom')
  await page.locator('#custom-base-url').fill(`${origin}/v1`)
  const apply = page.getByRole('button', { name: 'Use this AI', exact: true })
  const network = await page.context().newCDPSession(page)
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  await network.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 5000,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })
  const probe = page.waitForRequest(probeUrl)
  await apply.click()
  await probe
  await page.getByRole('tab', { name: 'Speech-to-Text' }).click()
  await forget.click()
  await expect(settings).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('tab', { name: 'Speech-to-Text' })).toHaveAttribute('aria-selected', 'true')
  await expect(select).toHaveValue('')
  await expect(key).toHaveCount(0)
  await select.selectOption('custom')
  await expect(page.locator('#stt-base-url')).toHaveValue('')
  await network.detach()
  await chat.click()
  await expect(apply).toBeEnabled()
  await expect(page.locator('#custom-base-url')).toHaveValue(`${origin}/v1`)
  expect(errors).toEqual([])
  await page.getByRole('tab', { name: 'Speech-to-Text' }).click()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(select).toHaveValue('')
})

test('desktop picks a provider then a model from cards, focusing the first input', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  const dialog = page.getByRole('dialog', { name: 'Use your own AI' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('combobox')).toHaveCount(0)
  const providers = dialog.getByRole('group', {
    name: 'Pick a provider and enter your credentials to chat through it.',
  })
  const tabBarTop = async (): Promise<number | undefined> =>
    (await dialog.getByRole('tablist').boundingBox())?.y
  const tabBarStart = await tabBarTop()
  // One tab stop per card group; the arrow keys move focus without picking.
  const openai = providers.getByRole('button', { name: 'OpenAI', exact: true })
  const anthropic = providers.getByRole('button', { name: 'Anthropic', exact: true })
  await dialog.getByRole('tab', { name: 'Chat', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(openai).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(providers.locator(':focus')).toHaveCount(0)
  await page.keyboard.press('Shift+Tab')
  await expect(openai).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(anthropic).toBeFocused()
  await expect(anthropic).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(anthropic).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(anthropic).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(providers.getByRole('button', { name: 'Google Gemini', exact: true })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(anthropic).toBeFocused()
  await page.keyboard.press('Space')
  await expect(anthropic).toHaveAttribute('aria-pressed', 'true')
  await expect(openai).toHaveAttribute('aria-pressed', 'false')
  await expect(providers.locator('button[tabindex="0"]')).toHaveAccessibleName('Anthropic')
  expect(await tabBarTop()).toBe(tabBarStart)
  // A provider without a model shows nothing to fill in, on desktop or after rotating to a phone.
  const expectNothingToFillIn = async (): Promise<void> => {
    await expect(page.getByRole('button', { name: /^Advanced/ })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: /API key/ })).toHaveCount(0)
    await expect(page.getByText('Encrypted in this browser')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Use this AI' })).toHaveCount(0)
  }
  await expectNothingToFillIn()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('combobox', { name: 'Model' })).toHaveCount(1)
  await expect(page.getByRole('combobox', { name: 'Model' })).toHaveValue('')
  await expectNothingToFillIn()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(anthropic).toHaveAttribute('aria-pressed', 'true')
  const models = dialog.getByRole('group', { name: 'Model' })
  const haiku = models.getByRole('button', { name: /^Claude Haiku 5\.5/ })
  const sonnet = models.getByRole('button', { name: 'Claude Sonnet 5.5' })
  await dialog.getByRole('tab', { name: 'Chat', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(anthropic).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(haiku).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(sonnet).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(sonnet).toHaveAttribute('aria-pressed', 'true')
  await expect(haiku).toHaveAttribute('aria-pressed', 'false')
  const anthropicKey = dialog.getByRole('textbox', { name: 'Paste your Anthropic API key' })
  await expect(anthropicKey).toBeFocused()
  await expect(anthropicKey).toBeInViewport({ ratio: 1 })
  await expect(dialog.getByRole('button', { name: 'Use this AI' })).toBeInViewport({ ratio: 1 })
  await anthropicKey.fill('sk-ant-draft')
  // Choosing what is already chosen keeps the draft.
  await sonnet.click()
  await anthropic.click()
  await expect(sonnet).toHaveAttribute('aria-pressed', 'true')
  await expect(anthropicKey).toHaveValue('sk-ant-draft')
  const azure = providers.getByRole('button', { name: /^Azure OpenAI/ })
  await azure.click()
  await expect(azure).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(azure).toBeFocused()
  await expect(dialog.getByRole('link', { name: 'Register your interest →' })).toBeVisible()
  await providers.getByRole('button', { name: /^Custom endpoint/ }).click()
  await expect(dialog.locator('#custom-base-url')).toBeFocused()
  await expect(dialog.locator('#custom-base-url')).toBeInViewport({ ratio: 1 })
  await expect(dialog.getByRole('button', { name: 'Use this AI' })).toBeInViewport({ ratio: 1 })
  await dialog.getByRole('tab', { name: 'Speech-to-Text' }).click()
  expect(await tabBarTop()).toBe(tabBarStart)
  await dialog.getByRole('button', { name: 'OpenAI', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'GPT-Transcribe' })).toHaveAttribute('aria-pressed', 'true')
  const openaiKey = dialog.getByRole('textbox', { name: 'Paste your OpenAI API key' })
  await expect(openaiKey).toBeFocused()
  await openaiKey.fill('sk-stt-draft')
  await dialog.getByRole('button', { name: 'GPT-Transcribe' }).click()
  await expect(openaiKey).toHaveValue('sk-stt-draft')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('textbox', { name: 'Paste your OpenAI API key' })).toHaveValue('sk-stt-draft')
})

test('desktop brings the models of a picked provider into view on a short screen', async ({ page }) => {
  await page.goto('http://localhost:3001/?form=create&lang=de&show=model')
  await page.setViewportSize({ width: 1280, height: 640 })
  const dialog = page.getByRole('dialog')
  const anthropic = dialog.getByRole('button', { name: 'Anthropic', exact: true })
  await anthropic.click()
  await expect(dialog.getByRole('button', { name: /^Claude Haiku 5\.5/ })).toBeInViewport({ ratio: 1 })
  await expect(anthropic).toBeFocused()
  await expect(anthropic).toBeInViewport({ ratio: 1 })
})

test('desktop shows why a custom endpoint was refused, even on a short screen', async ({ page }) => {
  await page.route('http://localhost:8000/**', (route) => route.fulfill({ status: 401, json: {} }))
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 640 })
  const dialog = page.getByRole('dialog', { name: 'Use your own AI' })
  await dialog.getByRole('button', { name: /^Custom endpoint/ }).click()
  await dialog.locator('#custom-base-url').fill('http://localhost:8000/v1')
  await dialog.locator('#custom-model-name').fill('local')
  await dialog.locator('#custom-api-key').fill('wrong')
  await dialog.getByRole('button', { name: 'Use this AI' }).click()
  await expect(
    dialog.getByText(
      'The server rejected the API key. Check the key, or leave it blank for local setups that do not enforce auth.',
    ),
  ).toBeInViewport({ ratio: 1 })
})

test('desktop shows a failed save beside the button that caused it', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 640 })
  const dialog = page.getByRole('dialog', { name: 'Use your own AI' })
  await dialog.getByRole('tab', { name: 'Speech-to-Text' }).click()
  await dialog.getByRole('button', { name: /^Custom endpoint/ }).click()
  await page.locator('#stt-base-url').fill('http://localhost:8000/v1')
  await page.locator('#stt-model').fill('local')
  await dialog.getByRole('textbox', { name: /API key/ }).fill('temporary')
  // A newer Copilot in another tab has upgraded the vault, so this one cannot open it.
  await page.evaluate(
    ({ name, version }) =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open(name, version)
        request.onsuccess = () => {
          request.result.close()
          resolve()
        }
      }),
    { name: 'form-copilot-vault' satisfies typeof DB_NAME, version: (1 satisfies typeof DB_VERSION) + 1 },
  )
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeInViewport({ ratio: 1 })
})

test('pasting several pictures keeps each address private to its host', async ({ page }) => {
  const draft = page.getByRole('textbox')
  const urls = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].map(
    (name) => `${origin}/${name}.png?sig=${name}!`,
  )
  urls.push(`${origin}/content?sig=private`, `${origin}/logo.png?sig=token`, `${origin}/badge.png?sig=secret`)
  urls.push(`${origin}/one-more?sig=last`)
  urls.push(`${origin}/photo-1695189624637?q=80&w=1374&auto=format&fit=crop&sig=only%3D`)
  urls.push(`${origin}/one.png?sig=one`, `${origin}/two.png?sig=two`)
  urls.push(`${origin}/plain?sig=plain`, `${origin}/unused.png?sig=private`)
  urls.push(`${origin}/content?sig=signed%3D&auto=format`, `${origin}/footer`)
  urls.push(`${origin}/content?sig=another%3D&auto=format`)
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('sig=') || request.url().endsWith('/footer')) requests.push(request.url())
  })
  const clipboard = `![A](${urls[0]})![B](${urls[1]}) ![C](<${urls[2]}>) ![D](${urls[3]} "Title") ${urls[4]},${urls[5]}
|${urls[6]}|${urls[7]}|
[![Logo][brand]](${urls[8]})
[logo](${urls[9]})[badge](${urls[10]})
[![Badge](${urls[10]})][badge-link]
[![Logo](${urls[8]}) Click here](${urls[8]})
[![A](${urls[0]}) **![B](${urls[11]})**](${origin}/wrapper.png)

Use this for the cover (${urls[12]}). Put these inside: (${urls[13]}),(${urls[14]})
${urls[15]}
Print ${origin}/terms on the footer.
[Read more](${origin}/info?text=link)

[badge-link]: ${urls[10]}
[brand]: ${urls[8]}
[more]: ${origin}/read
[unused]: ${urls[16]}

Use ${urls[17]}, then add a title.
Put ${urls[18]} in the footer.
${urls[18]}
${origin}/ordinary ![Image](${urls[0]})
Can you use ${urls[19]}?`
  await page.evaluate((text) => navigator.clipboard.writeText(text), clipboard)
  await draft.press('ControlOrMeta+v')
  await expect.poll(() => requests).toEqual(urls)
  await expect(draft).not.toHaveValue(/sig=|!\[Logo\]/)
  await expect(draft).toHaveValue(/\[more\]/)
  await expect(draft).toHaveValue(/Use this for the cover \(\)\. Put these inside/)
  await expect(draft).toHaveValue(/text=link/)
  await expect(draft).toHaveValue(/terms on the footer/)
  await expect(draft).toHaveValue(/Use , then add a title/)
  await expect(draft).toHaveValue(/footer in the footer/)
  await expect(draft).toHaveValue(/ordinary /)
  await expect(draft).toHaveValue(/Can you use \?/)
  await expect(draft).toHaveValue(/logo.*badge/)
  await expect(draft).toHaveValue(/Click here/)
  await expect(page.getByRole('button', { name: 'Keep link as text' })).toHaveCount(urls.length)
})

test.describe('on desktop', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('the language picker marks the current language, closes on an outside click and picks the highlighted match with Enter', async ({
    page,
  }) => {
    await page.goto(`${origin}/?form=w9&lang=en`)
    const welcome = page.getByRole('dialog', { name: 'SimplePDF Copilot' })
    await expect(async () => {
      await page.getByRole('button', { name: 'Close welcome' }).click()
      await expect(welcome).toBeHidden({ timeout: 500 })
    }).toPass()
    const trigger = page.getByRole('button', { name: /^Language/ })
    const search = page.getByPlaceholder('Search languages…')
    await trigger.click()
    await expect(search).toBeFocused()
    await expect(page.getByRole('button', { name: /^English.*✓$/ })).toBeVisible()
    await page.locator('#chat').getByRole('heading', { name: 'SimplePDF Copilot' }).click()
    await expect(search).toBeHidden()
    await trigger.click()
    await expect(search).toHaveValue('')
    await search.fill('fre')
    await search.press('Enter')
    await expect(page).toHaveURL(/lang=fr/)
    await expect(search).toBeHidden()
  })
})

test.describe('voice input at the recording limit', () => {
  test.use({ permissions: ['microphone'] })

  // copilot/README.md: audio is sent only when the visitor confirms the recording, never automatically.
  test('stops at the limit and sends nothing until the visitor confirms', async ({ page }) => {
    await page.clock.install()
    await page.goto(`${origin}/?form=w9&lang=en`)
    const transcriptions: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/api/transcribe')) transcriptions.push(request.url())
    })
    // The live region repeats the label for screen readers: the journey asserts the visible one.
    const limitReached = page
      .getByText('Recording limit reached', { exact: true })
      .and(page.locator(':not([aria-live])'))
    const recordToLimit = async (): Promise<void> => {
      await page.getByRole('button', { name: 'Record a voice message' }).click()
      await expect(page.getByRole('button', { name: 'Stop recording' })).toBeEnabled()
      await page.clock.runFor('01:59')
      await expect(page.getByRole('button', { name: 'Stop recording' })).toBeEnabled()
      await page.clock.runFor('00:02')
      await expect(limitReached).toBeVisible()
      await expect(page.getByRole('img', { name: 'Microphone input level' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Send recording' })).toBeEnabled()
      await expect(page.getByRole('button', { name: 'Discard recording' })).toBeEnabled()
      await page.clock.runFor('00:10')
    }
    await recordToLimit()
    await page.getByRole('button', { name: 'Discard recording' }).click()
    await expect(page.getByRole('button', { name: 'Record a voice message' })).toBeVisible()
    expect(transcriptions).toEqual([])
    await recordToLimit()
    expect(transcriptions).toEqual([])
    await page.getByRole('button', { name: 'Send recording' }).click()
    await expect.poll(() => transcriptions).toHaveLength(1)
    // The placeholder key makes the demo transcription fail: the composer comes back usable with the error.
    await expect(
      page.getByText('Voice transcription is temporarily unavailable. Please try again.'),
    ).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Ask SimplePDF Copilot' })).toBeEditable()
    expect(transcriptions).toHaveLength(1)
  })
})
