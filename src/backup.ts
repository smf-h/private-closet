import { unzip, zip, strFromU8, strToU8, type Unzipped } from 'fflate'
import { z } from 'zod'
import { type ClosetDB, type Outfit, type Photo, type Season, SEASONS, markChanged, assertCapacity } from './db'
import { loadImage } from './images'

const MB = 1024 * 1024
export const MAX_BACKUP_BYTES = 300 * MB
const assetSchema = z.object({
  path: z.string(), bytes: z.number().int().positive().max(12 * MB),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()
const recordSchema = z.object({
  id: z.string().uuid(), note: z.string().max(4000),
  category: z.string().min(1).max(20).default('未分类'),
  createdAt: z.number().int().nonnegative().max(8640000000000000),
  updatedAt: z.number().int().nonnegative().max(8640000000000000),
  width: z.number().int().positive().max(1920), height: z.number().int().positive().max(1920),
  bytes: z.number().int().positive().max(24 * MB),
  image: assetSchema, thumbnail: assetSchema,
}).strict()
const currentRecordSchema = recordSchema.extend({
  kind: z.enum(['single', 'outfit']),
  seasons: z.array(z.enum(SEASONS)).max(4).refine(seasons => new Set(seasons).size === seasons.length),
})
const legacyRecordSchema = recordSchema.transform(record => ({ ...record, kind: 'outfit' as const, seasons: [] as Season[] }))
const manifestSchema = z.discriminatedUnion('version', [
  z.object({ format: z.literal('private-closet'), version: z.literal(1),
    exportedAt: z.string().datetime(), outfits: z.array(legacyRecordSchema).max(3000) }).strict(),
  z.object({ format: z.literal('private-closet'), version: z.literal(2),
    exportedAt: z.string().datetime(), outfits: z.array(currentRecordSchema).max(3000) }).strict(),
])
export type Manifest = z.infer<typeof manifestSchema>
export interface BackupContents { manifest: Manifest; items: { outfit: Outfit; photo: Photo }[] }
type Progress = (message: string) => void

async function hash(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function createBackup(database: ClosetDB, progress: Progress = () => {}) {
  const snapshot = await database.transaction('r', database.outfits, database.photos, database.settings, async () => ({
    outfits: await database.outfits.toArray(), photos: await database.photos.toArray(),
    revision: (await database.settings.get('revision'))?.value ?? '',
  }))
  if (snapshot.outfits.length > 3000) throw new Error('单个备份最多支持 3000 张穿搭。')
  if (snapshot.outfits.reduce((sum, item) => sum + item.bytes, 0) > 250 * MB) {
    throw new Error('衣橱超过单次备份的 250 MB 安全上限。请先保存现有照片，再分批整理后备份。')
  }
  const photos = new Map(snapshot.photos.map(photo => [photo.id, photo]))
  const files: Unzipped = {}
  const records: z.infer<typeof currentRecordSchema>[] = []
  for (const [index, outfit] of snapshot.outfits.entries()) {
    progress(`正在整理照片 ${index + 1} / ${snapshot.outfits.length}`)
    const photo = photos.get(outfit.id)
    if (!photo) throw new Error('本地照片缺失，无法生成完整备份。请保留本机数据并检查衣橱。')
    const image = new Uint8Array(photo.image)
    const thumbnail = new Uint8Array(photo.thumbnail)
    const imagePath = `photos/${outfit.id}.jpg`
    const thumbPath = `thumbnails/${outfit.id}.jpg`
    files[imagePath] = image
    files[thumbPath] = thumbnail
    records.push({ ...outfit,
      image: { path: imagePath, bytes: image.length, sha256: await hash(image) },
      thumbnail: { path: thumbPath, bytes: thumbnail.length, sha256: await hash(thumbnail) },
    })
  }
  const exportedAt = new Date().toISOString()
  const manifest: Manifest = { format: 'private-closet', version: 2, exportedAt, outfits: records }
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))
  progress('正在打包完整备份…')
  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    zip(files, { level: 0 }, (error, result) => error ? reject(error) : resolve(result))
  })
  const blob = new Blob([new Uint8Array(zipped)], { type: 'application/zip' })
  // 读取刚刚生成的文件并真实校验；校验失败则不提供下载。
  await readBackup(blob, progress)
  return { blob, exportedAt, count: records.length, revision: snapshot.revision }
}

