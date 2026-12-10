import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assertCapacity, ClosetDB, type Outfit, type Photo } from './db'
import { restoreBackup, type BackupContents } from './backup'

let database: ClosetDB
function item(note = '周末的自己', category = '日常') {
  const id = crypto.randomUUID()
  const outfit: Outfit = { id, note, category, kind: 'outfit', seasons: ['春', '秋'], createdAt: 100, updatedAt: 100, width: 1, height: 1, bytes: 8 }
  const photo: Photo = { id, image: new ArrayBuffer(4), thumbnail: new ArrayBuffer(4) }
  return { outfit, photo }
}
function contents(items: BackupContents['items']): BackupContents {
  // 这里只测事务；图片真实解码与 ZIP 往返由浏览器端到端测试覆盖。
  return { items, manifest: { format: 'private-closet', version: 1, exportedAt: new Date().toISOString(), outfits: [] } }
}
beforeEach(() => { database = new ClosetDB(`test-${crypto.randomUUID()}`) })
afterEach(async () => { await database.delete() })

describe('衣橱恢复的完整性和事务', () => {
  it('旧版数据库无损升级：保留照片、备注、分类、时间，补上类型和季节', async () => {
    const old = new Dexie(database.name)
    old.version(1).stores({ outfits: 'id, createdAt, category', photos: 'id', settings: 'key' })
    const original = item('旧照片的备注 🌷', '通勤')
    const { kind: _kind, seasons: _seasons, ...legacyOutfit } = original.outfit
    await old.table('outfits').add(legacyOutfit)
    await old.table('photos').add(original.photo)
    await old.table('settings').bulkPut([{ key: 'revision', value: '旧修订号' }, { key: 'backupRevision', value: '旧修订号' }])
    old.close()
    await database.open()
    expect(await database.outfits.get(original.outfit.id)).toEqual({ ...legacyOutfit, kind: 'outfit', seasons: [] })
    expect(await database.photos.get(original.photo.id)).toEqual(original.photo)
    expect((await database.settings.get('revision'))?.value).not.toBe('旧修订号')
    expect((await database.settings.get('backupRevision'))?.value).toBe('旧修订号')
  })
  it('合并保留本机同编号照片、备注、分类，不重复添加', async () => {
    const saved = item('本机改过的备注', '自己命名的分类')
    const added = item('新穿搭', '约会')
    await database.outfits.add(saved.outfit); await database.photos.add(saved.photo)
    const incoming = contents([{ ...saved, outfit: { ...saved.outfit, note: '备份旧备注', category: '通勤' } }, added])
    expect(await restoreBackup(database, incoming, 'merge')).toEqual({ added: 1, skipped: 1 })
    expect(await database.outfits.get(saved.outfit.id)).toEqual(saved.outfit)
    expect(await database.outfits.count()).toBe(2)
    expect(await database.photos.count()).toBe(2)
    expect(await restoreBackup(database, incoming, 'merge')).toEqual({ added: 0, skipped: 2 })
    expect(await database.outfits.count()).toBe(2)
  })

  it('替换同时还原文字和照片，并删除本机额外记录', async () => {
    const old = item()
    const replacement = item('备份里的中文备注 🌷', '假日 / 度假')
    await database.outfits.add(old.outfit); await database.photos.add(old.photo)
    await restoreBackup(database, contents([replacement]), 'replace')
    expect(await database.outfits.toArray()).toEqual([replacement.outfit])
    expect((await database.photos.get(replacement.outfit.id))?.image.byteLength).toBe(4)
    expect(await database.photos.get(old.outfit.id)).toBeUndefined()
    expect((await database.settings.get('revision'))?.value).toBeTruthy()
  })

  it('替换在写照片时失败，原有照片和文字整体回滚', async () => {
    const original = item('务必保留', '出游')
    const next = item()
    const broken = item()
    broken.photo.id = next.photo.id
    await database.outfits.add(original.outfit); await database.photos.add(original.photo)
    await database.settings.put({ key: 'revision', value: '原修订号' })
    await expect(restoreBackup(database, contents([next, broken]), 'replace')).rejects.toThrow()
    expect(await database.outfits.toArray()).toEqual([original.outfit])
    expect(await database.photos.count()).toBe(1)
    expect((await database.photos.get(original.outfit.id))?.image.byteLength).toBe(4)
    expect((await database.settings.get('revision'))?.value).toBe('原修订号')
  })

  it('超过容量限制时，替换操作也会回滚，不留下空衣橱', async () => {
    const original = item('原衣橱')
    await database.outfits.add(original.outfit); await database.photos.add(original.photo)
    const huge = item(); huge.outfit.bytes = 251 * 1024 * 1024
    await expect(restoreBackup(database, contents([huge]), 'replace')).rejects.toThrow('250 MB')
    expect(await database.outfits.toArray()).toEqual([original.outfit])
    expect(await database.photos.count()).toBe(1)
  })

  it('合并后的总容量也受限制，失败时不添加任何记录', async () => {
    const original = item(); original.outfit.bytes = 200 * 1024 * 1024
    const next = item(); next.outfit.bytes = 100 * 1024 * 1024
    await database.outfits.add(original.outfit); await database.photos.add(original.photo)
    await expect(restoreBackup(database, contents([next]), 'merge')).rejects.toThrow('250 MB')
    expect(await database.outfits.count()).toBe(1)
    expect(await database.photos.get(next.outfit.id)).toBeUndefined()
  })

  it('空备份允许明确替换为空衣橱', async () => {
    const original = item()
    await database.outfits.add(original.outfit); await database.photos.add(original.photo)
    await restoreBackup(database, contents([]), 'replace')
    expect(await database.outfits.count()).toBe(0)
    expect(await database.photos.count()).toBe(0)
  })

  it('张数限制可在写入之前被明确报告', () => {
    expect(() => assertCapacity(Array.from({ length: 3001 }, () => item().outfit))).toThrow('3000')
  })
})
