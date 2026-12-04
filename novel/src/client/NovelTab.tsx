/**
 * Novel continuation workbench as a right-Sidebar tab of the current Session.
 *
 * 续写 submits one prompt into the Session the tab is mounted in and mirrors the
 * assistant text that Session streams back; the panel owns no Session, no Agent,
 * and no model route of its own, so a continuation inherits the conversation's
 * model, tools, and history. The chapter shelf is an optional local archive read
 * and written through plain host data routes.
 */
import { useCallback, useEffect, useState } from 'react'
import { createApi } from '../../../shared/workbench-kit.ts'
import { failureLine, useBridge, useBridgeSnapshot, type WorkbenchTabProps } from './workbench-props.ts'
import { novelPrompt } from './prompts.ts'

interface ShelfItem { name: string; title: string }

/** The JSON routes this workbench's host half serves. */
const api = createApi('/app-studio/novel')

/** The novel continuation tab body. */
export function NovelTab({ useSession, createBridge, t }: WorkbenchTabProps) {
  const bridge = useBridge(createBridge)
  const running = useSession(state => state.running)
  const stream = useBridgeSnapshot(bridge.text)

  const [tab, setTab] = useState<'write' | 'shelf'>('write')
  const [src, setSrc] = useState('')
  const [words, setWords] = useState(300)
  const [style, setStyle] = useState('')
  const [error, setError] = useState('')
  const [shelf, setShelf] = useState<ShelfItem[]>([])
  const [naming, setNaming] = useState(false)
  const [title, setTitle] = useState('')
  const [saved, setSaved] = useState('')

  const loadShelf = useCallback(async () => {
    const r = await api.get<ShelfItem[]>('/list')
    if (Array.isArray(r)) setShelf(r)
  }, [])
  useEffect(() => { void loadShelf() }, [loadShelf])

  const start = useCallback(async () => {
    const text = src.trim()
    if (!text || running) return
    setError('')
    setSaved('')
    setNaming(false)
    const outcome = await bridge.send(novelPrompt(text, words, style.trim()))
    if (!outcome.ok) setError(failureLine(t, outcome))
  }, [bridge, running, src, style, t, words])

  const cancel = useCallback(async () => {
    const outcome = await bridge.cancel()
    if (!outcome.ok) setError(failureLine(t, outcome))
  }, [bridge, t])

  const append = useCallback(() => {
    if (!stream) return
    setSrc(current => (current ? `${current}\n\n${stream}` : stream))
  }, [stream])

  const copy = useCallback(() => {
    if (stream) void navigator.clipboard?.writeText(stream)
  }, [stream])

  const save = useCallback(async () => {
    if (!stream) { setSaved(t('novel.saveEmpty')); return }
    const name = title.trim()
    if (!name) return
    const r = await api.post<{ ok?: boolean; error?: string }>('/save', { title: name, body: stream })
    if ('__err' in r) setSaved(`${t('novel.saveFailed')}: ${r.__err}`)
    else if (r.ok) { setSaved(t('novel.saved')); setNaming(false); setTitle(''); void loadShelf() }
    else setSaved(`${t('novel.saveFailed')}: ${r.error ?? ''}`)
  }, [loadShelf, stream, t, title])

  const openItem = useCallback(async (name: string) => {
    const d = await api.get<{ text?: string }>('/open?name=' + encodeURIComponent(name))
    if ('__err' in d) { setError(`${t('error.request')}: ${d.__err}`); return }
    if (!d.text) return
    setSrc(d.text)
    setError('')
    setSaved('')
    setNaming(false)
    setTab('write')
  }, [t])

  return (
    <div className="wb">
      <div className="seg">
        <button className={tab === 'write' ? 'on' : ''} onClick={() => { setTab('write') }}>{t('novel.write')}</button>
        <button className={tab === 'shelf' ? 'on' : ''} onClick={() => { setTab('shelf'); void loadShelf() }}>{t('novel.shelf')}</button>
        <span className="grow" />
        <button className="btn g sm" onClick={() => { void loadShelf() }}>{t('action.refresh')}</button>
      </div>

      {tab === 'write' ? (
        <div className="pane">
          <h4>{t('novel.source')}</h4>
          <textarea className="grow" rows={8} value={src} placeholder={t('novel.sourcePlaceholder')} onChange={(e) => { setSrc(e.target.value) }} />
          <div className="row">
            <input type="number" min={50} max={3000} value={words} style={{ width: 92 }} aria-label={t('novel.words')} title={t('novel.words')} onChange={(e) => { setWords(Number(e.target.value) || 300) }} />
            <input className="grow" value={style} placeholder={t('novel.stylePlaceholder')} aria-label={t('novel.style')} onChange={(e) => { setStyle(e.target.value) }} />
          </div>
          <div className="row">
            <button className="btn" onClick={() => { void start() }} disabled={running || !src.trim()}>{running ? t('novel.continuing') : t('novel.continue')}</button>
            <button className="btn g sm" onClick={() => { void cancel() }} disabled={!running}>{t('action.cancel')}</button>
            <button className="btn g sm" onClick={() => { setSrc(''); setError(''); setSaved(''); setNaming(false) }}>{t('action.clear')}</button>
          </div>
          {error && <div className="err">⚠ {error}</div>}
          <h4>{t('novel.result')}</h4>
          <div className="result">{stream || <span className="muted">{t('novel.resultEmpty')}</span>}</div>
          <div className="row">
            <button className="btn g sm" onClick={append} disabled={!stream}>{t('novel.append')}</button>
            <button className="btn g sm" onClick={copy} disabled={!stream}>{t('novel.copy')}</button>
            <button className="btn sm" onClick={() => { if (stream) setNaming(true); else setSaved(t('novel.saveEmpty')) }} disabled={!stream}>{t('novel.save')}</button>
          </div>
          {naming && (
            <div className="row">
              <input className="grow" value={title} placeholder={t('novel.savePrompt')} aria-label={t('novel.savePrompt')} onChange={(e) => { setTitle(e.target.value) }} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} />
              <button className="btn sm" onClick={() => { void save() }} disabled={!title.trim()}>{t('novel.save')}</button>
              <button className="btn g sm" onClick={() => { setNaming(false) }}>{t('action.cancel')}</button>
            </div>
          )}
          {saved && <div className="muted">{saved}</div>}
        </div>
      ) : (
        <div className="pane scroll card">
          <h4>{t('novel.shelfTitle')}</h4>
          {shelf.length === 0
            ? <div className="empty">{t('novel.shelfEmpty')}</div>
            : shelf.map((item) => (
              <div className="row" key={item.name} style={{ borderBottom: '1px solid rgba(128,128,128,.16)', padding: '8px 2px' }}>
                <span className="grow">{item.title}</span>
                <button className="btn g sm" onClick={() => { void openItem(item.name) }}>{t('novel.open')}</button>
              </div>
            ))}
        </div>
      )}
    </div>
  )
}
