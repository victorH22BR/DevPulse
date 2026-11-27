import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import {
  Activity, AlertTriangle, ArrowDownToLine, ArrowUpRight, Check, ChevronDown, CircleHelp,
  Clock3, ExternalLink, Gauge, LayoutDashboard, Menu, MoreHorizontal, Pencil, Plus,
  RefreshCw, Search, Server, Settings, ShieldCheck, Trash2, X, Zap,
} from 'lucide-react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, isDemo, type Check as CheckRow, type Dashboard, type Incident, type Monitor, type Status } from './api'

const navItems = [
  { path: '/', label: 'Dashboard', icon: LayoutDashboard },
  { path: '/monitors', label: 'Monitors', icon: Activity },
  { path: '/incidents', label: 'Incidents', icon: AlertTriangle },
  { path: '/history', label: 'History', icon: Clock3 },
]
const stamp = (value: string | null) => value ? new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never checked'
const ago = (value: string | null) => {
  if (!value) return 'Waiting for first check'
  const sec = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000))
  if (sec < 60) return `${sec}s ago`
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  return `${Math.floor(sec / 3600)}h ago`
}
const duration = (seconds: number) => seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m`

function StatusPill({ status }: { status: Status }) {
  return <span className={`status status-${status.toLowerCase()}`}><i />{status.toLowerCase()}</span>
}

function MonitorDialog({ monitor, onClose, onSave }: { monitor?: Monitor; onClose: () => void; onSave: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const formRef = useRef<HTMLFormElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose }, [onClose])
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const form = formRef.current
    const focusable = () => form?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]')
    focusable()?.item(0)?.focus()
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
      }
      if (event.key === 'Tab') {
        const items = focusable()
        if (!items?.length) return
        if (event.shiftKey && document.activeElement === items[0]) {
          event.preventDefault()
          items[items.length - 1].focus()
        } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
          event.preventDefault()
          items[0].focus()
        }
      }
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('keydown', handleKey)
      previousFocus?.focus()
    }
  }, [])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    const data = Object.fromEntries(new FormData(event.currentTarget))
    const body = { name: String(data.name), url: String(data.url), method: data.method, interval_seconds: Number(data.interval_seconds), timeout_seconds: Number(data.timeout_seconds), enabled: data.enabled === 'on' }
    try {
      if (monitor) await api.update(monitor.id, body)
      else await api.create(body)
      await onSave()
      onClose()
    }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save monitor') }
    finally { setBusy(false) }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
    <form ref={formRef} className="modal" onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="modal-head"><div><div className="eyebrow">MONITOR CONFIGURATION</div><h2 id="modal-title">{monitor ? 'Edit monitor' : 'Add a monitor'}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18}/></button></div>
      <label>Monitor name<input name="name" required minLength={1} maxLength={100} placeholder="Production API" defaultValue={monitor?.name}/></label>
      <label>Endpoint URL<input name="url" type="url" required placeholder="https://api.example.com/health" defaultValue={monitor?.url}/><small>Public HTTP and HTTPS endpoints only.</small></label>
      <div className="form-grid"><label>Method<select name="method" defaultValue={monitor?.method ?? 'GET'}><option>GET</option><option>POST</option></select></label><label>Check interval<select name="interval_seconds" defaultValue={monitor?.interval_seconds ?? 60}><option value="15">15 seconds</option><option value="30">30 seconds</option><option value="60">1 minute</option><option value="300">5 minutes</option><option value="900">15 minutes</option><option value="3600">1 hour</option></select></label></div>
      <label>Timeout<select name="timeout_seconds" defaultValue={monitor?.timeout_seconds ?? 10}><option value="3">3 seconds</option><option value="5">5 seconds</option><option value="10">10 seconds</option><option value="20">20 seconds</option><option value="30">30 seconds</option></select></label>
      <label className="toggle-row"><span><b>Monitoring active</b><small>Checks run automatically while enabled.</small></span><input type="checkbox" name="enabled" defaultChecked={monitor?.enabled ?? true}/></label>
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="modal-actions"><button type="button" className="button secondary" onClick={onClose}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : monitor ? 'Save changes' : 'Create monitor'}</button></div>
    </form>
  </div>
}

function App() {
  const [data, setData] = useState<Dashboard | null>(null)
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [history, setHistory] = useState<CheckRow[]>([])
  const [incidentsUnavailable, setIncidentsUnavailable] = useState(false)
  const [historyUnavailable, setHistoryUnavailable] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<Monitor | 'new' | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [toast, setToast] = useState('')
  const [mobileOpen, setMobileOpen] = useState(false)
  const [filterId, setFilterId] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const location = useLocation()

  const refresh = useCallback(async (first = false) => {
    if (first) setLoading(true)
    try {
      const [dashboardResult, incidentsResult, historyResult] = await Promise.allSettled([
        api.dashboard(),
        api.incidents(),
        location.pathname === '/history' ? api.history(filterId, start, end) : Promise.resolve(null),
      ] as const)
      const failures: string[] = []
      if (dashboardResult.status === 'fulfilled') setData(dashboardResult.value)
      else failures.push(`Dashboard: ${dashboardResult.reason instanceof Error ? dashboardResult.reason.message : 'Could not load dashboard data'}`)
      if (incidentsResult.status === 'fulfilled') {
        setIncidents(incidentsResult.value)
        setIncidentsUnavailable(false)
      } else {
        setIncidentsUnavailable(true)
        failures.push(`Incidents: ${incidentsResult.reason instanceof Error ? incidentsResult.reason.message : 'Could not load incidents'}`)
      }
      if (historyResult.status === 'fulfilled' && historyResult.value !== null) {
        setHistory(historyResult.value)
        setHistoryUnavailable(false)
      } else if (historyResult.status === 'rejected') {
        setHistoryUnavailable(true)
        failures.push(`History: ${historyResult.reason instanceof Error ? historyResult.reason.message : 'Could not load check history'}`)
      }
      setError(failures.join(' · '))
    } finally { if (first) setLoading(false) }
  }, [location.pathname, filterId, start, end])
  useEffect(() => { void refresh(true) }, [refresh])
  useEffect(() => { const timer = window.setInterval(() => void refresh(), 10000); return () => window.clearInterval(timer) }, [refresh])
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(''), 3200); return () => window.clearTimeout(t) }, [toast])

  const monitors = data?.monitors ?? []
  const monitoringPaused = monitors.length > 0 && monitors.every(monitor => !monitor.enabled)
  const pendingChecks = monitors.filter(monitor => monitor.enabled && monitor.current_status === 'UNKNOWN').length
  const systemStatus = !data || data.total_monitors === 0
    ? 'Waiting for monitors'
    : monitoringPaused
      ? 'Monitoring is paused'
      : data.offline_monitors > 0
      ? `${data.offline_monitors} service${data.offline_monitors === 1 ? '' : 's'} offline`
      : data.degraded_monitors > 0
        ? `${data.degraded_monitors} service${data.degraded_monitors === 1 ? '' : 's'} degraded`
        : pendingChecks > 0
          ? `${pendingChecks} service${pendingChecks === 1 ? '' : 's'} awaiting first check`
          : 'All systems operational'
  const hasCompletedCheck = data?.monitors.some(monitor => monitor.enabled && monitor.last_checked_at) ?? false
  const systemStatusTone = !data || data.total_monitors === 0 || monitoringPaused || pendingChecks > 0 && data.offline_monitors === 0 && data.degraded_monitors === 0
    ? 'live-neutral'
    : data.offline_monitors > 0
      ? 'live-offline'
      : data.degraded_monitors > 0 ? 'live-degraded' : ''
  const chartData = useMemo(() => (data?.latency_history ?? []).filter(p => p.latency_ms !== null).map(p => ({ ...p, time: new Date(p.checked_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), name: monitors.find(m => m.id === p.monitor_id)?.name ?? 'Monitor' })), [data, monitors])
  async function save() { await refresh(); setToast('Monitor saved successfully') }
  async function remove(monitor: Monitor) {
    if (!window.confirm(`Delete “${monitor.name}” and its check history?`)) return
    setBusyId(monitor.id)
    try { await api.remove(monitor.id); await refresh(); setToast('Monitor deleted') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not delete monitor') }
    finally { setBusyId(null) }
  }
  async function checkNow(monitor: Monitor) {
    setBusyId(monitor.id)
    try { await api.check(monitor.id); await refresh(); setToast(`Check completed for ${monitor.name}`) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Check failed') }
    finally { setBusyId(null) }
  }
  async function toggle(monitor: Monitor) {
    try { await api.update(monitor.id, { enabled: !monitor.enabled }); await refresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update monitor') }
  }
  const pageTitle = navItems.find(item => item.path === location.pathname)?.label ?? 'Settings'

  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen ? 'sidebar-open' : ''}`}>
      <NavLink to="/" className="brand" onClick={() => setMobileOpen(false)}><span className="brand-mark"><Activity size={20}/></span><span>dev<span className="brand-accent">pulse</span><small>API OBSERVABILITY</small></span></NavLink>
      <div className="workspace"><span className="workspace-avatar">V</span><span><b>Local workspace</b><small>Personal environment</small></span><ChevronDown size={15}/></div>
      <div className="nav-label">WORKSPACE</div><nav>{navItems.map(item => { const Icon = item.icon; return <NavLink end={item.path === '/'} key={item.path} to={item.path} onClick={() => setMobileOpen(false)} className={({isActive}) => `nav-item ${isActive ? 'nav-active' : ''}`}><Icon size={17}/><span>{item.label}</span>{item.path === '/incidents' && data?.offline_monitors ? <span className="nav-count">{data.offline_monitors}</span> : null}</NavLink> })}</nav>
      <div className="nav-label monitors-label">YOUR MONITORS <button aria-label="Add monitor" onClick={() => setDialog('new')}><Plus size={15}/></button></div>
      <div className="sidebar-monitors">{monitors.slice(0, 5).map(m => <NavLink to="/monitors" key={m.id} className="sidebar-monitor"><i className={`tiny-dot dot-${m.current_status.toLowerCase()}`}/><span>{m.name}</span></NavLink>)}{monitors.length === 0 && <span className="sidebar-empty">No monitors yet</span>}</div>
      <div className="sidebar-bottom"><NavLink to="/settings" className="nav-item"><Settings size={17}/>Settings</NavLink><div className="profile"><span className="profile-avatar">DP</span><span><b>DevPulse</b><small>Local instance</small></span><MoreHorizontal size={18}/></div></div>
    </aside>
    {mobileOpen && <button className="mobile-scrim" onClick={() => setMobileOpen(false)} aria-label="Close navigation"/>}
    <main className="main-area">
      <header className="topbar"><button className="mobile-menu icon-button" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu size={20}/></button><div className="breadcrumbs"><span>Workspace</span><span className="crumb-slash">/</span><b>{pageTitle}</b></div><div className="topbar-right">{isDemo && <span className="period-chip">DEMO · SAMPLE DATA</span>}<span className={`live-indicator ${systemStatusTone}`}><i/>{systemStatus}</span><span className="top-divider"/><button className="icon-button" aria-label="Help"><CircleHelp size={18}/></button><span className="top-avatar">V</span></div></header>
      <div className="content">
        <div className="page-heading"><div><div className="eyebrow">{location.pathname === '/' ? 'MONITORING OVERVIEW' : 'WORKSPACE'}</div><h1>{location.pathname === '/' ? 'Good morning' : pageTitle}<span className="heading-period">.</span></h1><p>{location.pathname === '/' ? 'Here’s the latest pulse across your services.' : pageTitle === 'Monitors' ? 'Manage endpoints and keep an eye on their health.' : pageTitle === 'Incidents' ? 'Track outages and service recoveries.' : 'Explore individual check results across your services.'}</p></div><div className="heading-actions"><span className="updated-label"><span className="live-dot"/>Live · refreshes every 10s</span>{location.pathname !== '/incidents' && location.pathname !== '/history' && <button className="button primary" onClick={() => setDialog('new')}><Plus size={16}/>Add monitor</button>}</div></div>
        {error && <div className="alert-error" role="alert"><AlertTriangle size={17}/><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss"><X size={16}/></button></div>}
        {loading ? <div className="loading-state"><span className="spinner"/>Connecting to your workspace…</div> : !data && error && (location.pathname === '/' || location.pathname === '/monitors') ? <><div className="empty-state" role="alert"><span className="empty-icon"><AlertTriangle size={22}/></span><h3>Dashboard data is unavailable</h3><p>Check the API connection and retry. The dashboard will show monitoring status when its data loads.</p><button className="button secondary" onClick={() => void refresh(true)}><RefreshCw size={16}/>Retry</button></div>{location.pathname === '/' && <IncidentsPage incidents={incidents} monitors={[]} unavailable={incidentsUnavailable}/>}</> : <Routes>
          <Route path="/" element={<DashboardPage data={data} monitors={monitors} chartData={chartData} onAdd={() => setDialog('new')} onEdit={m => setDialog(m)} onCheck={checkNow} onToggle={toggle} busyId={busyId} incidents={incidents} incidentsUnavailable={incidentsUnavailable}/>}/>
          <Route path="/monitors" element={<MonitorsPage monitors={monitors} onAdd={() => setDialog('new')} onEdit={m => setDialog(m)} onCheck={checkNow} onToggle={toggle} onDelete={remove} busyId={busyId}/>}/>
          <Route path="/incidents" element={<IncidentsPage incidents={incidents} monitors={monitors} unavailable={incidentsUnavailable}/>}/>
          <Route path="/history" element={<HistoryPage checks={history} monitors={monitors} unavailable={historyUnavailable} filterId={filterId} setFilterId={setFilterId} start={start} setStart={setStart} end={end} setEnd={setEnd} onApply={() => void refresh()} exportUrl={api.exportUrl(filterId, start, end)}/>}/>
          <Route path="/settings" element={<SettingsPage/>}/><Route path="*" element={<DashboardPage data={data} monitors={monitors} chartData={chartData} onAdd={() => setDialog('new')} onEdit={m => setDialog(m)} onCheck={checkNow} onToggle={toggle} busyId={busyId} incidents={incidents} incidentsUnavailable={incidentsUnavailable}/>}/>
        </Routes>}
      </div>
      <footer className="footer"><span className={hasCompletedCheck ? '' : 'footer-status-neutral'}><i/>{hasCompletedCheck ? 'DevPulse is monitoring your services' : pendingChecks ? 'Waiting for the first monitor check' : data?.total_monitors ? 'Monitoring is paused' : data ? 'Add a monitor to start tracking services' : 'Monitoring status unavailable'}</span><span>Open source · Local-first</span></footer>
    </main>
    {dialog && <MonitorDialog monitor={dialog === 'new' ? undefined : dialog} onClose={() => setDialog(null)} onSave={save}/>}
    {toast && <div className="toast"><Check size={16}/>{toast}</div>}
  </div>
}

