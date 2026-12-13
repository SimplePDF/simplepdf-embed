import type { BuildPdfInput } from '@simplepdf/embed'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { SKIP, visit } from 'unist-util-visit'
import type { ToolInput } from './middleware'

type Asset = NonNullable<Extract<BuildPdfInput, { action: 'build' }>['assets']>[number]
export type LocalImage = Extract<Asset, { dataUrl: string }> & {
  width: number
  height: number
  bytes: number
}
type DecodedImage = Omit<LocalImage, 'path'>
export type Attachment = { id: string } & (
  | { source: File | string }
  | { image: DecodedImage }
  | { failedUrl: string | null }
)

// Recognize links only in the clipboard selection. A subsequent edit can
// never turn a pending or failed image back into outbound prompt text.
export const pastedImages = (text: string) => {
  const urls = new Set<string>()
  // Keep the pasted order. A Markdown destination can contain balanced
  // parentheses, a title or a signed query beside another image.
  const looksLikeImage = (url: string) =>
    /^https?:\/\/images\.unsplash\.com\/photo-/i.test(url) ||
    /\.(?:png|jpe?g|gif|webp|svg|avif|bmp|heic)$/i.test(url.split(/[?#]/, 1)[0]) ||
    /[?&](?:auto=format|(?:fm|format)=(?:png|jpe?g|gif|webp|avif))(?:[&#]|$)/i.test(url)
  // Plain links inside sentences can be text destined for the PDF.
  let offset = 0
  const plainText = (part: string) =>
    part
      .split('\n')
      .map((line, index, lines) => {
        // Markdown spans split a line into fragments. Only the original
        // line can qualify as a standalone URL.
        const wholeLine =
          (index > 0 || offset === 0) && (index < lines.length - 1 || offset + part.length === text.length)
        const trimmed = line.trim()
        return line.replace(
          /https?:\/\/[^\s|<>"`、，。；！？]+?(?=[,;][(['"]?https?:\/\/|[\s|<>"`、，。；！？]|$)/gi,
          (raw: string, start: number) => {
            // A standalone address may be signed. Keep its exact bytes.
            if (wholeLine && trimmed === raw) {
              urls.add(raw)
              return ''
            }
            const opening = line[start - 1]
            const unpunctuated = raw.replace(/[.,!?;:。，！？]+$/, '')
            const wrapped =
              (opening === '(' && unpunctuated.endsWith(')')) ||
              (opening === '[' && unpunctuated.endsWith(']')) ||
              (opening === "'" && unpunctuated.endsWith("'"))
            let url = wrapped
              ? unpunctuated.slice(0, -1)
              : /[?#]/.test(raw)
                ? raw.replace(/[.,;:]+$/, '')
                : raw
                    .replace(/[.,!?;:'\]}。，！？]+$/, '')
                    .replace(/\)$/, (end) => (raw.includes('(') ? end : ''))
            if (!looksLikeImage(url)) {
              if (!looksLikeImage(unpunctuated)) return raw
              url = unpunctuated
            }
            urls.add(url)
            return raw.slice(url.length)
          },
        )
      })
      .join('\n')
  const spans: { start: number; end: number; label: string; images: string[] }[] = []
  if (text.includes('[') && /https?:\/\//i.test(text)) {
    const tree = fromMarkdown(text)
    const referenced = new Set<string>()
    const definitions = new Map<string, string>()
    visit(tree, 'definition', ({ identifier, url }) => {
      if (!definitions.has(identifier)) definitions.set(identifier, url)
    })
    visit(tree, (node) => {
      if (
        node.type !== 'link' &&
        node.type !== 'linkReference' &&
        node.type !== 'image' &&
        node.type !== 'imageReference'
      )
        return
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start === undefined || end === undefined) return
      // A linked group of pictures and captions is a single Markdown span.
      // Keep its text, collect all pictures, and leave the wrapper URL out.
      const images: string[] = []
      const destination = 'url' in node ? node.url : definitions.get(node.identifier)
      let label = ''
      visit(node, (child) => {
        if (child.type === 'text' && child.value !== destination) label += child.value
        if (child.type !== 'image' && child.type !== 'imageReference') return
        const url = child.type === 'image' ? child.url : definitions.get(child.identifier)
        if (!url || !/^https?:\/\//i.test(url)) return
        images.push(url)
        if (child.type === 'imageReference') referenced.add(child.identifier)
      })
      if (!images.length && destination && /^https?:\/\//i.test(destination) && looksLikeImage(destination))
        images.push(destination)
      if (!images.length) return
      if (node.type === 'linkReference') referenced.add(node.identifier)
      spans.push({ start, end, label, images })
      return SKIP
    })
    visit(tree, 'definition', ({ identifier, position }) => {
      const start = position?.start.offset
      const end = position?.end.offset
      if (referenced.has(identifier) && start !== undefined && end !== undefined)
        spans.push({ start, end, label: '', images: [] })
    })
  }
  let draft = ''
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    draft += plainText(text.slice(offset, span.start)) + span.label
    for (const url of span.images) urls.add(url)
    offset = span.end
  }
  draft += plainText(text.slice(offset))
  return { draft, urls: [...urls] }
}

export const blobToDataUrl = (blob: Blob): Promise<string | null> =>
  new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(blob)
  })

// Match the iframe's per-image and aggregate limits before keeping bytes in chat.
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024
export const MAX_IMAGES = 20

const fetchImage = async (url: string, signal: AbortSignal): Promise<Blob | null> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const remote = new URL(url)
    if (remote.username || remote.password) return null
    const response = await fetch(remote, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([controller.signal, signal]),
    })
    const type = response.headers.get('content-type')?.split(';')[0]?.toLowerCase()
    if (
      !response.ok ||
      !response.body ||
      !type?.startsWith('image/') ||
      Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES
    )
      return null
    const reader = response.body.getReader()
    const chunks: BlobPart[] = []
    let bytes = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_IMAGE_BYTES) return null
      chunks.push(value)
    }
    return new Blob(chunks, { type })
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}

export const loadImage = async (source: File | string, signal: AbortSignal): Promise<DecodedImage | null> => {
  try {
    const blob = typeof source === 'string' ? await fetchImage(source, signal) : source
    if (!blob || !blob.type.startsWith('image/') || blob.size > MAX_IMAGE_BYTES) return null
    const image = new Image()
    const url = URL.createObjectURL(blob)
    try {
      // Read dimensions before asking for full raster decoding. Only one
      // image is admitted at a time, even across consecutive paste events.
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = reject
        image.src = url
      })
      const { naturalWidth: width, naturalHeight: height } = image
      if (signal.aborted || !width || !height || width * height > 25_000_000) return null
      await image.decode()
      if (signal.aborted) return null
      // Browsers sniff a renamed file but the editor requires a matching MIME.
      const header = new Uint8Array(await blob.slice(0, 8).arrayBuffer())
      const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => header[i] === byte)
      const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255
      let asset: Blob
      if (png || jpeg) {
        asset = blob.slice(0, blob.size, png ? 'image/png' : 'image/jpeg')
      } else {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) return null
        context.drawImage(image, 0, 0)
        const converted = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve))
        if (!converted || converted.size > MAX_IMAGE_BYTES) return null
        asset = converted
      }
      const dataUrl = await blobToDataUrl(asset)
      if (!dataUrl) return null
      return { width, height, bytes: asset.size, dataUrl }
    } finally {
      URL.revokeObjectURL(url)
    }
  } catch {
    return null
  }
}

export const imageReference = (image: LocalImage) => `[Image: ${image.path} (${image.width}×${image.height})]`

// Bind at the editor boundary only. The AI SDK retains the unmodified call
// in history, so a revision never sends the original image as prompt text.
export const bindImages = (input: ToolInput, images: LocalImage[]): ToolInput => {
  if (input.action !== 'build' || typeof input.code !== 'string') return input
  const code = input.code
  const provided = Array.isArray(input.assets) ? input.assets : []
  const textures = new Set(provided.flatMap((asset) => asset?.shader?.textures ?? []))
  const used = images.filter((image) => code.includes(image.path) || textures.has(image.path))
  if (!used.length) return input
  const paths = new Set(used.map((image) => image.path))
  const assets = provided.filter((asset) => !paths.has(asset?.path))
  return { ...input, assets: [...assets, ...used.map(({ path, dataUrl }) => ({ path, dataUrl }))] }
}
