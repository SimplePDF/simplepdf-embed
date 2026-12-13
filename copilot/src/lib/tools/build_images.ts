import type { BuildPdfInput } from '@simplepdf/embed'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { visit } from 'unist-util-visit'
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
  const hasImageExtension = (url: string) =>
    /\.(?:png|jpe?g|gif|webp|svg|avif|bmp|heic)$/i.test(url.split(/[?#]/, 1)[0])
  const plainText = (part: string) =>
    part.replace(/https?:\/\/[^\s|<>"`]+?(?=[,;](?:https?:\/\/)|[\s|<>"`]|$)/gi, (raw) => {
      const url = /[?#]/.test(raw)
        ? raw
        : raw.replace(/[.,!?;:'\]}。，！？]+$/, '').replace(/\)$/, (end) => (raw.includes('(') ? end : ''))
      if (text.trim() !== raw && !hasImageExtension(url)) return raw
      urls.add(url)
      return raw.slice(url.length)
    })
  let draft = ''
  let offset = 0
  if (text.includes('[') && /https?:\/\//i.test(text)) {
    const tree = fromMarkdown(text)
    const referenced = new Set<string>()
    const definitions = new Map<string, string>()
    visit(tree, (node, _, parent) => {
      if (node.type === 'definition' && !definitions.has(node.identifier))
        definitions.set(node.identifier, node.url)
      if (node.type === 'imageReference') referenced.add(node.identifier)
      if ((node.type === 'image' || node.type === 'imageReference') && parent?.type === 'linkReference')
        referenced.add(parent.identifier)
    })
    visit(tree, (node) => {
      if (
        node.type !== 'image' &&
        node.type !== 'imageReference' &&
        node.type !== 'link' &&
        node.type !== 'linkReference' &&
        node.type !== 'definition'
      )
        return
      const { position } = node
      if (
        position?.start.offset === undefined ||
        position.end.offset === undefined ||
        position.start.offset < offset
      )
        return
      const link = node.type === 'link' || node.type === 'linkReference'
      // The whole clickable thumbnail is one attachment. Its enclosing URL
      // can contain the same signature, so never leave an empty link behind.
      const child = link && node.children.length === 1 ? node.children[0] : null
      const thumbnail = child?.type === 'image' || child?.type === 'imageReference'
      const target = thumbnail ? child : node
      const url = 'url' in target ? target.url : definitions.get(target.identifier)
      if (!url || !/^https?:\/\//i.test(url)) return
      const definition = node.type === 'definition'
      if (definition && !referenced.has(node.identifier) && !hasImageExtension(url)) return
      if (link && !thumbnail && !hasImageExtension(url)) return
      draft += plainText(text.slice(offset, position.start.offset))
      if (link && !thumbnail) {
        for (const label of node.children) {
          if (label.type === 'text' && label.value !== url) draft += label.value
        }
      }
      if (!definition || !referenced.has(node.identifier)) urls.add(url)
      offset = position.end.offset
    })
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
