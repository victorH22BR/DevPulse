export type Status = 'ONLINE' | 'DEGRADED' | 'OFFLINE' | 'UNKNOWN'
export type Monitor = {
  id: number; name: string; url: string; method: 'GET' | 'POST'; interval_seconds: number
  timeout_seconds: number; enabled: boolean; created_at: string; last_checked_at: string | null; last_latency_ms: number | null; current_status: Status
}
export type Check = {
  id: number; monitor_id: number; status_code: number | null; latency_ms: number | null
  success: boolean; error_message: string | null; checked_at: string
}
export type Incident = {
  id: number; monitor_id: number; monitor_name: string; started_at: string; resolved_at: string | null
  duration_seconds: number; message: string
}
export type Dashboard = {
  total_monitors: number; online_monitors: number; offline_monitors: number; degraded_monitors: number
  unknown_monitors: number; average_uptime: number | null; average_latency_ms: number | null
  monitors: Monitor[]; latency_history: {monitor_id:number;latency_ms:number|null;status_code:number|null;checked_at:string}[]
  recent_incidents: {id:number;monitor_id:number;started_at:string;resolved_at:string|null;message:string}[]
}
const API = import.meta.env.VITE_API_BASE_URL ?? ''
const DEMO = import.meta.env.VITE_DEMO_MODE === 'true' || new URLSearchParams(location.search).has('demo')
export const isDemo = DEMO

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
let demoMonitors: Monitor[] = [
  { id: 1, name: 'Payments API', url: 'https://api.acme.dev/health', method: 'GET', interval_seconds: 60, timeout_seconds: 10, enabled: true, created_at: minutesAgo(60 * 24 * 14), last_checked_at: minutesAgo(1), last_latency_ms: 84, current_status: 'ONLINE' },
  { id: 2, name: 'Customer Portal', url: 'https://app.acme.dev/status', method: 'GET', interval_seconds: 60, timeout_seconds: 10, enabled: true, created_at: minutesAgo(60 * 24 * 9), last_checked_at: minutesAgo(2), last_latency_ms: 126, current_status: 'ONLINE' },
  { id: 3, name: 'Inventory Service', url: 'https://inventory.acme.dev/health', method: 'GET', interval_seconds: 30, timeout_seconds: 5, enabled: true, created_at: minutesAgo(60 * 24 * 5), last_checked_at: minutesAgo(1), last_latency_ms: 318, current_status: 'DEGRADED' },
  { id: 4, name: 'Legacy Reports', url: 'https://reports.acme.dev/ping', method: 'GET', interval_seconds: 300, timeout_seconds: 10, enabled: true, created_at: minutesAgo(60 * 24 * 2), last_checked_at: minutesAgo(4), last_latency_ms: null, current_status: 'OFFLINE' },
]
let demoChecks: Check[] = Array.from({ length: 32 }, (_, index) => {
  const monitor = demoMonitors[index % demoMonitors.length]
  const failed = monitor.id === 4 && index % 4 === 0
  return { id: index + 1, monitor_id: monitor.id, status_code: failed ? null : monitor.id === 3 ? 503 : 200, latency_ms: failed ? null : monitor.last_latency_ms, success: !failed, error_message: failed ? 'Request timed out' : null, checked_at: minutesAgo(index * 17 + 2) }
})
const demoIncidents: Incident[] = [
  { id: 1, monitor_id: 4, monitor_name: 'Legacy Reports', started_at: minutesAgo(46), resolved_at: null, duration_seconds: 46 * 60, message: 'Request timed out' },
  { id: 2, monitor_id: 2, monitor_name: 'Customer Portal', started_at: minutesAgo(60 * 19), resolved_at: minutesAgo(60 * 18 + 52), duration_seconds: 8 * 60, message: 'Connection failed' },
]
const demoDashboard = (): Dashboard => ({
  total_monitors: demoMonitors.length,
  online_monitors: demoMonitors.filter(m => m.current_status === 'ONLINE').length,
  offline_monitors: demoMonitors.filter(m => m.current_status === 'OFFLINE').length,
  degraded_monitors: demoMonitors.filter(m => m.current_status === 'DEGRADED').length,
  unknown_monitors: demoMonitors.filter(m => m.current_status === 'UNKNOWN').length,
  average_uptime: 99.94,
  average_latency_ms: 176.3,
  monitors: [...demoMonitors],
  latency_history: demoChecks.filter(c => c.success).map(c => ({ monitor_id: c.monitor_id, latency_ms: c.latency_ms, status_code: c.status_code, checked_at: c.checked_at })),
  recent_incidents: demoIncidents.map(({ id, monitor_id, started_at, resolved_at, message }) => ({ id, monitor_id, started_at, resolved_at, message })),
})

