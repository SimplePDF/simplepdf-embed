import { monitoring, normalizeError } from '../monitoring'
import { readPreviewImage } from './tool_output'

const PREVIEW_QUALITY = 0.8

export const blobToDataUrl = (blob: Blob): Promise<string | null> =>
  new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(blob)
  })

// A browser without an encoder for the type (Safari has no WebP) hands back a
// PNG: null then, so the caller tries the next format.
const encodeCanvas = (canvas: HTMLCanvasElement, type: 'image/jpeg' | 'image/webp'): Promise<string | null> =>
  new Promise((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (blob === null || blob.type !== type) {
          resolve(null)
          return
        }
        void blobToDataUrl(blob).then(resolve)
      },
      type,
      PREVIEW_QUALITY,
    )
  })

const reencodeImage = async (imageDataUrl: string): Promise<string> => {
  const image = new Image()
  image.src = imageDataUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (context === null) {
    return imageDataUrl
  }
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0)
  const reencoded = (await encodeCanvas(canvas, 'image/webp')) ?? (await encodeCanvas(canvas, 'image/jpeg'))
  if (reencoded === null) {
    return imageDataUrl
  }
  return reencoded.length < imageDataUrl.length ? reencoded : imageDataUrl
}

// The editor's preview is a lossless PNG, megabytes on a full-page fill; a lossy
// re-encode keeps what the model needs to review the layout at a fraction of the
// request size. The original stays when it is already the smaller one, or when the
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
