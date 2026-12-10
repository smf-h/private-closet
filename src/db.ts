import Dexie, { type EntityTable } from 'dexie'

export const KINDS = [{ value: 'single', label: '单品' }, { value: 'outfit', label: '搭配' }] as const
export const SEASONS = ['春', '夏', '秋', '冬'] as const
export type Kind = typeof KINDS[number]['value']
export type Season = typeof SEASONS[number]

export interface Outfit {
  id: string
  note: string
  category: string
  kind: Kind
  seasons: Season[]
  createdAt: number
  updatedAt: number
  width: number
  height: number
  bytes: number
}
// 用原始二进制存储，避开部分 WebKit 对 IndexedDB 内 Blob 的实现差异。
export interface Photo { id: string; image: ArrayBuffer; thumbnail: ArrayBuffer }
export interface Setting { key: string; value: string }

export class ClosetDB extends Dexie {
  outfits!: EntityTable<Outfit, 'id'>
  photos!: EntityTable<Photo, 'id'>
  settings!: EntityTable<Setting, 'key'>
  constructor(name = 'private-closet-v1') {
    super(name)
    this.version(1).stores({ outfits: 'id, createdAt, category', photos: 'id', settings: 'key' })
    this.version(2).stores({ outfits: 'id, createdAt, category, kind, *seasons', photos: 'id', settings: 'key' })
      .upgrade(async transaction => {
        const count = await transaction.table('outfits').toCollection().modify(outfit => {
          outfit.kind = 'outfit'
          outfit.seasons = []
        })
        if (count) await transaction.table('settings').put({ key: 'revision', value: crypto.randomUUID() })
      })
  }
}
export const db = new ClosetDB()

export function assertCapacity(outfits: Outfit[]) {
  if (outfits.length > 3000 || outfits.reduce((sum, item) => sum + item.bytes, 0) > 250 * 1024 * 1024) {
    throw new Error('首版衣橱上限为 3000 张或 250 MB，以保证完整备份可用。本次未保存；请先备份并整理已有穿搭。')
  }
}

export async function saveOutfits(items: { outfit: Outfit; photo: Photo }[]) {
  await db.transaction('rw', db.outfits, db.photos, db.settings, async () => {
    assertCapacity([...(await db.outfits.toArray()), ...items.map(item => item.outfit)])
    await db.outfits.bulkAdd(items.map(item => item.outfit))
    await db.photos.bulkAdd(items.map(item => item.photo))
    await markChanged(db)
  })
}

export async function markChanged(database: ClosetDB) {
  // 变更标记也写在事务内，备份状态不会与实际数据脱节。
  await database.settings.put({ key: 'revision', value: crypto.randomUUID() })
}

export async function editNote(id: string, note: string, category: string, kind: Kind, seasons: Season[]) {
  await db.transaction('rw', db.outfits, db.settings, async () => {
    const count = await db.outfits.update(id, { note, category: category.trim() || '未分类', kind, seasons, updatedAt: Date.now() })
    if (!count) throw new Error('这张穿搭已被删除，请关闭后重新打开。')
    await markChanged(db)
  })
}

export async function deleteOutfit(id: string) {
  await db.transaction('rw', db.outfits, db.photos, db.settings, async () => {
    await db.outfits.delete(id)
    await db.photos.delete(id)
    await markChanged(db)
  })
}