function StatCard({label,value,detail,icon:Icon,tone='neutral'}:{label:string;value:string;detail:string;icon:typeof Activity;tone?:string}) {
  return <div className="stat-card"><div className="stat-top"><span>{label}</span><span className={`stat-icon ${tone}`}><Icon size={17}/></span></div><div className="stat-value">{value}</div><div className="stat-detail">{detail}</div></div>
}

function DashboardPage({data,monitors,chartData,onAdd,onEdit,onCheck,onToggle,busyId,incidents,incidentsUnavailable}:{data:Dashboard|null;monitors:Monitor[];chartData:object[];onAdd:()=>void;onEdit:(m:Monitor)=>void;onCheck:(m:Monitor)=>void;onToggle:(m:Monitor)=>void;busyId:number|null;incidents:Incident[];incidentsUnavailable:boolean}) {
  const pendingChecks = monitors.some(monitor => monitor.enabled && monitor.current_status === 'UNKNOWN')
  const monitoringPaused = monitors.length > 0 && monitors.every(monitor => !monitor.enabled)
  const health = monitoringPaused ? 'Monitoring paused' : (data?.offline_monitors ?? 0) > 0 ? 'Attention needed' : (data?.degraded_monitors ?? 0) > 0 ? 'Some services degraded' : pendingChecks ? 'Checks pending' : monitors.length ? 'All systems operational' : 'Awaiting monitors'
  return <>
    <section className={`health-banner ${data?.offline_monitors && !monitoringPaused ? 'health-warning' : ''}`}><span className="health-icon">{data?.offline_monitors && !monitoringPaused ? <AlertTriangle size={18}/> : <ShieldCheck size={19}/>}</span><div><b>{health}</b><span>{monitors.length ? `${data?.online_monitors ?? 0} of ${monitors.length} services are responding normally` : 'Add your first monitor to start tracking availability and latency.'}</span></div><span className="health-time">{monitoringPaused ? 'Monitoring is disabled' : data?.offline_monitors ? `${data.offline_monitors} offline` : pendingChecks ? 'Awaiting first checks' : 'Updated just now'} <ArrowUpRight size={15}/></span></section>
    <section className="stats-grid"><StatCard label="MONITORED SERVICES" value={String(data?.total_monitors ?? 0).padStart(2,'0')} detail={`${data?.online_monitors ?? 0} online · ${data?.offline_monitors ?? 0} offline`} icon={Server} tone="purple"/><StatCard label="AVERAGE UPTIME" value={data?.average_uptime == null ? '—' : `${data.average_uptime.toFixed(2)}%`} detail="Across all recorded checks" icon={ShieldCheck} tone="green"/><StatCard label="AVG. RESPONSE TIME" value={data?.average_latency_ms == null ? '—' : `${Math.round(data.average_latency_ms)} ms`} detail="All monitored endpoints" icon={Zap} tone="amber"/><StatCard label="OPEN INCIDENTS" value={String(incidents.filter(i => !i.resolved_at).length).padStart(2,'0')} detail="Currently being tracked" icon={AlertTriangle} tone="red"/></section>
    <div className="dashboard-grid"><section className="panel chart-panel"><div className="panel-heading"><div><h2>Response time</h2><p>Latency recorded over the last 24 hours</p></div><span className="chart-legend"><i/>Latency <span className="chart-unit">MS</span></span></div>{chartData.length ? <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><AreaChart data={chartData as never[]} margin={{top:12,right:10,left:-18,bottom:0}}><defs><linearGradient id="latencyFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#a58bff" stopOpacity={0.24}/><stop offset="95%" stopColor="#a58bff" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#252a35" vertical={false}/><XAxis dataKey="time" axisLine={false} tickLine={false} tick={{fill:'#707988',fontSize:11}} minTickGap={35}/><YAxis axisLine={false} tickLine={false} tick={{fill:'#707988',fontSize:11}}/><Tooltip contentStyle={{background:'#1b2029',border:'1px solid #303642',borderRadius:9,color:'#e9eaf0'}} formatter={(value) => [`${value} ms`,'Latency']}/><Area type="monotone" dataKey="latency_ms" stroke="#a58bff" strokeWidth={2} fill="url(#latencyFill)" activeDot={{r:4,fill:'#b69eff',stroke:'#191d25',strokeWidth:2}}/></AreaChart></ResponsiveContainer></div> : <EmptyChart onAdd={onAdd} hasMonitors={monitors.length > 0}/>}<div className="chart-footer"><span><i className="chart-footer-dot"/>Recorded checks</span><span>Last 24 hours <ChevronDown size={14}/></span></div></section>
      <section className="panel activity-panel"><div className="panel-heading"><div><h2>Recent incidents</h2><p>Outages and recoveries</p></div><NavLink className="text-link" to="/incidents">View all <ArrowUpRight size={14}/></NavLink></div>{incidents.length ? <div className="incident-list">{incidents.slice(0,5).map(incident => {const monitor=monitors.find(m=>m.id===incident.monitor_id);return <div className="incident-row" key={incident.id}><span className={`incident-symbol ${incident.resolved_at?'resolved':''}`}>{incident.resolved_at?<Check size={13}/>:<AlertTriangle size={13}/>}</span><div className="incident-copy"><b>{monitor?.name ?? `Monitor #${incident.monitor_id}`}</b><span>{incident.resolved_at?'Recovered':'Service unavailable'}</span></div><time>{stamp(incident.started_at)}</time></div>})}</div> : incidentsUnavailable ? <div className="mini-empty"><span className="mini-empty-icon"><AlertTriangle size={19}/></span><b>Incident data unavailable</b><small>Try again after checking the API connection.</small></div> : <div className="mini-empty"><span className="mini-empty-icon"><ShieldCheck size={19}/></span><b>No incidents recorded</b><small>When a monitor goes offline, it’ll appear here.</small></div>}</section>
    </div>
    <section className="panel monitor-panel"><div className="panel-heading"><div><h2>Your monitors <span className="count-chip">{monitors.length}</span></h2><p>Live status for all configured endpoints</p></div><NavLink to="/monitors" className="text-link">Manage monitors <ArrowUpRight size={14}/></NavLink></div><MonitorTable monitors={monitors.slice(0,5)} onEdit={onEdit} onCheck={onCheck} onToggle={onToggle} onDelete={() => {}} busyId={busyId} compact onAdd={onAdd}/></section>
  </>
}

function EmptyChart({onAdd,hasMonitors}:{onAdd:()=>void;hasMonitors:boolean}) { return <div className="chart-empty"><div className="empty-chart-art"><span/><span/><span/><span/><span/><span/><span/></div><b>{hasMonitors ? 'Collecting your first data points' : 'Your latency story starts here'}</b><small>{hasMonitors ? 'The chart will fill in as checks complete.' : 'Add a monitor to see real response times over time.'}</small>{!hasMonitors && <button className="text-link" onClick={onAdd}>Create your first monitor <ArrowUpRight size={14}/></button>}</div> }

function MonitorsPage({monitors,onAdd,onEdit,onCheck,onToggle,onDelete,busyId}:{monitors:Monitor[];onAdd:()=>void;onEdit:(m:Monitor)=>void;onCheck:(m:Monitor)=>void;onToggle:(m:Monitor)=>void;onDelete:(m:Monitor)=>void;busyId:number|null}) {
  return <section className="panel monitor-panel standalone-panel"><div className="panel-heading"><div><h2>All monitors <span className="count-chip">{monitors.length}</span></h2><p>Endpoints are checked automatically at their configured interval.</p></div><button className="button primary" onClick={onAdd}><Plus size={16}/>Add monitor</button></div><MonitorTable monitors={monitors} onEdit={onEdit} onCheck={onCheck} onToggle={onToggle} onDelete={onDelete} busyId={busyId} onAdd={onAdd}/></section>
}

function MonitorTable({monitors,onEdit,onCheck,onToggle,onDelete,busyId,compact=false,onAdd}:{monitors:Monitor[];onEdit:(m:Monitor)=>void;onCheck:(m:Monitor)=>void;onToggle:(m:Monitor)=>void;onDelete:(m:Monitor)=>void;busyId:number|null;compact?:boolean;onAdd:()=>void}) {
  if (!monitors.length) return <div className="empty-state"><span className="empty-icon"><Activity size={22}/></span><h3>No monitors yet</h3><p>Add a public API endpoint and DevPulse will begin tracking its availability and response time.</p><button className="button primary" onClick={onAdd}><Plus size={16}/>Add your first monitor</button></div>
  return <div className="table-scroll"><table><thead><tr><th>MONITOR</th><th>STATUS</th><th>RESPONSE</th><th>LAST CHECK</th>{!compact && <th>INTERVAL</th>}<th aria-label="Actions"/></tr></thead><tbody>{monitors.map(m=><tr key={m.id}><td><div className="monitor-cell"><span className={`service-icon service-${m.current_status.toLowerCase()}`}><Server size={16}/></span><span><b>{m.name}</b><small><span className="method-tag">{m.method}</span>{m.url}</small></span></div></td><td><StatusPill status={m.current_status}/></td><td className="mono-cell">{m.last_latency_ms == null ? '—' : `${Math.round(m.last_latency_ms)} ms`}</td><td className="time-cell">{ago(m.last_checked_at)}</td>{!compact&&<td className="interval-cell">Every {m.interval_seconds >= 3600 ? `${m.interval_seconds/3600}h` : m.interval_seconds >= 60 ? `${m.interval_seconds/60}m` : `${m.interval_seconds}s`}</td>}<td><div className="row-actions"><button className={`icon-button ${busyId===m.id?'working':''}`} title="Run check now" aria-label={`Check ${m.name} now`} disabled={busyId===m.id} onClick={()=>onCheck(m)}><RefreshCw size={15}/></button><button className="icon-button" title="Edit monitor" aria-label={`Edit ${m.name}`} onClick={()=>onEdit(m)}><Pencil size={15}/></button>{!compact&&<><button className="icon-button" title={m.enabled?'Pause monitoring':'Resume monitoring'} aria-label={m.enabled?'Pause':'Resume'} onClick={()=>onToggle(m)}>{m.enabled?<span className="pause-mark">Ⅱ</span>:<Activity size={15}/>}</button><button className="icon-button danger-hover" title="Delete monitor" aria-label={`Delete ${m.name}`} onClick={()=>onDelete(m)}><Trash2 size={15}/></button></>}</div></td></tr>)}</tbody></table></div>
}

function IncidentsPage({incidents,monitors,unavailable}:{incidents:Incident[];monitors:Monitor[];unavailable:boolean}) {
  const open = incidents.filter(i=>!i.resolved_at).length
  return <>
    {!(unavailable && incidents.length === 0) && <section className="stats-grid incident-stats">
      <StatCard label="TOTAL INCIDENTS" value={String(incidents.length).padStart(2,'0')} detail="Recorded in this workspace" icon={AlertTriangle} tone="red"/>
      <StatCard label="ACTIVE NOW" value={String(open).padStart(2,'0')} detail="Awaiting service recovery" icon={Activity} tone="amber"/>
      <StatCard label="SERVICES AFFECTED" value={String(new Set(incidents.filter(i=>!i.resolved_at).map(i=>i.monitor_id)).size).padStart(2,'0')} detail="With open incidents" icon={Server} tone="purple"/>
      <StatCard label="RECOVERED" value={String(incidents.filter(i=>i.resolved_at).length).padStart(2,'0')} detail="Automatically resolved" icon={Check} tone="green"/>
    </section>}
    <section className="panel monitor-panel standalone-panel">
      <div className="panel-heading"><div><h2>Incident history</h2><p>Every outage is tracked through recovery.</p></div><span className="period-chip">All time <ChevronDown size={13}/></span></div>
      {incidents.length ? <div className="incident-table">{incidents.map(i=>{const m=monitors.find(x=>x.id===i.monitor_id);return <div className="incident-card" key={i.id}><span className={`incident-symbol ${i.resolved_at?'resolved':''}`}>{i.resolved_at?<Check size={14}/>:<AlertTriangle size={14}/>}</span><div className="incident-card-main"><div><b>{m?.name ?? `Monitor #${i.monitor_id}`}</b><span className={i.resolved_at?'recovered-label':'open-label'}>{i.resolved_at?'Recovered':'Ongoing'}</span></div><small>{i.message}</small></div><div className="incident-meta"><b>{duration(i.duration_seconds)}</b><small>{stamp(i.started_at)}</small></div></div>})}</div>
        : unavailable ? <div className="empty-state" role="alert"><span className="empty-icon"><AlertTriangle size={22}/></span><h3>Incident data unavailable</h3><p>We could not load incident history. Check the API connection and retry.</p></div>
          : <div className="empty-state"><span className="empty-icon"><ShieldCheck size={22}/></span><h3>All quiet on the API front</h3><p>There are no incidents yet. If a monitored service becomes unreachable, its incident will be recorded here.</p></div>}
    </section>
  </>
}

function HistoryPage({checks,monitors,unavailable,filterId,setFilterId,start,setStart,end,setEnd,onApply,exportUrl}:{checks:CheckRow[];monitors:Monitor[];unavailable:boolean;filterId:string;setFilterId:(s:string)=>void;start:string;setStart:(s:string)=>void;end:string;setEnd:(s:string)=>void;onApply:()=>void;exportUrl:string}) {
  return <section className="panel monitor-panel standalone-panel">
    <div className="panel-heading"><div><h2>Check history</h2><p>Inspect the latest response details from your monitors.</p></div><a className="button secondary" href={exportUrl}><ArrowDownToLine size={16}/>Export CSV</a></div>
    <div className="filter-bar"><label className="select-filter"><Search size={15}/><select aria-label="Filter by monitor" value={filterId} onChange={e=>setFilterId(e.target.value)}><option value="">All monitors</option>{monitors.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select></label><label className="date-filter">From<input aria-label="Start date" type="datetime-local" value={start} onChange={e=>setStart(e.target.value)}/></label><label className="date-filter">To<input aria-label="End date" type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)}/></label><button className="button secondary" onClick={onApply}>Apply filters</button></div>
    {checks.length ? <div className="table-scroll"><table><thead><tr><th>MONITOR</th><th>RESULT</th><th>STATUS CODE</th><th>LATENCY</th><th>CHECKED AT</th></tr></thead><tbody>{checks.map(c=><tr key={c.id}><td className="history-monitor">{monitors.find(m=>m.id===c.monitor_id)?.name ?? `#${c.monitor_id}`}</td><td><span className={`result-tag ${c.success?'result-ok':'result-fail'}`}><i/>{c.success?'Response received':'No response'}</span></td><td className="mono-cell">{c.status_code ?? '—'}</td><td className="mono-cell">{c.latency_ms == null ? '—' : `${c.latency_ms.toFixed(1)} ms`}</td><td className="time-cell">{stamp(c.checked_at)}</td></tr>)}</tbody></table></div>
      : unavailable ? <div className="empty-state" role="alert"><span className="empty-icon"><AlertTriangle size={22}/></span><h3>Check history unavailable</h3><p>We could not load check history. Check the API connection and retry.</p></div>
        : <div className="empty-state"><span className="empty-icon"><Clock3 size={22}/></span><h3>No checks match these filters</h3><p>Check history will appear as soon as your monitors run.</p></div>}
  </section>
}

function SettingsPage() { return <section className="panel settings-panel"><div className="panel-heading"><div><h2>Workspace settings</h2><p>Information about this DevPulse instance.</p></div></div><div className="settings-row"><span className="settings-icon"><ShieldCheck size={18}/></span><div><b>Local-first by design</b><small>Your monitor configuration and check history are stored in the local SQLite database.</small></div><span className="period-chip">Active</span></div><div className="settings-row"><span className="settings-icon"><Activity size={18}/></span><div><b>Health classification</b><small>2xx/3xx responses are online. 4xx/5xx responses are degraded. Network and timeout failures are offline.</small></div></div><div className="settings-row"><span className="settings-icon"><ExternalLink size={18}/></span><div><b>Public endpoints only</b><small>Local, private, reserved and link-local destinations are blocked to reduce SSRF risk.</small></div></div><div className="settings-row"><span className="settings-icon"><Gauge size={18}/></span><div><b>Refresh cadence</b><small>The dashboard refreshes every 10 seconds while open.</small></div></div></section> }

export default App