function unpack(data: Uint8Array): Promise<Unzipped> {
  let totalBytes = 0
  let count = 0
  return new Promise((resolve, reject) => {
    unzip(data, { filter: entry => {
      count += 1
      totalBytes += entry.originalSize
      if (count > 6001 || totalBytes > 300 * MB || entry.originalSize > (entry.name === 'manifest.json' ? 48 : 12) * MB) {
        throw new Error('备份展开后过大，已停止读取。')
      }
      if (entry.name !== 'manifest.json' && !/^(photos|thumbnails)\/[a-f0-9-]{36}\.jpg$/.test(entry.name)) {
        throw new Error('备份含有不支持的文件，请选择本应用导出的原始 ZIP。')
      }
      return true
    } }, (error, files) => error ? reject(new Error('ZIP 无法读取，文件可能损坏。')) : resolve(files))
  })
}

export async function readBackup(blob: Blob, progress: Progress = () => {}): Promise<BackupContents> {
  if (blob.size === 0 || blob.size > MAX_BACKUP_BYTES) throw new Error('请选择不超过 300 MB 的衣橱 ZIP 备份。')
  progress('正在读取备份清单…')
  const files = await unpack(new Uint8Array(await blob.arrayBuffer()))
  if (!files['manifest.json']) throw new Error('未找到备份清单，请选择本应用导出的 ZIP。')
  let raw: unknown
  try { raw = JSON.parse(strFromU8(files['manifest.json'])) }
  catch { throw new Error('备份清单损坏，无法恢复。') }
  const result = manifestSchema.safeParse(raw)
  if (!result.success) throw new Error('备份清单或版本不受支持，无法恢复。')
  const manifest = result.data
  const ids = new Set<string>()
  const items: BackupContents['items'] = []
  for (const [index, record] of manifest.outfits.entries()) {
    progress(`正在校验照片与备注 ${index + 1} / ${manifest.outfits.length}`)
    if (ids.has(record.id)) throw new Error('备份包含重复的穿搭编号。')
    ids.add(record.id)
    if (record.image.path !== `photos/${record.id}.jpg` || record.thumbnail.path !== `thumbnails/${record.id}.jpg`) {
      throw new Error('备份图片路径与穿搭编号不一致。')
    }
    const blobs: Blob[] = []
    for (const asset of [record.image, record.thumbnail]) {
      const data = files[asset.path]
      if (!data || data.length !== asset.bytes || await hash(data) !== asset.sha256) {
        throw new Error(`第 ${index + 1} 张照片校验失败：图片缺失或已损坏。本机数据未被修改。`)
      }
      if (data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw new Error('备份图片不是有效的 JPEG。')
      const imageBlob = new Blob([new Uint8Array(data)], { type: 'image/jpeg' })
      let decoded: HTMLImageElement
      try { decoded = await loadImage(imageBlob) }
      catch { throw new Error(`第 ${index + 1} 张照片无法解码，本机数据未被修改。`) }
      const isFull = blobs.length === 0
      if (isFull && (decoded.naturalWidth !== record.width || decoded.naturalHeight !== record.height)) {
        throw new Error('备份照片的尺寸与清单不一致。')
      }
      if (!isFull && Math.max(decoded.naturalWidth, decoded.naturalHeight) > 480) throw new Error('备份缩略图尺寸无效。')
      blobs.push(imageBlob)
    }
    if (record.bytes !== blobs[0].size + blobs[1].size) throw new Error('备份容量记录不一致。')
    const { image: _image, thumbnail: _thumbnail, ...outfit } = record
    items.push({ outfit, photo: { id: outfit.id, image: await blobs[0].arrayBuffer(), thumbnail: await blobs[1].arrayBuffer() } })
  }
  if (Object.keys(files).length !== 1 + 2 * items.length) throw new Error('备份清单与实际图片数量不一致。')
  assertCapacity(items.map(item => item.outfit))
  return { manifest, items }
}

export async function restoreBackup(database: ClosetDB, contents: BackupContents, mode: 'merge' | 'replace') {
  // 所有解压、哈希、图片解码均在事务前完成。磁盘满或中途失败会整体回滚。
  return database.transaction('rw', database.outfits, database.photos, database.settings, async () => {
    if (mode === 'replace') {
      await database.outfits.clear()
      await database.photos.clear()
    }
    const existing = new Set(await database.outfits.toCollection().primaryKeys())
    const additions = contents.items.filter(item => !existing.has(item.outfit.id))
    assertCapacity([...(await database.outfits.toArray()), ...additions.map(item => item.outfit)])
    await database.outfits.bulkAdd(additions.map(item => item.outfit))
    await database.photos.bulkAdd(additions.map(item => item.photo))
    await markChanged(database)
    return { added: additions.length, skipped: contents.items.length - additions.length }
  })
}
