import { monitoring, normalizeError } from '../monitoring'
import { readPreviewImage } from './tool_output'

const PREVIEW_QUALITY = 0.8

// Browsers without a WebP encoder (Safari) return a PNG from toDataURL: JPEG then.
const encodeCanvas = (canvas: HTMLCanvasElement): string => {
  const webp = canvas.toDataURL('image/webp', PREVIEW_QUALITY)
  if (webp.startsWith('data:image/webp;')) {
    return webp
  }
  return canvas.toDataURL('image/jpeg', PREVIEW_QUALITY)
}

const reencodeImage = async (pngDataUrl: string): Promise<string> => {
  const image = new Image()
  image.src = pngDataUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (context === null) {
    return pngDataUrl
  }
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0)
  const reencoded = encodeCanvas(canvas)
  return reencoded.length < pngDataUrl.length ? reencoded : pngDataUrl
}

// The editor's preview is a lossless PNG, megabytes on a full-page fill; a lossy
// re-encode keeps what the model needs to review the layout at a fraction of the
// request size. The PNG stays when it is already the smaller one, or when the
// browser cannot decode it.
export const reencodeBuildPreview = async (job: unknown): Promise<unknown> => {
  const preview = readPreviewImage(job)
  if (preview === null) {
    return job
  }
  try {
    return preview.withImage(await reencodeImage(preview.imageDataUrl))
  } catch (error) {
    monitoring.warn('chat.preview_reencode_failed', { detail: normalizeError(error) })
    return job
  }
}
