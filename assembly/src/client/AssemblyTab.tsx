/**
 * App Studio assembly workbench as a right-Sidebar tab of the current Session.
 *
 * The tab is a view onto the Session it is mounted in: a requirement becomes one
 * prompt submitted into that Session, and the reply the Session writes is read
 * back here. The workbench owns no conversation of its own — the main
 * transcript stays the only place to talk — and it never creates an Agent. Views:
 * 模块 / 装配 / 应用.
 */
import { useCallback, useEffect, useState } from 'react'
import { createApi } from '../../../shared/workbench-kit.ts'
import { failureLine, useBridge, useBridgeSnapshot, type WorkbenchTabProps } from './workbench-props.ts'
import { assemblyPrompt, launchPrompt } from './prompts.ts'

type Translate = WorkbenchTabProps['t']

interface ModuleView { id: string; name: string; version: string; kind: string; description: string; capabilities: string[]; dependencies: Array<{ moduleId: string; range: string }>; runtime?: { requiresLLM?: boolean; requiresCordis?: boolean; supportedModes?: string[] }; verified: boolean }
interface BlueprintView { id: string; name: string; domain: string; roles: string[]; entities: string[]; operations: unknown[]; pages: unknown[] }
interface PlanView { blueprint: string; matched: Array<{ capability: string; moduleId: string; version: string }>; missing: Array<{ capability: string; suggestion: string }>; order: string[]; warnings: unknown[]; lockfile: Array<{ moduleId: string; version: string; integrity?: string }>; graph: { nodes: Array<{ id: string; version: string; kind: string; layer: number; verified: boolean }>; edges: Array<{ from: string; to: string }> } }
interface AppView { name: string; app: string; dir: string; modules: string[] }

/** The JSON routes this workbench's host half serves. */
const api = createApi('/app-studio/api')

const VIEWS = ['modules', 'assemble', 'apps'] as const
type ViewId = (typeof VIEWS)[number]

