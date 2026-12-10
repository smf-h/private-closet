import imageCompression from 'browser-image-compression'
import type { Outfit, Photo } from './db'

export const MAX_BATCH = 12
export const MAX_FILE_BYTES = 40 * 1024 * 1024

export async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片尺寸无效。')
    return image
  } finally { URL.revokeObjectURL(url) }
}

async function toJpegIfHeic(file: File): Promise<File> {
  if (!/\.(heic|heif)$/i.test(file.name) && !/image\/hei[cf]/i.test(file.type)) return file
  // 优先使用 Safari 自带解码；其他浏览器按需加载本地打包的解码器。
  try {
    await loadImage(file)
    return new File([file], file.name, { type: 'image/heic' })
  } catch {
    const { default: heic2any } = await import('heic2any')
    const decoded = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 })
    const image = Array.isArray(decoded) ? decoded[0] : decoded
    if (!image) throw new Error('HEIC 中没有可读取的静态照片。')
    return new File([image], 'converted.jpg', { type: 'image/jpeg' })
  }
}

export async function preparePhoto(file: File): Promise<{ outfit: Outfit; photo: Photo }> {
  if (file.size === 0 || file.size > MAX_FILE_BYTES) throw new Error('请选择非空且不超过 40 MB 的照片。')
  if (!/image\/(jpeg|png|webp|heic|heif)/i.test(file.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
    throw new Error('支持 JPG、PNG、WebP 和 iPhone 的 HEIC / HEIF 静态照片。')
  }
  const input = await toJpegIfHeic(file)
  const compressed = await imageCompression(input, {
    maxSizeMB: 1.5, maxWidthOrHeight: 1920, initialQuality: 0.88,
    fileType: 'image/jpeg', useWebWorker: false, preserveExif: false,
  })
  // 此库在原文件更小时可能返回原文件，因此始终再输出一次画布，统一 JPEG 并去除 EXIF。
  const image = await loadImage(compressed)
  const imageBlob = await renderJpeg(image, 1920, 0.88)
  const thumbnail = await renderJpeg(image, 480, 0.76)
  const scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight))
  const id = crypto.randomUUID()
  const now = Date.now()
  return {
    outfit: { id, note: '', category: '未分类', kind: 'outfit', seasons: [], createdAt: now, updatedAt: now,
      width: Math.round(image.naturalWidth * scale), height: Math.round(image.naturalHeight * scale),
      bytes: imageBlob.size + thumbnail.size },
    photo: { id, image: await imageBlob.arrayBuffer(), thumbnail: await thumbnail.arrayBuffer() },
  }
}

function renderJpeg(image: HTMLImageElement, maxEdge: number, quality: number): Promise<Blob> {
  const ratio = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.naturalWidth * ratio)
  canvas.height = Math.round(image.naturalHeight * ratio)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法使用图片处理功能，请使用新版 Safari。')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    canvas.width = canvas.height = 1
    if (blob) resolve(blob)
    else reject(new Error('图片处理失败，请重新选择照片。'))
  }, 'image/jpeg', quality))
}
