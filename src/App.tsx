import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { Archive, ArrowDownToLine, ArrowRight, ArrowUpFromLine, Check, ChevronRight, CircleHelp, Download, Expand, HardDrive, Heart, Images, Leaf, LoaderCircle, LockKeyhole, Plus, Search, ShieldCheck, Shirt, Smartphone, Trash2, WifiOff, X, ZoomIn, ZoomOut } from 'lucide-react'
import { db, deleteOutfit, editNote, saveOutfits, KINDS, SEASONS, type Kind, type Season, type Outfit } from './db'
import { MAX_BATCH, preparePhoto } from './images'
import { createBackup, readBackup, restoreBackup, type BackupContents } from './backup'

const PRESETS = ['日常', '通勤', '约会', '出游', '运动', '正式']
const date = (time: number | string) => new Date(time).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
const size = (bytes: number) => bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
type Tab = 'closet' | 'backup' | 'help'
type Prepared = Awaited<ReturnType<typeof preparePhoto>>
const FeedbackContext = createContext<ReactNode>(null)

function useBlobUrl(blob?: Blob | ArrayBuffer) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if (!blob) { setUrl(''); return }
    const next = URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob], { type: 'image/jpeg' }))
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

function BlobImage({ blob, alt, className }: { blob?: Blob | ArrayBuffer; alt: string; className?: string }) {
  const url = useBlobUrl(blob)
  return url ? <img src={url} alt={alt} className={className} decoding="async" loading="lazy" /> : <span className="image-loading" />
}

function PhotoCard({ outfit, open }: { outfit: Outfit; open: () => void }) {
  const photo = useLiveQuery(() => db.photos.get(outfit.id), [outfit.id])
  return <button className="photo-card" onClick={open} aria-label={`查看穿搭：${outfit.note || outfit.category}`}>
    <div className="photo-wrap" style={{ aspectRatio: `${outfit.width} / ${outfit.height}` }}>
      <BlobImage blob={photo?.thumbnail} alt={outfit.note || `${outfit.category}穿搭`} />
      <span className="photo-expand"><Expand size={17} /></span>
    </div>
    <div className="photo-caption"><div className="record-tags"><span className="kind-label">{outfit.kind === 'single' ? '单品' : '搭配'}</span><span className="category-label">{outfit.category}</span>{outfit.seasons.length > 0 && <span className="season-label">{outfit.seasons.join(' · ')}</span>}</div><p>{outfit.note || '今天，也很喜欢自己。'}</p><small>{date(outfit.createdAt)}</small></div>
  </button>
}

function Modal({ title, children, onClose, busy = false, wide = false }: { title: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean }) {
  const feedback = useContext(FeedbackContext)
  const ref = useRef<HTMLDialogElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = old; dialog.close() }
  }, [])
  return <dialog ref={ref} className={`modal ${wide ? 'wide' : ''}`} aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); if (!busy) closeRef.current() }}>
    <div className="modal-header"><h2 id="modal-title">{title}</h2><button className="icon-button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={21} /></button></div>
    {children}
    {feedback}
  </dialog>
}

function CategoryInput({ value, onChange, id }: { value: string; onChange: (value: string) => void; id: string }) {
  return <label className="field">穿搭分类 <span className="optional">可选择，也可自己输入</span>
    <input value={value} list={id} maxLength={20} placeholder="例如：通勤、周末、旅行" onChange={event => onChange(event.target.value)} />
    <datalist id={id}>{PRESETS.map(category => <option key={category} value={category} />)}</datalist>
  </label>
}

function RecordFields({ kind, seasons, onKindChange, onSeasonsChange, id }: {
  kind: Kind; seasons: Season[]; onKindChange: (kind: Kind) => void; onSeasonsChange: (seasons: Season[]) => void; id: string
}) {
  return <div className="record-fields">
    <fieldset className="choice-field"><legend>记录类型</legend><div className="kind-choices">{KINDS.map(option => <label key={option.value}>
      <input type="radio" name={`${id}-kind`} value={option.value} checked={kind === option.value} onChange={() => onKindChange(option.value)} />
      <span>{option.value === 'single' ? <Shirt size={17} /> : <Images size={17} />}{option.label}</span>
    </label>)}</div></fieldset>
    <fieldset className="choice-field"><legend>适合季节 <span className="optional">可多选</span></legend><div className="season-choices">{SEASONS.map(season => <label key={season}>
      <input type="checkbox" checked={seasons.includes(season)} onChange={() => onSeasonsChange(SEASONS.filter(item => item === season ? !seasons.includes(item) : seasons.includes(item)))} />
      <span>{season}</span>
    </label>)}</div><p className="choice-hint">不选则暂不标记；四季都能穿，可以全选。</p></fieldset>
  </div>
}