/** The App Studio assembly tab body. */
export function AssemblyTab({ useSession, createBridge, t }: WorkbenchTabProps) {
  const bridge = useBridge(createBridge)
  const running = useSession(state => state.running)
  const reply = useBridgeSnapshot(bridge.text)
  const [view, setView] = useState<ViewId>('assemble')
  const [notice, setNotice] = useState('')

  const [modules, setModules] = useState<ModuleView[]>([])
  const [mFilter, setMFilter] = useState('')
  const [mSel, setMSel] = useState<ModuleView | null>(null)
  const [blueprints, setBlueprints] = useState<BlueprintView[]>([])

  const [requirement, setRequirement] = useState('')
  const [bp, setBp] = useState('contract-management')
  const [plan, setPlan] = useState<PlanView | null>(null)
  const [planBusy, setPlanBusy] = useState(false)

  const [apps, setApps] = useState<AppView[]>([])

  const loadModules = useCallback(async () => { const r = await api.get<ModuleView[]>('/modules'); if (Array.isArray(r)) setModules(r) }, [])
  const loadBlueprints = useCallback(async () => { const r = await api.get<BlueprintView[]>('/blueprints'); if (Array.isArray(r)) setBlueprints(r) }, [])
  const loadApps = useCallback(async () => { const r = await api.get<AppView[]>('/apps'); if (Array.isArray(r)) setApps(r) }, [])

  useEffect(() => { void loadModules(); void loadBlueprints(); void loadApps() }, [loadModules, loadBlueprints, loadApps])

  const submit = useCallback(async (prompt: string): Promise<boolean> => {
    setNotice('')
    const outcome = await bridge.send(prompt)
    if (!outcome.ok) { setNotice(failureLine(t, outcome)); return false }
    return true
  }, [bridge, t])

  const ask = useCallback(async () => {
    const text = requirement.trim()
    if (text === '' || running) return
    if (await submit(assemblyPrompt(text))) setRequirement('')
  }, [requirement, running, submit])

  const assemble = useCallback(async () => {
    setPlanBusy(true); setNotice('')
    const r = await api.get<PlanView>('/assemble?blueprint=' + encodeURIComponent(bp))
    if ('__err' in r) setNotice(`${t('assemble.failed')}: ${r.__err}`)
    else setPlan(r)
    setPlanBusy(false)
  }, [bp, t])

  const generate = useCallback(async () => {
    setNotice('')
    const r = await api.post<{ name?: string; dir?: string; error?: string }>('/generate', { blueprint: bp })
    if ('__err' in r) setNotice(`${t('assemble.failed')}: ${r.__err}`)
    else if (r.error) setNotice(`${t('assemble.failed')}: ${r.error}`)
    else { setNotice(t('assemble.generated', { name: r.name ?? '', dir: r.dir ?? '' })); void loadApps() }
  }, [bp, loadApps, t])

  const startApp = useCallback((app: AppView) => { void submit(launchPrompt(app.app, app.dir)) }, [submit])

  return (
    <div className="wb">
      <div className="seg">
        {VIEWS.map((id) => <button key={id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>{t(`view.${id}`)}</button>)}
        <span className="grow" />
        <button className="btn g sm" onClick={() => { void loadModules(); void loadBlueprints(); void loadApps() }}>{t('action.refresh')}</button>
      </div>
      {view === 'modules' && <ModulesView modules={modules} filter={mFilter} setFilter={setMFilter} sel={mSel} setSel={setMSel} t={t} />}
      {view === 'assemble' && (
        <div className="pane">
          <h4>{t('requirement.label')}</h4>
          <textarea
            rows={3}
            value={requirement}
            placeholder={t('requirement.placeholder')}
            onChange={(e) => setRequirement(e.target.value)}
            onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') void ask() }}
          />
          <div className="row">
            <button className="btn" onClick={() => { void ask() }} disabled={running || requirement.trim() === ''}>{running ? t('status.running') : t('requirement.submit')}</button>
            <span className="muted grow">{t('requirement.hint')}</span>
          </div>
          {reply !== '' && (
            <>
              <h4>{t('requirement.result')}</h4>
              <div className="result">{reply}</div>
            </>
          )}
          <div className="row">
            <select className="grow" value={bp} onChange={(e) => { setBp(e.target.value); setPlan(null) }} aria-label={t('assemble.blueprint')}>
              {blueprints.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              {blueprints.length === 0 && <option value="contract-management">contract-management</option>}
            </select>
            <button className="btn g" onClick={() => { void assemble() }} disabled={planBusy}>{planBusy ? t('assemble.running') : t('assemble.run')}</button>
            <button className="btn" onClick={() => { void generate() }}>{t('assemble.generate')}</button>
          </div>
          {notice && <div className="muted">{notice}</div>}
          {plan ? <PlanRender plan={plan} t={t} /> : <div className="empty">{t('assemble.empty')}</div>}
        </div>
      )}
      {view === 'apps' && (
        <div className="pane">
          {notice && <div className="muted">{notice}</div>}
          <AppsView apps={apps} onStart={startApp} t={t} />
        </div>
      )}
    </div>
  )
}

function ModulesView({ modules, filter, setFilter, sel, setSel, t }: { modules: ModuleView[]; filter: string; setFilter: (v: string) => void; sel: ModuleView | null; setSel: (m: ModuleView | null) => void; t: Translate }) {
  const q = filter.toLowerCase()
  const list = modules.filter((m) => !q || [m.id, m.name, m.description, m.capabilities.join(' ')].join(' ').toLowerCase().includes(q))
  return (
    <div className="pane">
      <input placeholder={t('modules.search')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      <div className="muted">{t('modules.count', { shown: String(list.length), total: String(modules.length) })}</div>
      <div className="scroll">
        <div className="grid">
          {list.map((m) => (
            <div key={m.id} className="card click" onClick={() => setSel(m)}>
              <h4>{m.name}</h4>
              <div className="muted" style={{ fontFamily: 'monospace', fontSize: 12 }}>{m.id}</div>
              <div className="muted" style={{ margin: '6px 0', minHeight: 30 }}>{m.description}</div>
              <span className="pill kind">{m.kind}</span><span className="pill">{m.version}</span>
              {m.verified ? <span className="pill ok">{t('modules.verified')}</span> : <span className="pill warn">{t('modules.unverified')}</span>}
            </div>
          ))}
          {list.length === 0 && <div className="empty">{t('modules.empty')}</div>}
        </div>
      </div>
      {sel && (
        <div className="card">
          <div className="row"><h4 className="grow" style={{ margin: 0 }}>{sel.name}</h4><button className="btn g sm" onClick={() => setSel(null)}>{t('action.close')}</button></div>
          <div className="muted" style={{ fontFamily: 'monospace' }}>{sel.id} · {sel.version}</div>
          <div style={{ margin: '8px 0' }}>{sel.capabilities.map((c) => <span key={c} className="pill">{c}</span>)}</div>
          <div className="muted">{t('modules.dependencies')}：{sel.dependencies.length ? sel.dependencies.map((d) => `${d.moduleId} ${d.range}`).join(', ') : t('modules.none')}</div>
          <div className="muted">{t('modules.requiresLlm')}：{sel.runtime?.requiresLLM ? t('modules.yes') : t('modules.no')} · {t('modules.requiresCordis')}：{sel.runtime?.requiresCordis ? t('modules.yes') : t('modules.no')} · {t('modules.modes')}：{(sel.runtime?.supportedModes ?? []).join('/') || '—'}</div>
        </div>
      )}
    </div>
  )
}

function PlanRender({ plan, t }: { plan: PlanView; t: Translate }) {
  const layers = [...new Set(plan.graph.nodes.map((n) => n.layer))].sort((a, b) => a - b)
  return (
    <div className="scroll">
      <div className="stat">
        <div className="box"><b className="ok">{plan.matched.length}</b><span>{t('plan.matched')}</span></div>
        <div className="box"><b className={plan.missing.length ? 'warn' : ''}>{plan.missing.length}</b><span>{t('plan.missing')}</span></div>
        <div className="box"><b>{plan.order.length}</b><span>{t('plan.modules')}</span></div>
        <div className="box"><b className={plan.warnings.length ? 'warn' : ''}>{plan.warnings.length}</b><span>{t('plan.warnings')}</span></div>
      </div>
      <div className="card" style={{ margin: '10px 0' }}>
        <h4>{t('plan.layers')}</h4>
        {layers.map((l) => (
          <div className="layer" key={l}>
            <span className="layertag">L{l}</span>
            {plan.graph.nodes.filter((n) => n.layer === l).map((n) => <span key={n.id} className="pill" title={n.kind + ' ' + n.version}>{n.id}</span>)}
          </div>
        ))}
      </div>
      <div className="card" style={{ marginBottom: 10 }}>
        <h4>{t('plan.capability')} → {t('plan.module')}</h4>
        <table><thead><tr><th>{t('plan.capability')}</th><th>{t('plan.module')}</th><th>{t('plan.version')}</th></tr></thead>
          <tbody>{plan.matched.map((m, i) => <tr key={i}><td style={{ fontFamily: 'monospace' }}>{m.capability}</td><td>{m.moduleId}</td><td className="muted">{m.version}</td></tr>)}</tbody></table>
      </div>
      {plan.missing.length > 0 && (
        <div className="card" style={{ marginBottom: 10 }}>
          <h4 className="warn">{t('plan.missingTitle')}</h4>
          {plan.missing.map((m, i) => <div key={i} className="muted"><span style={{ color: '#c98a12' }}>{m.capability}</span> ← {m.suggestion}</div>)}
        </div>
      )}
    </div>
  )
}

function AppsView({ apps, onStart, t }: { apps: AppView[]; onStart: (app: AppView) => void; t: Translate }) {
  if (apps.length === 0) return <div className="empty">{t('apps.empty')}</div>
  return (
    <div className="scroll card">
      <table><thead><tr><th>{t('apps.name')}</th><th>{t('apps.dir')}</th><th>{t('apps.modules')}</th><th>{t('apps.actions')}</th></tr></thead>
        <tbody>{apps.map((a) => (
          <tr key={a.name}>
            <td style={{ fontFamily: 'monospace' }}>{a.app}</td>
            <td className="muted" style={{ fontFamily: 'monospace' }}>{a.dir}</td>
            <td className="muted">{(a.modules ?? []).length}</td>
            <td><button className="btn sm" onClick={() => onStart(a)}>{t('apps.start')}</button></td>
          </tr>
        ))}</tbody></table>
      <div className="muted">{t('apps.note')}</div>
    </div>
  )
}