async function demoRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const id = Number(path.match(/\/monitors\/(\d+)/)?.[1])
  if (path === '/api/dashboard') return demoDashboard() as T
  if (path === '/api/monitors' && init?.method === 'POST') {
    const values = JSON.parse(String(init.body)) as Partial<Monitor>
    const monitor: Monitor = { id: Math.max(0, ...demoMonitors.map(m => m.id)) + 1, name: values.name ?? 'New monitor', url: values.url ?? 'https://example.com', method: values.method ?? 'GET', interval_seconds: values.interval_seconds ?? 60, timeout_seconds: values.timeout_seconds ?? 10, enabled: values.enabled ?? true, created_at: new Date().toISOString(), last_checked_at: null, last_latency_ms: null, current_status: 'UNKNOWN' }
    demoMonitors = [monitor, ...demoMonitors]
    return monitor as T
  }
  if (path === '/api/monitors') return [...demoMonitors] as T
  if (path.startsWith('/api/incidents')) return [...demoIncidents] as T
  if (path.startsWith('/api/history')) return [...demoChecks] as T
  if (path.includes('/checks')) return demoChecks.filter(c => c.monitor_id === id) as T
  if (path.endsWith('/check')) {
    const monitor = demoMonitors.find(m => m.id === id)
    if (!monitor) throw new Error('Monitor not found')
    const checked: Check = { id: Math.max(0, ...demoChecks.map(c => c.id)) + 1, monitor_id: id, status_code: monitor.current_status === 'OFFLINE' ? null : monitor.current_status === 'DEGRADED' ? 503 : 200, latency_ms: monitor.last_latency_ms, success: monitor.current_status !== 'OFFLINE', error_message: monitor.current_status === 'OFFLINE' ? 'Request timed out' : null, checked_at: new Date().toISOString() }
    demoChecks = [checked, ...demoChecks]
    monitor.last_checked_at = checked.checked_at
    return checked as T
  }
  if (path.startsWith('/api/monitors/') && init?.method === 'DELETE') {
    demoMonitors = demoMonitors.filter(m => m.id !== id)
    return undefined as T
  }
  const monitor = demoMonitors.find(m => m.id === id)
  if (!monitor) throw new Error('Monitor not found')
  if (path.startsWith('/api/monitors/') && init?.method === 'PATCH') {
    Object.assign(monitor, JSON.parse(String(init.body)))
  }
  return monitor as T
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (DEMO) return demoRequest<T>(path, init)
  const response = await fetch(`${API}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } })
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as {detail?: string}
    throw new Error(payload.detail || `Request failed (${response.status})`)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}
export const api = {
  dashboard: () => request<Dashboard>('/api/dashboard'),
  monitors: () => request<Monitor[]>('/api/monitors'),
  incidents: () => request<Incident[]>('/api/incidents'),
  history: (monitorId = '', start = '', end = '') => {
    const query = new URLSearchParams()
    if (monitorId) query.set('monitor_id', monitorId)
    if (start) query.set('start', new Date(start).toISOString())
    if (end) query.set('end', new Date(end).toISOString())
    query.set('limit', '500')
    return request<Check[]>(`/api/history?${query}`)
  },
  create: (data: unknown) => request<Monitor>('/api/monitors', { method: 'POST', body: JSON.stringify(data) }),
  update: (id: number, data: unknown) => request<Monitor>(`/api/monitors/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: (id: number) => request<void>(`/api/monitors/${id}`, { method: 'DELETE' }),
  check: (id: number) => request<Check>(`/api/monitors/${id}/check`, { method: 'POST' }),
  exportUrl: (monitorId = '', start = '', end = '') => {
    if (DEMO) {
      const csv = ['monitor_id,status_code,latency_ms,response_received,error,checked_at', ...demoChecks.filter(c => !monitorId || c.monitor_id === Number(monitorId)).map(c => [c.monitor_id, c.status_code ?? '', c.latency_ms ?? '', c.success, c.error_message ?? '', c.checked_at].join(','))].join('\n')
      return `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`
    }
    const query = new URLSearchParams()
    if (monitorId) query.set('monitor_id', monitorId)
    if (start) query.set('start', new Date(start).toISOString())
    if (end) query.set('end', new Date(end).toISOString())
    return `${API}/api/exports/csv?${query}`
  },
}