function EmptyIllustration() {
  return <svg className="closet-illustration" viewBox="0 0 340 230" fill="none" aria-hidden="true">
    <ellipse cx="170" cy="216" rx="119" ry="8" fill="#EAE3DC" />
    <path d="M57 207V36a12 12 0 0 1 12-12h202a12 12 0 0 1 12 12v171M46 207h27m198 0h27M58 46h224" stroke="#BBAF9E" strokeWidth="3" strokeLinecap="round" />
    <path d="M108 53c0-9 15-9 15 0 0 6-8 6-8 13l-31 21h63l-32-21M208 53c0-9 15-9 15 0 0 6-8 6-8 13l-31 21h63l-32-21" stroke="#9A8479" strokeWidth="2.4" strokeLinejoin="round" />
    <path d="m96 77-25 17 12 26 13-7-5 70c17 8 37 8 54 0l-5-70 13 7 12-26-25-17-15 13h-14Z" fill="#E1D4C0" stroke="#CDBDA7" strokeWidth="1.5" />
    <path d="m108 82 9 14 9-14m-9 14v89" stroke="#BBAA92" strokeWidth="1.5" />
    <path d="m202 78-10 30 6 28-17 58c23 11 51 11 74 0l-17-58 6-28-10-30-16 11Z" fill="#A47E80" stroke="#8F6669" strokeWidth="1.5" />
    <path d="M199 135h39m-29 4-9 54m26-54 9 54" stroke="#885D61" strokeWidth="1.4" opacity=".65" />
    <circle cx="288" cy="77" r="21" fill="#F5EFE6" /><path d="m288 65 3 9 9 3-9 3-3 9-3-9-9-3 9-3Z" fill="#B79A73" />
    <path d="m45 142 2 6 6 2-6 2-2 6-2-6-6-2 6-2Z" fill="#B79A73" />
  </svg>
}

function Detail({ outfit, onClose, perform, busy }: { outfit: Outfit; onClose: () => void; perform: Perform; busy: boolean }) {
  const photo = useLiveQuery(() => db.photos.get(outfit.id), [outfit.id])
  const url = useBlobUrl(photo?.image)
  const [note, setNote] = useState(outfit.note)
  const [category, setCategory] = useState(outfit.category)
  const [kind, setKind] = useState<Kind>(outfit.kind)
  const [seasons, setSeasons] = useState<Season[]>(outfit.seasons)
  const [zoom, setZoom] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const dirty = note !== outfit.note || (category.trim() || '未分类') !== outfit.category || kind !== outfit.kind || seasons.join() !== outfit.seasons.join()
  const close = () => { if (!dirty || confirm('修改还没保存，确定放弃吗？')) onClose() }
  return <Modal title={kind === 'single' ? '这一件，值得珍藏' : '这一身，值得记住'} onClose={close} busy={busy} wide>
    <div className="detail-layout"><div className="detail-visual"><div className={`detail-image ${zoom ? 'zoomed' : ''}`}>
      {url && <img src={url} alt={outfit.note || '穿搭大图'} />}
    </div><button className="zoom-button" onClick={() => setZoom(!zoom)}>{zoom ? <ZoomOut size={17} /> : <ZoomIn size={17} />}{zoom ? '缩小' : '放大查看'}</button></div>
    <div className="detail-form"><p className="eyebrow">我的穿搭记录</p><p className="muted">收录于 {date(outfit.createdAt)}</p>
      <RecordFields kind={kind} seasons={seasons} onKindChange={setKind} onSeasonsChange={setSeasons} id="detail" />
      <CategoryInput value={category} onChange={setCategory} id="detail-categories" />
      <label className="field">穿搭备注<textarea value={note} maxLength={4000} rows={6} placeholder="穿了什么、适合的场合，或者今天的小心情…" onChange={event => setNote(event.target.value)} /><small>{note.length} / 4000</small></label>
      <button className="button primary full" disabled={busy || !dirty} onClick={() => perform(async () => { await editNote(outfit.id, note, category, kind, seasons); onClose(); return '类型、季节、分类与备注已保存' })}><Check size={18} />保存修改</button>
      <p className="micro">{outfit.width} × {outfit.height} · {size(outfit.bytes)} · 仅存于本机</p>
      {deleting ? <div className="delete-confirm"><p>确定删除这张穿搭和备注？删除后只能通过之前的备份找回。</p><div className="button-row"><button className="button danger" disabled={busy} onClick={() => perform(async () => { await deleteOutfit(outfit.id); onClose(); return '这张穿搭已删除' })}>确定删除</button><button className="button secondary" disabled={busy} onClick={() => setDeleting(false)}>保留它</button></div></div>
        : <button className="text-button danger-text" disabled={busy} onClick={() => setDeleting(true)}><Trash2 size={16} />删除这张穿搭</button>}
    </div></div>
  </Modal>
}

