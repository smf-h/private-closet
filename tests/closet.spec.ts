import { test, expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { readFile } from 'node:fs/promises'

const sampleSvg = `<svg width="600" height="900" xmlns="http://www.w3.org/2000/svg"><rect width="600" height="900" fill="#e8ded2"/><rect x="50" y="50" width="180" height="180" fill="#e55f4c"/><rect x="370" y="50" width="180" height="180" fill="#65ad73"/><rect x="50" y="670" width="180" height="180" fill="#627eda"/><rect x="370" y="670" width="180" height="180" fill="#e9c85a"/><path d="m240 240-110 80 45 100 65-30-20 340h160l-20-340 65 30 45-100-110-80-60 40Z" fill="#ad7f85"/></svg>`
async function fixture(orientation = 1) {
  return sharp(Buffer.from(sampleSvg)).jpeg({ quality: 93 }).withMetadata({ orientation }).toBuffer()
}
async function upload(page: Page, note = '米色针织衫 + 牛仔裤 🌷', category = '通勤', orientation = 6,
  metadata?: { kind: 'single' | 'outfit'; seasons: ('春' | '夏' | '秋' | '冬')[] }) {
  await page.getByRole('button', { name: '记录新穿搭', exact: true }).first().click()
  await page.getByLabel('选择穿搭照片').setInputFiles({ name: '测试穿搭.jpg', mimeType: 'image/jpeg', buffer: await fixture(orientation) })
  await expect(page.getByText('已准备好 1 张照片')).toBeVisible()
  await page.getByLabel('穿搭分类').fill(category)
  await page.getByLabel('穿搭备注').fill(note)
  if (metadata) {
    await page.getByRole('radio', { name: metadata.kind === 'single' ? '单品' : '搭配', exact: true }).check()
    for (const season of metadata.seasons) await page.getByRole('checkbox', { name: season, exact: true }).check()
  }
  await page.getByRole('button', { name: '收进衣橱 · 1 张' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
}

async function snapshot(page: Page) {
  return page.evaluate(async () => {
    const request = indexedDB.open('private-closet-v1')
    const database = await new Promise<IDBDatabase>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
    const transaction = database.transaction(['outfits', 'photos'], 'readonly')
    function all(store: string) {
      return new Promise<any[]>((resolve, reject) => { const query = transaction.objectStore(store).getAll(); query.onsuccess = () => resolve(query.result); query.onerror = () => reject(query.error) })
    }
    const [outfits, photos] = await Promise.all([all('outfits'), all('photos')])
    database.close()
    const records = await Promise.all(photos.map(async photo => ({ id: photo.id,
      image: Array.from(new Uint8Array(photo.image)), thumbnail: Array.from(new Uint8Array(photo.thumbnail)),
    })))
    return { outfits, photos: records }
  })
}

async function openBackup(page: Page) {
  await page.getByRole('navigation', { name: '手机主导航' }).getByRole('button', { name: '备份恢复' }).click()
}
async function openCloset(page: Page) {
  await page.getByRole('navigation', { name: '手机主导航' }).getByRole('button', { name: '我的穿搭' }).click()
}
async function backupFile(page: Page) {
  await openBackup(page)
  await page.getByRole('button', { name: '生成完整备份' }).click()
  await expect(page.getByRole('link', { name: '下载 ZIP 备份' })).toBeVisible()
  const downloaded = page.waitForEvent('download')
  await page.getByRole('link', { name: '下载 ZIP 备份' }).click()
  const download = await downloaded
  const bytes = await readFile((await download.path())!)
  return bytes
}

test('照片、分类、备注和备份在删除、合并、完整替换后保持一致', async ({ page }) => {
  await page.goto('/')
  await upload(page)
  await expect(page.getByRole('button', { name: '通勤', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '查看穿搭：米色针织衫 + 牛仔裤 🌷' }).click()
  await page.getByRole('button', { name: '放大查看' }).click()
  await expect(page.getByRole('button', { name: '缩小', exact: true })).toBeVisible()
  await page.getByLabel('穿搭分类').fill('浅色日常')
  await page.getByLabel('穿搭备注').fill('修改后的中文备注\n周末出门，心情很好 🌸')
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await upload(page, '第二张穿搭', '约会', 1)
  await page.getByRole('button', { name: '浅色日常', exact: true }).click()
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await page.locator('.category-filters').getByRole('button', { name: /^全部/ }).click()
  await expect(page.locator('.photo-card')).toHaveCount(2)
  const original = await snapshot(page)
  const rotated = original.outfits.find(record => record.category === '浅色日常')!
  expect([rotated.width, rotated.height]).toEqual([900, 600])
  const file = await backupFile(page)
  const unpacked = unzipSync(file)
  const manifest = JSON.parse(Buffer.from(unpacked['manifest.json']).toString('utf8'))
  expect(manifest.outfits).toHaveLength(2)
  expect(manifest.outfits.some((record: any) => record.category === '浅色日常' && record.note.includes('🌸'))).toBe(true)
  expect(Object.keys(unpacked)).toHaveLength(5)
  // 删除本机全部照片，再从备份恢复，验证图片字节和所有字段相同。
  await openCloset(page)
  for (let i = 0; i < 2; i++) {
    await page.locator('.photo-card').first().click()
    await page.getByRole('button', { name: '删除这张穿搭' }).click()
    await page.getByRole('button', { name: '确定删除', exact: true }).click()
    await expect(page.getByRole('dialog')).not.toBeVisible()
  }
  expect((await snapshot(page)).outfits).toHaveLength(0)
  await openBackup(page)
  await page.getByLabel('选择备份文件').setInputFiles({ name: '完整备份.zip', mimeType: 'application/zip', buffer: file })
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: '确认合并到衣橱' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect(await snapshot(page)).toEqual(original)
  // 本机之后修改的同编号记录，合并时保留；完整替换则回到备份。
  await openCloset(page)
  await page.locator('.photo-card').first().click()
  await page.getByLabel('穿搭备注').fill('本机后来改过，合并应保留')
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  const localChanges = await snapshot(page)
  await openBackup(page)
  await page.getByLabel('选择备份文件').setInputFiles({ name: '完整备份.zip', mimeType: 'application/zip', buffer: file })
  await page.getByRole('button', { name: '确认合并到衣橱' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect(await snapshot(page)).toEqual(localChanges)
  await page.getByLabel('选择备份文件').setInputFiles({ name: '完整备份.zip', mimeType: 'application/zip', buffer: file })
  await page.getByRole('radio', { name: /完整替换本机衣橱/ }).check()
  await expect(page.getByRole('button', { name: '确认替换并恢复' })).toBeDisabled()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: '确认替换并恢复' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect(await snapshot(page)).toEqual(original)
  await openCloset(page)
  await expect(page.locator('.photo-card')).toHaveCount(2)
  await expect(page.locator('.photo-card img').first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('关键词只搜索备注，支持多词、大小写、叠加筛选、清除和离线搜索', async ({ page, context }) => {
  await page.goto('/')
  await upload(page, '白色针织衫\n搭蓝色牛仔裤 UNIQLO 🌷', '通勤', 1, { kind: 'single', seasons: ['春', '秋'] })
  await upload(page, '白色衬衫 + 黑色长裤', '通勤', 1, { kind: 'outfit', seasons: ['秋'] })
  await upload(page, '蓝色针织开衫', '出游', 1, { kind: 'single', seasons: ['春'] })
  await upload(page, '', '只在分类中', 1, { kind: 'outfit', seasons: ['冬'] })
  const original = await snapshot(page)
  const search = page.getByRole('searchbox', { name: '搜索备注' })
  await search.fill('白色')
  await expect(page.locator('.photo-card')).toHaveCount(2)
  await search.fill('  白色　针织  ')
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await expect(page.locator('.photo-card')).toContainText('UNIQLO')
  await expect(page.getByText('找到 1 条记录', { exact: true })).toBeVisible()
  await search.fill('ｕｎｉｑｌｏ')
  await expect(page.locator('.photo-card')).toHaveCount(1)
  for (const word of ['通勤', '单品', '秋', '只在分类中', '[白色]']) {
    await search.fill(word)
    await expect(page.locator('.photo-card')).toHaveCount(0)
    await expect(page.getByText('没有找到相关备注', { exact: true })).toBeVisible()
  }
  await search.fill(' 　')
  await expect(page.locator('.photo-card')).toHaveCount(4)
  await search.fill('白色')
  await page.getByRole('group', { name: '按类型筛选' }).getByRole('button', { name: '单品', exact: true }).click()
  await page.getByRole('group', { name: '按季节筛选' }).getByRole('button', { name: '秋', exact: true }).click()
  await page.locator('.category-filters').getByRole('button', { name: '通勤', exact: true }).click()
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await page.getByRole('group', { name: '按季节筛选' }).getByRole('button', { name: '冬', exact: true }).click()
  await expect(page.locator('.photo-card')).toHaveCount(0)
  await page.getByRole('button', { name: '清空搜索', exact: true }).click()
  await expect(search).toHaveValue('')
  await expect(page.getByRole('group', { name: '按季节筛选' }).getByRole('button', { name: '冬', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '清除筛选，查看全部' }).click()
  await expect(page.locator('.photo-card')).toHaveCount(4)
  expect(await snapshot(page)).toEqual(original)
  await search.fill('UNIQLO')
  await page.locator('.photo-card').click()
  await page.getByLabel('穿搭备注').fill('米色毛衣')
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(page.locator('.photo-card')).toHaveCount(0)
  await search.fill('米色')
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await context.setOffline(true)
  await page.reload()
  await search.fill('米色 毛衣')
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await expect(page.locator('.photo-card')).toContainText('米色毛衣')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('损坏照片、缺图、错误清单和伪造路径都拒绝恢复，本机数据不变', async ({ page }) => {
  await page.goto('/')
  await upload(page)
  const before = await snapshot(page)
  const backup = await backupFile(page)
  const files = unzipSync(backup)
  const manifest = JSON.parse(Buffer.from(files['manifest.json']).toString())
  const imagePath = manifest.outfits[0].image.path
  const corrupted = { ...files, [imagePath]: new Uint8Array(files[imagePath]) }
  corrupted[imagePath][corrupted[imagePath].length - 20] ^= 0xff
  const missing = { ...files }; delete missing[imagePath]
  const unknownVersion = { ...files, 'manifest.json': strToU8(JSON.stringify({ ...manifest, version: 999 })) }
  const invalidMetadata = { ...files, 'manifest.json': strToU8(JSON.stringify({ ...manifest, outfits: manifest.outfits.map((record: any) => ({ ...record, kind: 'unknown', seasons: ['春', '春'] })) })) }
  const traversal = { ...files, '../private.jpg': new Uint8Array([1, 2, 3]) }
  for (const bad of [corrupted, missing, unknownVersion, traversal, invalidMetadata]) {
    await page.getByLabel('选择备份文件').setInputFiles({ name: '损坏备份.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync(bad, { level: 0 })) })
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('dialog')).not.toBeVisible()
    expect(await snapshot(page)).toEqual(before)
    await page.getByRole('button', { name: '关闭错误提示' }).click()
  }
})

test('单品、搭配和多季节可与分类叠加筛选，修改后完整备份恢复一致', async ({ page }) => {
  await page.goto('/')
  await upload(page, '春秋针织衫', '通勤', 1, { kind: 'single', seasons: ['春', '秋'] })
  await upload(page, '夏天的一整套', '通勤', 1, { kind: 'outfit', seasons: ['夏'] })
  await upload(page, '冬天的羽绒服', '出游', 1, { kind: 'single', seasons: ['冬'] })
  const types = page.getByRole('group', { name: '按类型筛选' })
  const seasons = page.getByRole('group', { name: '按季节筛选' })
  await types.getByRole('button', { name: '单品', exact: true }).click()
  await expect(page.locator('.photo-card')).toHaveCount(2)
  await seasons.getByRole('button', { name: '秋', exact: true }).click()
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await expect(page.locator('.photo-card')).toContainText('春秋针织衫')
  await page.locator('.category-filters').getByRole('button', { name: '通勤', exact: true }).click()
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await page.locator('.category-filters').getByRole('button', { name: '出游', exact: true }).click()
  await expect(page.locator('.photo-card')).toHaveCount(0)
  await expect(page.getByText('这个组合里，还没有记录')).toBeVisible()
  await page.getByRole('button', { name: '清除筛选，查看全部' }).click()
  await expect(page.locator('.photo-card')).toHaveCount(3)
  await expect(types.getByRole('button', { name: '全部类型' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '查看穿搭：春秋针织衫' }).click()
  await expect(page.getByRole('radio', { name: '单品', exact: true })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: '春', exact: true })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: '秋', exact: true })).toBeChecked()
  // 只改类型与季节时也必须能保存，不能漏判为“没有改动”。
  await page.getByRole('radio', { name: '搭配', exact: true }).check()
  await page.getByRole('checkbox', { name: '春', exact: true }).uncheck()
  await page.getByRole('checkbox', { name: '冬', exact: true }).check()
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  const original = await snapshot(page)
  expect(original.outfits.find(item => item.note === '春秋针织衫')).toMatchObject({ kind: 'outfit', seasons: ['秋', '冬'], category: '通勤' })
  const file = await backupFile(page)
  const manifest = JSON.parse(Buffer.from(unzipSync(file)['manifest.json']).toString('utf8'))
  expect(manifest.version).toBe(2)
  expect(manifest.outfits.find((item: any) => item.note === '冬天的羽绒服')).toMatchObject({ kind: 'single', seasons: ['冬'] })
  await openCloset(page)
  await page.getByRole('button', { name: '查看穿搭：春秋针织衫' }).click()
  await page.getByRole('radio', { name: '单品', exact: true }).check()
  await page.getByRole('checkbox', { name: '秋', exact: true }).uncheck()
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await openBackup(page)
  await page.getByLabel('选择备份文件').setInputFiles({ name: '类型季节备份.zip', mimeType: 'application/zip', buffer: file })
  await page.getByRole('radio', { name: /完整替换本机衣橱/ }).check()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: '确认替换并恢复' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect(await snapshot(page)).toEqual(original)
  await openCloset(page)
  await types.getByRole('button', { name: '单品', exact: true }).click()
  await seasons.getByRole('button', { name: '冬', exact: true }).click()
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await expect(page.locator('.photo-card')).toContainText('冬天的羽绒服')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('旧版 ZIP 可恢复并重新导出新版：照片、备注和分类保留，默认搭配且季节留空', async ({ page }) => {
  await page.goto('/')
  await upload(page, '旧备份的中文备注 🌷', '自定义旧分类', 6, { kind: 'single', seasons: ['春', '秋'] })
  const before = await snapshot(page)
  const file = await backupFile(page)
  const files = unzipSync(file)
  const manifest = JSON.parse(Buffer.from(files['manifest.json']).toString('utf8'))
  manifest.version = 1
  for (const record of manifest.outfits) { delete record.kind; delete record.seasons }
  files['manifest.json'] = strToU8(JSON.stringify(manifest))
  const legacyFile = Buffer.from(zipSync(files, { level: 0 }))
  await page.getByLabel('选择备份文件').setInputFiles({ name: '旧版备份.zip', mimeType: 'application/zip', buffer: legacyFile })
  await page.getByRole('radio', { name: /完整替换本机衣橱/ }).check()
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: '确认替换并恢复' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  const after = await snapshot(page)
  expect(after.photos).toEqual(before.photos)
  expect(after.outfits).toEqual(before.outfits.map(item => ({ ...item, kind: 'outfit', seasons: [] })))
  // 相同编号旧备份合并时，应保留本机后来补充的类型和季节。
  await openCloset(page)
  await page.locator('.photo-card').click()
  await page.getByRole('radio', { name: '单品', exact: true }).check()
  await page.getByRole('checkbox', { name: '冬', exact: true }).check()
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  const edited = await snapshot(page)
  await openBackup(page)
  await page.getByLabel('选择备份文件').setInputFiles({ name: '旧版备份.zip', mimeType: 'application/zip', buffer: legacyFile })
  await page.getByRole('button', { name: '确认合并到衣橱' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect(await snapshot(page)).toEqual(edited)
  const newFile = await backupFile(page)
  const upgraded = JSON.parse(Buffer.from(unzipSync(newFile)['manifest.json']).toString('utf8'))
  expect(upgraded.version).toBe(2)
  expect(upgraded.outfits[0]).toMatchObject({ kind: 'single', seasons: ['冬'], category: '自定义旧分类', note: '旧备份的中文备注 🌷' })
})

test('离线重新打开后可查看、添加、编辑、导出并恢复', async ({ page, context }) => {
  const requests: string[] = []
  page.on('request', request => requests.push(request.url()))
  await page.goto('/')
  await upload(page)
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (navigator.serviceWorker.controller) return
    await new Promise<void>(resolve => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }))
  })
  const caches = await page.evaluate(async () => {
    const names = await window.caches.keys()
    const requests = await Promise.all(names.map(async name => (await (await window.caches.open(name)).keys()).map(request => request.url)))
    return requests.flat()
  })
  expect(caches.some(url => url.includes('heic2any'))).toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('.photo-card')).toHaveCount(1)
  await page.locator('.photo-card').click()
  await expect(page.locator('.detail-image img')).toBeVisible()
  await page.getByLabel('穿搭备注').fill('离线修改成功')
  await page.getByRole('button', { name: '保存修改' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await upload(page, '离线新增照片', '出游')
  const original = await snapshot(page)
  const backup = await backupFile(page)
  await page.getByLabel('选择备份文件').setInputFiles({ name: '离线备份.zip', mimeType: 'application/zip', buffer: backup })
  await page.getByRole('button', { name: '确认合并到衣橱' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect(await snapshot(page)).toEqual(original)
  expect(requests.filter(url => !url.startsWith('http://localhost:4173/') && !url.startsWith('blob:') && !url.startsWith('data:'))).toEqual([])
})

test('8 种 JPEG EXIF 方向均被归一化，图片与缩略图方向一致', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '记录新穿搭', exact: true }).click()
  const fixtures = await Promise.all(Array.from({ length: 8 }, async (_, index) => ({ name: `方向-${index + 1}.jpg`, mimeType: 'image/jpeg', buffer: await fixture(index + 1) })))
  await page.getByLabel('选择穿搭照片').setInputFiles(fixtures)
  await expect(page.getByText('已准备好 8 张照片')).toBeVisible()
  await page.getByRole('button', { name: '收进衣橱 · 8 张' }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  const saved = await snapshot(page)
  saved.outfits.sort((a, b) => a.createdAt - b.createdAt)
  for (const [index, record] of saved.outfits.entries()) {
    const original = fixtures[index].buffer
    const expected = await sharp(original).autoOrient().resize(20, 20, { fit: 'fill' }).removeAlpha().raw().toBuffer()
    const photo = saved.photos.find(photo => photo.id === record.id)!
    for (const image of [photo.image, photo.thumbnail]) {
      const actual = await sharp(Buffer.from(image)).resize(20, 20, { fit: 'fill' }).removeAlpha().raw().toBuffer()
      // 角上四块颜色比较，JPEG 二次压缩允许少量误差。
      for (const [x, y] of [[3, 3], [16, 3], [3, 16], [16, 16]]) {
        const offset = (y * 20 + x) * 3
        for (let channel = 0; channel < 3; channel++) expect(Math.abs(expected[offset + channel] - actual[offset + channel])).toBeLessThan(24)
      }
    }
    const expectedSize = await sharp(original).autoOrient().toBuffer({ resolveWithObject: true })
    expect([record.width, record.height]).toEqual([expectedSize.info.width, expectedSize.info.height])
    const metadata = await sharp(Buffer.from(photo.image)).metadata()
    expect(metadata.orientation).toBeUndefined()
  }
})