type Perform = (action: () => Promise<string | void>, initialMessage?: string) => Promise<void>

export function App() {
  const outfits = useLiveQuery(() => db.outfits.orderBy('createdAt').reverse().toArray())
  const settings = useLiveQuery(() => db.settings.toArray())
  const values = Object.fromEntries((settings ?? []).map(setting => [setting.key, setting.value]))
  const [tab, setTab] = useState<Tab>('closet')
  const [category, setCategory] = useState<string | null>(null)
  const [kind, setKind] = useState<Kind | null>(null)
  const [season, setSeason] = useState<Season | null>(null)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const [limit, setLimit] = useState(60)
  const [selected, setSelected] = useState<Outfit | null>(null)
  const [uploading, setUploading] = useState(false)
  const [staged, setStaged] = useState<Prepared[]>([])
  const [uploadCategory, setUploadCategory] = useState('日常')
  const [uploadNote, setUploadNote] = useState('')
  const [uploadKind, setUploadKind] = useState<Kind>('outfit')
  const [uploadSeasons, setUploadSeasons] = useState<Season[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [online, setOnline] = useState(navigator.onLine)
  const [swError, setSwError] = useState('')
  const [cached, setCached] = useState(Boolean(navigator.serviceWorker?.controller))
  const [backup, setBackup] = useState<Awaited<ReturnType<typeof createBackup>> | null>(null)
  const backupUrl = useBlobUrl(backup?.blob)
  const [incoming, setIncoming] = useState<BackupContents | null>(null)
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge')
  const [replaceConfirm, setReplaceConfirm] = useState(false)
  const [persistent, setPersistent] = useState<boolean | null>(null)
  const [storage, setStorage] = useState<{ usage?: number; quota?: number } | null>(null)
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
    onOfflineReady: () => setCached(true),
    onRegisterError: () => setSwError('离线资源暂未缓存成功，请联网重新打开页面后再试。'),
  })
  const categories = [...new Set((outfits ?? []).map(item => item.category))].sort((a, b) => a.localeCompare(b, 'zh-CN'))
  const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/u).filter(Boolean)
  const filtered = (outfits ?? []).filter(item =>
    (category === null || item.category === category) && (kind === null || item.kind === kind) && (season === null || item.seasons.includes(season)) &&
    terms.every(term => item.note.normalize('NFKC').toLowerCase().includes(term)))
  const totalBytes = (outfits ?? []).reduce((sum, outfit) => sum + outfit.bytes, 0)
  const backedUp = values.backupRevision !== undefined && values.backupRevision === (values.revision ?? '')
  const filename = backup ? `私享衣橱备份-${backup.exportedAt.slice(0, 10)}.zip` : ''

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 4500)
    return () => window.clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (tab !== 'backup') return
    navigator.storage?.estimate?.().then(setStorage).catch(() => setStorage(null))
    navigator.storage?.persisted?.().then(setPersistent).catch(() => setPersistent(null))
  }, [tab, totalBytes])
  useEffect(() => {
    if (category !== null && outfits && !outfits.some(item => item.category === category)) setCategory(null)
  }, [outfits, category])

  const perform: Perform = async (action, initialMessage = '正在保存，请稍候…') => {
    if (busy) return
    setError(''); setBusy(initialMessage)
    try { const message = await action(); if (message) setToast(message) }
    catch (cause) {
      console.error(cause)
      const problem = cause as Error
      const failures = (cause as { failures?: Error[] }).failures ?? []
      setError(problem.name === 'QuotaExceededError' || failures.some(failure => failure.name === 'QuotaExceededError')
        ? '保存失败，可能是本机空间不足。请先导出备份并释放其他应用的空间，再重试。'
        : problem.message || '操作未完成，请重试。')
    } finally { setBusy('') }
  }

  const switchTab = (next: Tab) => { setTab(next); window.scrollTo({ top: 0, behavior: 'instant' }) }
  const clearFilters = () => { setCategory(null); setKind(null); setSeason(null); setQuery(''); setLimit(60) }
  const add = () => { setStaged([]); setUploadNote(''); setUploadCategory(category ?? '日常'); setUploadKind(kind ?? 'outfit'); setUploadSeasons(season ? [season] : []); setUploading(true) }
  const choosePhotos = (files: File[]) => perform(async () => {
    if (files.length > MAX_BATCH) throw new Error(`一次最多添加 ${MAX_BATCH} 张，请分批选择。`)
    const items: Prepared[] = []
    for (const [index, file] of files.entries()) {
      setBusy(`正在处理第 ${index + 1} / ${files.length} 张照片…`)
      try { items.push(await preparePhoto(file)) }
      catch (cause) { throw new Error(`「${file.name}」无法处理。${(cause as Error).message} 如为特殊 HEIC，请先在 iPhone 相册中转存为 JPEG。`) }
    }
    setStaged(items)
  }, '正在读取照片…')

  const feedback = <>
    {busy && <div className="busy-indicator" role="status" aria-live="polite"><LoaderCircle size={18} className="spin" /><span>{busy}</span></div>}
    {error && <div className="error-toast" role="alert"><span>{error}</span><button className="icon-button" aria-label="关闭错误提示" onClick={() => setError('')}><X size={18} /></button></div>}
    {toast && <div className="success-toast" role="status"><Check size={18} />{toast}</div>}
  </>

  return <FeedbackContext.Provider value={feedback}><div className="app-shell">
    <aside className="sidebar"><a className="brand" href="#" onClick={event => { event.preventDefault(); switchTab('closet') }}><span className="brand-mark"><Shirt size={24} strokeWidth={1.5} /></span><span>私享衣橱<small>记下喜欢的自己</small></span></a>
      <div className="nav-label">我的小天地</div><nav className="navigation" aria-label="主导航">
        <button className={tab === 'closet' ? 'active' : ''} onClick={() => switchTab('closet')}><Images size={19} />我的穿搭<span className="nav-count">{outfits?.length ?? 0}</span></button>
        <button className={tab === 'backup' ? 'active' : ''} onClick={() => switchTab('backup')}><Archive size={19} />备份与恢复{outfits?.length && !backedUp ? <span className="nav-dot" /> : null}</button>
        <button className={tab === 'help' ? 'active' : ''} onClick={() => switchTab('help')}><CircleHelp size={19} />使用小贴士</button>
      </nav>
      <div className="sidebar-note"><div className="note-icon"><LockKeyhole size={18} /></div><strong>只属于你的衣橱</strong><p>照片留在这台设备上，<br />美好由自己珍藏。</p><button onClick={() => switchTab('backup')}>记得为美好备份 <ArrowRight size={14} /></button></div>
      <div className="sidebar-footer"><Leaf size={14} />轻轻记录，慢慢喜欢。<span>本地私藏 · 1.2</span></div>
    </aside>

    <div className="main-shell"><header className="topbar"><span className="desktop-breadcrumb">我的小天地 <ChevronRight size={13} /> {tab === 'closet' ? '我的穿搭' : tab === 'backup' ? '备份与恢复' : '使用小贴士'}</span><span className="mobile-brand"><Shirt size={21} />私享衣橱</span><span className="local-badge">{online ? <LockKeyhole size={13} /> : <WifiOff size={13} />}{online ? '照片仅存本机' : '正在离线使用'}</span></header>
      <main className="content">
        {(needRefresh || swError) && <div className="info-banner">{swError || '衣橱有新版本，保存好当前编辑后即可更新。'}{needRefresh && <button disabled={Boolean(busy) || uploading || Boolean(selected) || Boolean(incoming)} onClick={() => updateServiceWorker(true)}>更新应用</button>}</div>}
        {tab === 'closet' && <><div className="page-heading"><div><p className="eyebrow">一日一搭，一点喜欢</p><h1>我的穿搭<span className="heading-dot">.</span></h1><p className="subtitle">把喜欢的搭配，留给下一次出门的自己。</p></div><button className="button primary add-desktop" onClick={add} disabled={Boolean(busy)}><Plus size={18} />记录新穿搭</button></div>
          <section className="intro-strip"><span className="intro-symbol"><Heart size={22} strokeWidth={1.4} /></span><div><strong>你的风格，值得被收藏。</strong><p>逛街时找灵感，出门前翻一翻，每一身都有迹可循。</p></div><span className="intro-flower" aria-hidden="true">✳</span></section>
          <form className="closet-search" role="search" aria-label="备注搜索" onSubmit={event => event.preventDefault()}>
            <Search size={18} aria-hidden="true" /><input ref={searchRef} type="search" aria-label="搜索备注" placeholder="搜索备注，如：白色 针织衫" value={query} maxLength={200} enterKeyHint="search" autoComplete="off" onChange={event => { setQuery(event.target.value); setLimit(60) }} />
            {query && <button type="button" className="icon-button" aria-label="清空搜索" onClick={() => { setQuery(''); setLimit(60); searchRef.current?.focus() }}><X size={17} /></button>}
          </form>
          <div className="search-summary"><span>只搜索备注 · 多个关键词用空格分开</span>{terms.length > 0 && <span role="status" aria-live="polite">找到 {filtered.length} 条记录</span>}</div>
          <section className="record-filters" aria-label="类型与季节筛选"><div className="filter-row" role="group" aria-label="按类型筛选"><span className="filter-row-label">类型</span><button aria-pressed={kind === null} className={kind === null ? 'selected' : ''} onClick={() => { setKind(null); setLimit(60) }}>全部类型</button>{KINDS.map(option => <button key={option.value} aria-pressed={kind === option.value} className={kind === option.value ? 'selected' : ''} onClick={() => { setKind(option.value); setLimit(60) }}>{option.label}</button>)}</div>
            <div className="filter-row" role="group" aria-label="按季节筛选"><span className="filter-row-label">季节</span><button aria-pressed={season === null} className={season === null ? 'selected' : ''} onClick={() => { setSeason(null); setLimit(60) }}>全部季节</button>{SEASONS.map(item => <button key={item} aria-pressed={season === item} className={season === item ? 'selected' : ''} onClick={() => { setSeason(item); setLimit(60) }}>{item}</button>)}</div>
          </section>
          <div className="collection-toolbar"><div className="category-filters" aria-label="按分类筛选">{[null, ...categories].map(item => <button key={item === null ? 'all' : `category:${item}`} aria-pressed={category === item} className={category === item ? 'selected' : ''} onClick={() => { setCategory(item); setLimit(60) }}>{item ?? '全部'}{item === null && <span>{outfits?.length ?? 0}</span>}</button>)}</div><span className="sort-label">最新收录在前</span></div>
          {!outfits ? <div className="empty-state"><LoaderCircle className="spin" size={24} /><p>正在打开你的衣橱…</p></div> : filtered.length === 0 && outfits.length > 0 ? <section className="empty-state filter-empty"><Shirt size={36} strokeWidth={1} /><h2>{terms.length > 0 ? '没有找到相关备注' : '这个组合里，还没有记录'}</h2><p>{terms.length > 0 ? '试试其他关键词，或放宽类型、季节和分类筛选。' : '换个类型、季节或分类，看看其他喜欢的衣服。'}</p><button className="button secondary" onClick={clearFilters}>清除筛选，查看全部</button></section> : filtered.length === 0 ? <section className="empty-state"><span className="empty-kicker">从一张喜欢的照片开始</span><EmptyIllustration /><h2>让今天的穿搭，成为明天的灵感</h2><p>添加一张穿搭照片，记下搭配的小心思。<br />属于你的风格日记，就从这里开始。</p><button className="button primary" onClick={add} disabled={Boolean(busy)}><Plus size={18} />添加第一张穿搭</button><span className="empty-privacy"><ShieldCheck size={14} />无需注册 · 不上传云端 · 离线也能看</span></section>
            : <><div className="photo-grid">{filtered.slice(0, limit).map(outfit => <PhotoCard key={outfit.id} outfit={outfit} open={() => setSelected(outfit)} />)}</div>{filtered.length > limit && <button className="button secondary load-more" onClick={() => setLimit(limit + 60)}>再看 60 张穿搭</button>}<p className="collection-end">— {filtered.length} 份属于自己的喜欢 —</p></>}
          <div className="bottom-tip"><Archive size={16} /><p>照片和备注只在本机。换手机、清理浏览器前，记得导出完整备份。</p><button onClick={() => switchTab('backup')}>去备份 <ArrowRight size={14} /></button></div>
          {Boolean(outfits?.length) && <button className="mobile-add button primary" aria-label="记录新穿搭" onClick={add} disabled={Boolean(busy)}><Plus size={23} />记录穿搭</button>}
        </>}

        {tab === 'backup' && <><div className="page-heading"><div><p className="eyebrow">把喜欢，好好珍藏</p><h1>备份与恢复<span className="heading-dot">.</span></h1><p className="subtitle">照片与所有记录，一起带走，一起找回。</p></div><span className="page-icon"><Archive size={30} strokeWidth={1.3} /></span></div>
          <div className="warning-banner"><ShieldCheck size={22} /><div><strong>本地保存很私密，定期备份更安心。</strong><p>数据不会自动跨设备同步。清理网站数据、卸载主屏幕应用或更换手机，都可能让衣橱丢失。请把备份存到「文件」或电脑中，并保留至少两份。</p></div></div>
          <div className="backup-stats"><div><Images size={19} /><strong>{outfits?.length ?? 0}<small> 张穿搭</small></strong><span>含类型、季节与分类</span></div><div><HardDrive size={19} /><strong>{size(totalBytes)}</strong><span>照片与缩略图容量</span></div><div><ShieldCheck size={19} /><strong className="status-text">{backedUp ? '已生成校验备份' : '有内容待备份'}</strong><span>{values.lastBackupAt ? `上次生成：${date(values.lastBackupAt)}` : '还没有生成过备份'}</span></div></div>
          <div className="backup-columns"><section className="panel backup-panel"><div className="panel-icon"><ArrowDownToLine size={24} strokeWidth={1.5} /></div><span className="step-label">01 · 留一份安心</span><h2>导出完整备份</h2><p>一个 ZIP 文件，包含衣橱内全部照片、缩略图、备注、分类、类型与季节。生成后会自动逐张校验。</p><button className="button primary full" disabled={Boolean(busy) || !outfits} onClick={() => perform(async () => {
            const result = await createBackup(db, setBusy)
            setBackup(result)
            await db.settings.bulkPut([{ key: 'lastBackupAt', value: result.exportedAt }, { key: 'backupRevision', value: result.revision }])
            return '完整备份已校验，请点击下载并保存到「文件」'
          }, '正在准备备份…')}><Archive size={17} />生成完整备份</button>
            {backup && backupUrl && <div className="backup-ready"><strong><Check size={16} />{backup.count} 张穿搭，全部校验通过</strong><p>{size(backup.blob.size)} · 还需要点击下方按钮保存</p><a className="button secondary full" href={backupUrl} download={filename}><Download size={17} />下载 ZIP 备份</a>{typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([backup.blob], filename, { type: 'application/zip' })] }) && <button className="text-button" disabled={Boolean(busy)} onClick={() => perform(async () => { await navigator.share({ files: [new File([backup.blob], filename, { type: 'application/zip' })], title: '私享衣橱完整备份' }) })}>分享 / 存储到「文件」 <ArrowRight size={15} /></button>}</div>}
            <p className="micro">“已生成”不代表已存好。请确认在「文件」中找得到 ZIP。备份未加密，请妥善保存。</p></section>
          <section className="panel backup-panel"><div className="panel-icon sage"><ArrowUpFromLine size={24} strokeWidth={1.5} /></div><span className="step-label">02 · 把喜欢带回来</span><h2>从备份恢复</h2><p>选择之前导出的 ZIP 文件。检查照片和文字完整无误后，再确认导入到这台设备。</p><label className={`button secondary full file-label ${busy ? 'disabled' : ''}`}><ArrowUpFromLine size={17} />选择备份文件<input aria-label="选择备份文件" type="file" accept=".zip,application/zip,application/x-zip-compressed" disabled={Boolean(busy)} onChange={event => {
            const file = event.target.files?.[0]; event.target.value = ''; if (!file) return
            void perform(async () => { const result = await readBackup(file, setBusy); setImportMode('merge'); setReplaceConfirm(false); setIncoming(result) }, '正在校验备份…')
          }} /></label><p className="micro">默认合并已有衣橱；也可以在下一步选择完整替换。检查失败不会修改任何本机数据。</p></section></div>
          <section className="panel storage-panel"><div><h3>让本地存储更稳定</h3><p>{persistent === true ? '浏览器已授予持久存储，可减少自动回收的风险。主动清理网站数据仍会删除照片。' : '可以请求浏览器尽量保留本机数据；是否允许由 Safari 决定，不能替代备份。'}</p><p className="micro">首版衣橱容量：250 MB / 3000 张，确保全部内容可装入一个完整备份。</p>{storage?.quota && <p className="micro">当前站点已用 {size(storage.usage ?? 0)} / 浏览器估算上限 {size(storage.quota)}（并非可用空间保证）</p>}</div><button className="button secondary" disabled={Boolean(busy) || persistent === true} onClick={() => perform(async () => {
            if (!navigator.storage?.persist) return '当前浏览器不支持主动申请持久存储，请坚持定期备份。'
            const granted = await navigator.storage.persist(); setPersistent(granted)
            return granted ? '浏览器已允许持久存储，仍请定期备份' : '浏览器暂未允许持久存储，建议添加到主屏幕并定期备份'
          })}>{persistent ? <Check size={16} /> : <HardDrive size={16} />}{persistent ? '已获允许' : '申请保留数据'}</button></section>
        </>}

        {tab === 'help' && <><div className="page-heading"><div><p className="eyebrow">用起来，很简单</p><h1>使用小贴士<span className="heading-dot">.</span></h1><p className="subtitle">一个只为记录穿搭而生的小小衣橱。</p></div><span className="page-icon"><Leaf size={31} strokeWidth={1.3} /></span></div>
          <section className="panel install-panel"><span className="panel-icon"><Smartphone size={25} /></span><div><h2>把衣橱，放进 iPhone 主屏幕</h2><p>用 Safari 打开正式网址 → 轻点「分享」→「添加到主屏幕」→「添加」。以后像打开 App 一样打开它。</p><p className="micro">请在主屏幕应用中添加和使用照片。Safari 页面和主屏幕应用的存储可能独立；迁移时用备份导入。</p><span className={`offline-status ${cached ? 'ready' : ''}`}>{cached ? <Check size={15} /> : <LoaderCircle size={15} />}{cached ? '离线资源已就绪，可开启飞行模式验证' : import.meta.env.DEV ? '开发模式不启用离线缓存，请用构建预览验证' : '请保持联网，等待离线资源缓存完成'}</span></div></section>
          <div className="help-grid">{[
            ['01', '记下一份喜欢', '在「我的穿搭」点击添加照片，选择「单品」或「搭配」，勾选适合的春夏秋冬（可多选），再写备注、选分类。一次可选 12 张，共用这次填写的信息，保存后可分别修改。'],
            ['02', '按类型、季节与分类回看', '首页可以叠加筛选，例如「单品 + 秋 + 通勤」。点开照片，可以修改类型、季节、备注和分类。旧记录默认是「搭配」，季节暂未标记；可随时补上。'],
            ['查找', '用备注找回一份喜欢', '搜索框只搜索备注。例如输入「白色 针织」，会找到备注中同时包含这两个词的记录，不区分英文字母大小写。搜索可以叠加类型、季节和分类筛选，离线也能使用。'],
            ['03', 'iPhone 照片也可以', '支持 JPG、PNG、WebP、HEIC / HEIF 静态照片，会按方向处理为 JPEG，并生成缩略图。保留最长边 1920 像素的浏览版本，原始相片请继续保留在系统相册。Live Photo 只保存静态画面。'],
            ['04', '没网也能翻衣橱', '首次联网打开并等待“离线资源已就绪”后，可离线查看、添加、编辑和备份。首次离线前，建议在主屏幕应用中打开一次，再开启飞行模式重新打开验证。'],
            ['05', '给美好留一份备份', '去「备份与恢复」生成 ZIP，再点击下载或存到「文件」。定期复制到电脑或其他安全位置。备份含处理后的所有照片、缩略图、备注、分类、类型与季节，不包含系统相册原始文件。'],
            ['06', '换手机这样搬家', '旧手机导出并保存 ZIP → 新手机打开同一个正式网址并添加到主屏幕 → 在主屏幕应用里选择备份并恢复。先确认照片和备注齐全，再处理旧手机数据。'],
          ].map(([number, title, text]) => <section className="panel help-card" key={number}><span>{number}</span><h3>{title}</h3><p>{text}</p></section>)}</div><p className="help-footnote"><LockKeyhole size={14} />没有账号，没有云端照片库。所有图片处理都在你的设备上完成。</p>
        </>}
      </main><footer className="page-footer">私享衣橱 <span>·</span> 收藏穿搭，也收藏心情 <Heart size={12} /></footer>
    </div>

    <nav className="mobile-nav" aria-label="手机主导航">{([['closet', Images, '我的穿搭'], ['backup', Archive, '备份恢复'], ['help', CircleHelp, '使用贴士']] as const).map(([key, Icon, label]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => switchTab(key)} aria-current={tab === key ? 'page' : undefined}><Icon size={21} /><span>{label}</span></button>)}</nav>

    {uploading && <Modal title="记录一身新穿搭" busy={Boolean(busy)} onClose={() => { if (!staged.length || confirm('照片还未保存，确定放弃这次添加吗？')) setUploading(false) }}>
      <div className="upload-body">{staged.length ? <><div className="staged-grid">{staged.map(item => <BlobImage key={item.outfit.id} blob={item.photo.thumbnail} alt="待保存的穿搭照片" />)}</div><p className="muted">已准备好 {staged.length} 张照片 · 保存后可分别编辑</p></> : <label className={`upload-zone ${busy ? 'disabled' : ''}`}><span className="upload-symbol"><Plus size={30} strokeWidth={1.2} /></span><strong>挑一张喜欢的自己</strong><span>从相册选择，或拍一张新照片</span><small>JPG / PNG / WebP / HEIC · 每张 ≤ 40 MB · 一次 ≤ 12 张</small><input type="file" aria-label="选择穿搭照片" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" multiple disabled={Boolean(busy)} onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void choosePhotos(files) }} /></label>}
        <RecordFields kind={uploadKind} seasons={uploadSeasons} onKindChange={setUploadKind} onSeasonsChange={setUploadSeasons} id="upload" />
        <CategoryInput value={uploadCategory} onChange={setUploadCategory} id="upload-categories" />
        <label className="field">穿搭备注 <span className="optional">选填，多张会使用同一份备注</span><textarea value={uploadNote} maxLength={4000} rows={3} placeholder="例如：米色针织衫 + 牛仔裤，周末散步刚刚好。" onChange={event => setUploadNote(event.target.value)} /></label>
        <p className="micro"><LockKeyhole size={13} />图片仅在本机处理和保存，不会上传。</p>
        <button className="button primary full" disabled={Boolean(busy) || !staged.length} onClick={() => perform(async () => {
          await saveOutfits(staged.map(item => ({ ...item, outfit: { ...item.outfit, note: uploadNote, category: uploadCategory.trim() || '未分类', kind: uploadKind, seasons: uploadSeasons } })))
          setUploading(false); setStaged([]); clearFilters()
          return `已收好 ${staged.length} 张新穿搭，记得定期备份`
        })}><Check size={18} />{staged.length ? `收进衣橱 · ${staged.length} 张` : '选好照片后收进衣橱'}</button>
      </div>
    </Modal>}
    {selected && <Detail key={selected.id} outfit={selected} onClose={() => setSelected(null)} busy={Boolean(busy)} perform={perform} />}
    {incoming && <Modal title="备份已校验，确认恢复" busy={Boolean(busy)} onClose={() => setIncoming(null)}><div className="import-body"><div className="import-summary"><ShieldCheck size={32} /><strong>{incoming.items.length} 张穿搭</strong><p>照片、文字、分类、类型与季节均已通过检查</p><small>备份生成于 {date(incoming.manifest.exportedAt)}</small>{incoming.manifest.version === 1 && <p>旧版备份不含类型和季节：新增记录默认「搭配」，季节留空。</p>}</div><fieldset className="import-options"><legend>如何放进这台设备？</legend><label><input type="radio" checked={importMode === 'merge'} onChange={() => setImportMode('merge')} name="import-mode" /><span><strong>合并到现有衣橱 <em>推荐</em></strong><small>只添加缺少的穿搭。同编号记录保留本机的照片、备注、分类、类型与季节。</small></span></label><label><input type="radio" checked={importMode === 'replace'} onChange={() => setImportMode('replace')} name="import-mode" /><span><strong>完整替换本机衣橱</strong><small>删除本机全部 {outfits?.length ?? 0} 张，恢复为备份中的内容。</small></span></label></fieldset>{importMode === 'replace' && <label className="replace-warning"><input type="checkbox" checked={replaceConfirm} onChange={event => setReplaceConfirm(event.target.checked)} /><span>我确认舍弃本机现有衣橱，并已另存需要保留的内容。</span></label>}<button className={`button full ${importMode === 'replace' ? 'danger' : 'primary'}`} disabled={Boolean(busy) || (importMode === 'replace' && !replaceConfirm)} onClick={() => perform(async () => {
      const result = await restoreBackup(db, incoming, importMode)
      setIncoming(null); setBackup(null); clearFilters()
      return `恢复完成：新增 ${result.added} 张，保留本机同编号记录 ${result.skipped} 张`
    }, '正在恢复衣橱，请勿关闭页面…')}><ArrowUpFromLine size={17} />{importMode === 'replace' ? '确认替换并恢复' : '确认合并到衣橱'}</button></div></Modal>}

    {!uploading && !selected && !incoming && feedback}
  </div></FeedbackContext.Provider>
}
