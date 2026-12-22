import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { Header } from '../components/layout/Header'
import { BASE_URL } from '../services/api'
import {
  LayoutDashboard, ListChecks, ShieldAlert, FlaskConical, Server, PlayCircle, Sparkles, MessageSquare, Bell,
  Settings, Loader2, CheckCircle2, XCircle, AlertTriangle, Info, GitMerge, ExternalLink, X, Search, Play,
  Wand2, Copy, RefreshCw, Rocket, CircleDot, Palette, Send, FileCode2,
  ChevronDown, ChevronRight, Plus, Trash2, ClipboardList, BookOpen, FileText,
  Bug, ClipboardCheck, Wrench,
} from 'lucide-react'

// Snapshot builds, AI calls and lab runs are slow
const api = axios.create({ baseURL: `${BASE_URL}/nextgen`, timeout: 300000 })
const get = (u, p) => api.get(u, { params: p }).then(r => r.data)
const post = (u, b) => api.post(u, b).then(r => r.data)
const errText = (e) => e?.response?.data?.detail || e?.message || String(e)

const STATUS = { good: '#0ca30c', warning: '#fab219', critical: '#d03b3b' }
const CAT = { done: '#1baf7a', indeterminate: '#2a78d6', new: '#9ca3af' }
const fmtN = (n) => (n == null ? '—' : Number(n).toLocaleString())
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—')
const short = (s) => (s ? String(s).slice(0, 8) : '—')
function ago(iso) {
  if (!iso) return '—'
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 90) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—')

const TABS = [
  ['overview', 'Overview', LayoutDashboard], ['epicqa', 'Epic QA', ClipboardCheck], ['trace', 'Requirements & Releases', ListChecks], ['ux', 'UX Reference', Palette],
  ['domains', 'Domains & Risk', ShieldAlert], ['tests', 'Tests & Coverage', FlaskConical],
  ['env', 'Environment', Server], ['lab', 'Playwright Lab', PlayCircle], ['advisor', 'AI Test Advisor', Sparkles], ['generated', 'Generated tests', Wand2], ['skill', 'Debugger skill', Bug],
  ['slack', 'Slack', MessageSquare], ['alerts', 'Notifications', Bell], ['settings', 'Settings', Settings],
]

// ---------------------------------------------------------------- shared bits

function Card({ title, icon: Icon, right, children, className = '' }) {
  return (
    <div className={`card p-4 ${className}`}>
      {title && (
        <div className="flex items-center gap-2 mb-3">
          {Icon && <Icon className="h-4 w-4 text-brand-600 dark:text-brand-300" />}
          <h3 className="font-semibold text-sm flex-1">{title}</h3>
          {right}
        </div>
      )}
      {children}
    </div>
  )
}

function Stat({ label, value, sub, tone }) {
  const color = tone === 'bad' ? 'text-red-600 dark:text-red-400' : tone === 'warn' ? 'text-amber-600 dark:text-amber-400' : ''
  return (
    <div className="card px-4 py-3">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`text-2xl font-semibold mt-0.5 ${color}`}>{value}</p>
      {sub && <p className="text-xs text-gray-500 mt-0.5">{sub}</p>}
    </div>
  )
}

function Pill({ children, tone = 'gray', title }) {
  const tones = {
    gray: 'bg-gray-100 text-gray-700 dark:bg-slate-700 dark:text-slate-200',
    green: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
    blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
    amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    red: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    purple: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300',
  }
  return <span title={title} className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap ${tones[tone]}`}>{children}</span>
}

const levelTone = (l) => ({ high: 'red', critical: 'red', medium: 'amber', warning: 'amber', low: 'blue', info: 'blue' }[l] || 'gray')
const catTone = (c) => ({ done: 'green', indeterminate: 'blue', new: 'gray' }[c] || 'gray')
const codeTone = (s) => ({ deployed: 'green', 'partly deployed': 'amber', 'merged, not deployed': 'amber', merged: 'blue', none: 'gray' }[s] || 'gray')
const runTone = (s) => ({ passed: 'green', failed: 'red', error: 'red', running: 'blue', pending: 'gray' }[s] || 'gray')

function Table({ columns, rows, max = 520, onRow }) {
  return (
    <div className="overflow-auto border border-gray-200 dark:border-slate-700 rounded" style={{ maxHeight: max }}>
      <table className="text-xs w-full">
        <thead className="bg-gray-50 dark:bg-slate-800 sticky top-0 z-10">
          <tr>{columns.map((c, i) => {
            const label = typeof c === 'string' ? c : c.label
            const tip   = typeof c === 'string' ? null : c.tip
            return (
              <th key={i} className="text-left px-2 py-1.5 font-medium whitespace-nowrap">
                {tip
                  ? <span title={tip} className="cursor-help inline-flex items-center gap-0.5">
                      {label}<sup className="text-gray-400 text-[9px]">?</sup>
                    </span>
                  : label}
              </th>
            )
          })}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} onClick={onRow ? () => onRow(i) : undefined}
                className={`border-t border-gray-100 dark:border-slate-700 align-top ${onRow ? 'cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-800' : ''}`}>
              {r.map((v, j) => <td key={j} className="px-2 py-1">{v}</td>)}
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={columns.length} className="px-2 py-4 text-center text-gray-500">Nothing to show</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

const _cleanBranch = (s) => s.replace(/^Merge branch '([^']+)' into '?main'?.*/, '$1').replace(/^Merge branch '([^']+)'.*/, '$1')

function MergeList({ changes = [], limit = 30, onIssue }) {
  const [expanded, setExpanded] = useState(null)
  const items = changes.slice(0, limit)
  if (!items.length) return <p className="text-xs text-gray-500">No merges in snapshot.</p>
  return (
    <div className="space-y-px max-h-80 overflow-y-auto">
      {items.map((c, i) => {
        const isOpen = expanded === i
        const branch = _cleanBranch(c.subject)
        const hasTests = (c.test_files || []).length > 0
        const domainList = Object.entries(c.domains || {}).sort((a, b) => b[1] - a[1])
        return (
          <div key={c.sha || i}>
            <div
              onClick={() => setExpanded(isOpen ? null : i)}
              className={`flex items-start gap-2 px-2 py-1.5 rounded cursor-pointer text-xs hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors ${isOpen ? 'bg-gray-50 dark:bg-slate-800' : ''}`}
            >
              {isOpen ? <ChevronDown className="h-3 w-3 text-gray-400 flex-shrink-0 mt-0.5" /> : <ChevronRight className="h-3 w-3 text-gray-400 flex-shrink-0 mt-0.5" />}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium truncate max-w-xs" title={branch}>{branch}</span>
                  {c.keys.length > 0 && (
                    <span className="flex flex-wrap gap-1" onClick={e => e.stopPropagation()}>
                      {c.keys.map(k => (
                        <button key={k} className="font-mono text-brand-600 dark:text-brand-300 hover:underline"
                          onClick={() => onIssue && onIssue(k)}>{k}</button>
                      ))}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 mt-0.5 text-[11px] text-gray-400 flex-wrap">
                  <span title={when(c.date)}>{ago(c.date)} · {when(c.date)}</span>
                  {c.author && <span className="text-gray-500 dark:text-gray-400">{c.author}</span>}
                  <span title={`${c.files} files changed`}>{c.files} files</span>
                  {hasTests && <span className="text-green-600 dark:text-green-400">{c.test_files.length} test file{c.test_files.length !== 1 ? 's' : ''}</span>}
                  {!hasTests && <span className="text-amber-500">no test files</span>}
                  {domainList.slice(0, 3).map(([dom, n]) => (
                    <span key={dom} className="px-1 rounded bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-gray-300">{dom} {n}</span>
                  ))}
                </div>
              </div>
              <div className="flex-shrink-0">
                {c.deployed === true ? <Pill tone="green">deployed</Pill> : c.deployed === false ? <Pill tone="amber">not yet</Pill> : <Pill>?</Pill>}
              </div>
            </div>
            {isOpen && (
              <div className="ml-5 mr-2 mb-2 mt-0.5 p-2.5 bg-gray-50 dark:bg-slate-800/60 rounded-lg text-xs space-y-2">
                <div className="font-mono text-gray-500 select-all">{c.sha}</div>
                <p className="text-gray-700 dark:text-gray-300">{c.subject}</p>
                {domainList.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {domainList.map(([dom, n]) => (
                      <span key={dom} className="px-1.5 py-0.5 rounded bg-gray-200 dark:bg-slate-700 text-gray-600 dark:text-gray-300">{dom} <b>{n}</b> files</span>
                    ))}
                  </div>
                )}
                {hasTests && (
                  <div>
                    <p className="font-medium text-green-700 dark:text-green-400 mb-1">Test files touched:</p>
                    <ul className="space-y-0.5 font-mono text-[11px] text-gray-600 dark:text-gray-400">
                      {c.test_files.map(f => <li key={f} className="truncate" title={f}>{f}</li>)}
                    </ul>
                  </div>
                )}
                {!hasTests && <p className="text-amber-600 dark:text-amber-400">No test files in this merge — verify manually if the change needs test coverage.</p>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// Done / in progress / to do as one stacked bar, counts in the tooltip
function ProgressBar({ done, progress, todo }) {
  const total = done + progress + todo
  if (!total) return <span className="text-gray-400">—</span>
  const w = (n) => `${(n / total) * 100}%`
  return (
    <div className="flex items-center gap-2 min-w-[9rem]" title={`${done} done · ${progress} in progress · ${todo} to do`}>
      <div className="flex h-2 w-28 rounded-sm overflow-hidden bg-gray-100 dark:bg-slate-700">
        <div style={{ width: w(done), background: CAT.done }} />
        <div style={{ width: w(progress), background: CAT.indeterminate }} />
        <div style={{ width: w(todo), background: CAT.new }} />
      </div>
      <span>{pct(done, total)}</span>
    </div>
  )
}

function RiskBar({ value, level }) {
  const color = level === 'high' ? STATUS.critical : level === 'medium' ? STATUS.warning : STATUS.good
  return (
    <div className="flex items-center gap-2 min-w-[7rem]">
      <div className="h-2 w-16 rounded-sm bg-gray-100 dark:bg-slate-700 overflow-hidden">
        <div className="h-2" style={{ width: `${Math.max(3, value)}%`, background: color }} />
      </div>
      <span className="font-medium">{value}</span>
      <Pill tone={levelTone(level)}>{level}</Pill>
    </div>
  )
}

function ErrorBox({ error }) {
  if (!error) return null
  return <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded p-2 my-2">{errText(error)}</div>
}

function JiraLink({ k, base }) {
  if (!k) return null
  return <a href={`${base}/browse/${k}`} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}
            className="text-brand-600 dark:text-brand-300 hover:underline font-mono whitespace-nowrap">{k}</a>
}

const jqlUrl = (base, jql) => `${base}/issues/?jql=${encodeURIComponent(jql)}`
const BUG_CAT_TONE = { new: 'gray', indeterminate: 'blue', done: 'green' }

// The bugs under an Epic: click the count to see them, each linked to Jira, plus "open as a Jira search".
function EpicBugs({ epic, base }) {
  const [pos, setPos] = useState(null)
  const [showClosed, setShowClosed] = useState(false)
  const [copied, setCopied] = useState('')
  const all = epic.bugs || []
  const stageOf = (b) => b.stage || (b.category === 'done' ? 'closed' : /^inspection$/i.test(b.status || '') ? 'ready_for_test' : 'dev')
  const open = all.filter(b => stageOf(b) === 'dev')
  const rft = all.filter(b => stageOf(b) === 'ready_for_test')
  const closed = all.filter(b => stageOf(b) === 'closed')
  const list = showClosed ? all : [...open, ...rft]
  const jqlOpen = `parent = ${epic.key} AND issuetype = Bug AND statusCategory != Done AND status != Inspection ORDER BY priority DESC, key DESC`
  const jqlRft = `parent = ${epic.key} AND issuetype = Bug AND status = Inspection ORDER BY priority DESC, key DESC`
  const jqlAll = `parent = ${epic.key} AND issuetype = Bug ORDER BY statusCategory ASC, priority DESC, key DESC`
  const close = () => { setPos(null); setCopied('') }
  const copy = (text, what) => { navigator.clipboard?.writeText(text); setCopied(what) }
  if (!epic.open_bugs && !all.length) return <span className="text-gray-400">0</span>
  const toggle = (ev) => {
    ev.stopPropagation()
    if (pos) return close()
    const r = ev.currentTarget.getBoundingClientRect()
    setPos({ top: Math.max(8, Math.min(r.bottom + 4, window.innerHeight - 440)), left: Math.max(8, Math.min(r.left - 380, window.innerWidth - 560)) })
  }
  return (
    <span onClick={e => e.stopPropagation()}>
      <button onClick={toggle} title="Show the bugs of this Epic" className="inline-flex items-center gap-0.5 hover:opacity-80">
        {epic.open_bugs ? <Pill tone="red">{epic.open_bugs}</Pill> : <span className="text-gray-400">0</span>}
        {rft.length > 0 && <span className="text-[10px] text-blue-600 whitespace-nowrap" title="Bugs in Inspection — ready for test">+{rft.length} RFT</span>}
        <ChevronDown className="h-3 w-3 text-gray-400" />
      </button>
      {pos && <>
        <div className="fixed inset-0 z-40" onClick={close} />
        <div className="fixed z-50 w-[540px] bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl p-3 text-xs" style={{ top: pos.top, left: pos.left }}>
          <div className="flex items-center gap-2 mb-2">
            <span className="font-semibold">Bugs of <JiraLink k={epic.key} base={base} /></span>
            <span className="text-gray-500"><b className="text-red-600">{open.length} with dev</b> · <b className="text-blue-600">{rft.length} ready for test</b> · {closed.length} closed</span>
            <button className="ml-auto" onClick={close}><X className="h-4 w-4" /></button>
          </div>
          <div className="flex flex-wrap gap-1.5 mb-2">
            <a href={jqlUrl(base, jqlOpen)} target="_blank" rel="noreferrer" className="btn-primary text-[11px] px-2 py-1 inline-flex items-center gap-1"><ExternalLink className="h-3 w-3" />Open bugs in Jira</a>
            <a href={jqlUrl(base, jqlRft)} target="_blank" rel="noreferrer" className="btn-secondary text-[11px] px-2 py-1 inline-flex items-center gap-1"><ExternalLink className="h-3 w-3" />Ready for test in Jira</a>
            <a href={jqlUrl(base, jqlAll)} target="_blank" rel="noreferrer" className="btn-secondary text-[11px] px-2 py-1 inline-flex items-center gap-1"><ExternalLink className="h-3 w-3" />All bugs in Jira</a>
            <button className="btn-secondary text-[11px] px-2 py-1 inline-flex items-center gap-1" onClick={() => copy(jqlUrl(base, showClosed ? jqlAll : jqlOpen), 'link')} title="Copies the open-bugs search (all bugs when 'show closed' is ticked)"><Copy className="h-3 w-3" />{copied === 'link' ? 'Link copied' : 'Copy Jira link'}</button>
            <button className="btn-secondary text-[11px] px-2 py-1 inline-flex items-center gap-1" disabled={!list.length} onClick={() => copy(list.map(b => `${b.key} — ${b.summary} (${b.status})\n${base}/browse/${b.key}`).join('\n'), 'list')}><Copy className="h-3 w-3" />{copied === 'list' ? 'List copied' : 'Copy list'}</button>
            <label className="ml-auto flex items-center gap-1 text-gray-500"><input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} />show closed</label>
          </div>
          {!epic.bugs && <p className="text-gray-500">Refresh the hub to load the bug list. The Jira links above already work.</p>}
          <div className="max-h-80 overflow-auto divide-y divide-gray-100 dark:divide-slate-800">
            {list.map((b, i) => (
              <div key={b.key}>
              {(i === 0 || stageOf(list[i - 1]) !== stageOf(b)) && (
                <p className={`pt-2 pb-0.5 text-[11px] font-semibold uppercase tracking-wide ${{ dev: 'text-red-600', ready_for_test: 'text-blue-600', closed: 'text-gray-500' }[stageOf(b)]}`}>
                  {{ dev: `Open — still with dev (${open.length})`, ready_for_test: `Ready for test — Inspection (${rft.length})`, closed: `Closed (${closed.length})` }[stageOf(b)]}</p>)}
              <div className="flex items-center gap-2 py-1">
                <JiraLink k={b.key} base={base} />
                <span className="flex-1 truncate" title={b.summary}>{b.summary}</span>
                {b.priority && <span className="text-gray-500 whitespace-nowrap">{b.priority}</span>}
                <Pill tone={BUG_CAT_TONE[b.category] || 'gray'}>{b.status}</Pill>
                <span className="w-24 truncate text-gray-500" title={b.assignee || 'Unassigned'}>{b.assignee || 'Unassigned'}</span>
              </div></div>))}
            {epic.bugs && !list.length && <p className="text-gray-500 py-2">No {showClosed ? '' : 'open '}bugs under this Epic.</p>}
          </div>
        </div>
      </>}
    </span>
  )
}

// ---------------------------------------------------------------- page

export default function NextGenHubPage() {
  const qc = useQueryClient()
  const [tab, setTab] = useState(() => localStorage.getItem('ng-tab') || 'overview')
  const [openIssue, setOpenIssue] = useState(null)
  const [labDraft, setLabDraft] = useState(null)        // {name, script, issue_key} pushed from other tabs
  const [advisorTarget, setAdvisorTarget] = useState(null)
  const [genBatch, setGenBatch] = useState(null)
  const [epicQaKey, setEpicQaKey] = useState(null)
  useEffect(() => { try { localStorage.setItem('ng-tab', tab) } catch { /* private mode */ } }, [tab])

  const snapQ = useQuery({
    queryKey: ['ng-snapshot'], queryFn: () => get('/snapshot'),
    refetchInterval: (q) => (q.state.data?.status?.running ? 3000 : 60000),
  })
  const cfgQ = useQuery({ queryKey: ['ng-settings'], queryFn: () => get('/settings') })
  const notifQ = useQuery({ queryKey: ['ng-notif'], queryFn: () => get('/notifications', { limit: 150 }), refetchInterval: 30000 })
  const refresh = useMutation({ mutationFn: () => post('/refresh'), onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-snapshot'] }) })

  const snap = snapQ.data?.snapshot
  const status = snapQ.data?.status || {}
  const jiraBase = cfgQ.data?.derived?.jira_base_url || 'https://avite.atlassian.net'
  const unread = notifQ.data?.unread || 0
  const prevRunning = useRef(false)
  useEffect(() => {  // a finished refresh can raise new notifications
    if (prevRunning.current && !status.running) qc.invalidateQueries({ queryKey: ['ng-notif'] })
    prevRunning.current = !!status.running
  }, [status.running, qc])

  const ctx = {
    snap, jiraBase, openIssue: setOpenIssue, goTab: setTab,
    toLab: (d) => { setLabDraft(d); setTab('lab') },
    toAdvisor: (t) => { setAdvisorTarget(t); setTab('advisor') },
    toGenerated: (id) => { setGenBatch(id); setTab('generated') },
    toEpicQa: (k) => { setEpicQaKey(k); setTab('epicqa') },
  }

  return (
    <div className="flex flex-col h-full">
      <Header title="NextGen QA Hub" lastRefresh={snap ? new Date(snap.generated_at) : null}
              isRefreshing={status.running || refresh.isPending} onRefresh={() => refresh.mutate()}
              extraActions={
                <button onClick={() => setTab('alerts')} className="relative btn-secondary flex items-center gap-1.5 text-sm" title="Notifications">
                  <Bell className="h-4 w-4" />
                  {unread > 0 && <span className="absolute -top-1.5 -right-1.5 bg-red-600 text-white text-[10px] rounded-full px-1.5">{unread}</span>}
                </button>
              } />
      <div className="px-6 pt-3 border-b border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900">
        <div className="flex gap-1 overflow-x-auto">
          {TABS.map(([id, label, Icon]) => (
            <button key={id} onClick={() => setTab(id)}
                    className={`flex items-center gap-1.5 px-3 py-2 text-sm border-b-2 whitespace-nowrap ${tab === id
                      ? 'border-brand-600 text-brand-700 dark:text-brand-300 font-medium'
                      : 'border-transparent text-gray-500 hover:text-gray-800 dark:hover:text-slate-200'}`}>
              <Icon className="h-4 w-4" />{label}
              {id === 'alerts' && unread > 0 && <span className="ml-1 bg-red-600 text-white text-[10px] rounded-full px-1.5">{unread}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-6 space-y-4">
        {status.running && (
          <div className="card px-4 py-2 text-sm flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-brand-600" />
            Refreshing the hub — {status.step || 'starting'}… (environment, GitLab, Jira {snap?.project || 'K1NG'})
          </div>
        )}
        {snapQ.error && <ErrorBox error={`The hub API is not reachable (${errText(snapQ.error)}) — is the backend running the latest version?`} />}
        {refresh.error && <ErrorBox error={`Refresh could not start: ${errText(refresh.error)}`} />}
        {status.error && !status.running && <ErrorBox error={`Last refresh failed: ${status.error}`} />}
        {snap?.errors && Object.entries(snap.errors).map(([k, v]) => <ErrorBox key={k} error={`${k}: ${v}`} />)}

        {!snap && !['settings', 'lab', 'alerts', 'env'].includes(tab) ? (
          <Card>
            <div className="text-center py-10 space-y-3">
              <Rocket className="h-8 w-8 mx-auto text-brand-600" />
              <p className="font-medium">No snapshot yet</p>
              <p className="text-sm text-gray-500">The hub reads the K1-NG repository, Jira and the dev environment and correlates them. The first build takes about a minute.</p>
              <button className="btn-primary" disabled={status.running} onClick={() => refresh.mutate()}>
                {status.running ? 'Building…' : 'Build the first snapshot'}
              </button>
            </div>
          </Card>
        ) : (
          <>
            {tab === 'overview' && <Overview {...ctx} />}
            {tab === 'epicqa' && <EpicQA {...ctx} epicKey={epicQaKey} />}
            {tab === 'trace' && <Trace {...ctx} />}
            {tab === 'ux' && <UxTab {...ctx} />}
            {tab === 'domains' && <Domains {...ctx} />}
            {tab === 'tests' && <Tests {...ctx} />}
            {tab === 'env' && <Environment {...ctx} />}
            {tab === 'lab' && <Lab {...ctx} draft={labDraft} clearDraft={() => setLabDraft(null)} />}
            {tab === 'advisor' && <Advisor {...ctx} target={advisorTarget} />}
            {tab === 'generated' && <GeneratedTests {...ctx} batchId={genBatch} />}
            {tab === 'skill' && <DebuggerSkill />}
            {tab === 'slack' && <Slack {...ctx} />}
            {tab === 'alerts' && <Alerts {...ctx} />}
            {tab === 'settings' && <SettingsTab />}
          </>
        )}
      </div>
      {openIssue && <IssueDrawer issueKey={openIssue} onClose={() => setOpenIssue(null)} {...ctx} />}
    </div>
  )
}

// ---------------------------------------------------------------- slack send

function parseSlackLink(link) {
  if (!link) return null
  const m = link.match(/\/archives\/([A-Z0-9]+)\/p(\d+)/)
  if (!m) return null
  const ts = m[2]
  return { channelId: m[1], threadTs: ts.slice(0, -6) + '.' + ts.slice(-6) }
}

const NG_PATTERNS = [/next.?gen/i, /k1.?ng/i, /nextgen/i]
function isNgChannel(name) { return NG_PATTERNS.some(p => p.test(name)) }

function SlackSendModal({ title, context, threadInfo, onClose }) {
  const [channelId, setChannelId] = useState(threadInfo?.channelId || '')
  const [channelSearch, setChannelSearch] = useState('')
  const [mention, setMention] = useState({ id: '', name: '' })
  const [memberSearch, setMemberSearch] = useState('')
  const [message, setMessage] = useState('')
  const [sent, setSent] = useState(false)

  const channels = useQuery({ queryKey: ['ng-slack-channels'], queryFn: () => get('/slack/channels'), staleTime: 300000 })
  const members  = useQuery({ queryKey: ['ng-slack-members'],  queryFn: () => get('/slack/members'),  staleTime: 300000 })

  const channelName = threadInfo?.channelName
    || (channels.data?.channels || []).find(c => c.id === channelId)?.name || ''

  const sortedChannels = (channels.data?.channels || []).slice().sort((a, b) => {
    const aN = isNgChannel(a.name), bN = isNgChannel(b.name)
    if (aN && !bN) return -1
    if (!aN && bN) return 1
    return a.name.localeCompare(b.name)
  })
  const filteredChannels = channelSearch.trim()
    ? sortedChannels.filter(c => c.name.toLowerCase().includes(channelSearch.toLowerCase()))
    : sortedChannels

  const compose = useMutation({
    mutationFn: () => post('/slack/compose', { context, channel: channelName, mention: mention.name }),
    onSuccess: d => {
      let msg = d.message || ''
      if (mention.id && !msg.includes(`<@${mention.id}>`)) msg = `<@${mention.id}> ${msg}`
      setMessage(msg)
    },
  })

  const send = useMutation({
    mutationFn: () => threadInfo
      ? post('/slack/reply', { channel_id: threadInfo.channelId, thread_ts: threadInfo.threadTs, text: message })
      : post('/slack/send', { channel_id: channelId, text: message }),
    onSuccess: () => setSent(true),
  })

  const filtered = (members.data?.members || [])
    .filter(m => !memberSearch || m.name.toLowerCase().includes(memberSearch.toLowerCase()))
    .slice(0, 8)
  const showDropdown = memberSearch.length > 0 && !mention.id

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl w-full max-w-lg mx-4 p-5 space-y-4"
           onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <Send className="h-4 w-4 text-indigo-500" />Send to Slack
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-slate-200"><X className="h-4 w-4" /></button>
        </div>

        {title && <p className="text-xs text-gray-500 dark:text-slate-400 bg-gray-50 dark:bg-slate-700 rounded p-2 italic">{title}</p>}

        {threadInfo ? (
          <p className="text-xs text-gray-500">Replying in <b>#{threadInfo.channelName}</b></p>
        ) : (
          <div>
            <label className="block text-xs font-medium text-gray-600 dark:text-slate-300 mb-1">Channel</label>
            {channelId && channelName ? (
              <div className="flex items-center gap-2 text-sm border rounded px-2 py-1.5 dark:border-slate-600 bg-indigo-50 dark:bg-indigo-900/30">
                <span className="text-indigo-700 dark:text-indigo-300 flex-1">#{channelName}</span>
                <button className="text-gray-400 hover:text-gray-600" onClick={() => { setChannelId(''); setChannelSearch('') }}>
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <div className="relative">
                <input
                  value={channelSearch}
                  onChange={e => setChannelSearch(e.target.value)}
                  placeholder="Search channels… (nextgen, k1-ng, …)"
                  className="w-full text-sm border rounded px-2 py-1.5 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-200"
                  autoFocus
                />
                {channels.isLoading && <p className="text-xs text-gray-400 mt-1">Loading channels…</p>}
                {!channels.isLoading && (
                  <div className="mt-1 border border-gray-200 dark:border-slate-600 rounded bg-white dark:bg-slate-800 shadow max-h-44 overflow-auto">
                    {filteredChannels.length === 0 && (
                      <p className="text-xs text-gray-400 p-2">No channels found{channelSearch ? ` for "${channelSearch}"` : ' — bot may not be a member'}</p>
                    )}
                    {filteredChannels.map(c => (
                      <button key={c.id} onClick={() => { setChannelId(c.id); setChannelSearch('') }}
                              className={`w-full text-left text-sm px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-slate-700 flex items-center gap-1.5 ${isNgChannel(c.name) ? 'font-medium text-indigo-700 dark:text-indigo-300' : ''}`}>
                        #{c.name}{c.private ? ' 🔒' : ''}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="relative">
          <label className="block text-xs font-medium text-gray-600 dark:text-slate-300 mb-1">Mention (optional)</label>
          {mention.id ? (
            <div className="flex items-center gap-2 text-sm border rounded px-2 py-1.5 dark:border-slate-600 bg-indigo-50 dark:bg-indigo-900/30">
              <span className="text-indigo-700 dark:text-indigo-300">@{mention.name}</span>
              <button className="ml-auto text-gray-400 hover:text-gray-600" onClick={() => { setMention({ id: '', name: '' }); setMemberSearch('') }}>
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <input value={memberSearch} onChange={e => setMemberSearch(e.target.value)}
                   placeholder="Search team member…"
                   className="w-full text-sm border rounded px-2 py-1.5 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-200" />
          )}
          {showDropdown && (
            <div className="absolute z-10 w-full border border-gray-200 dark:border-slate-600 rounded-b bg-white dark:bg-slate-800 shadow-lg max-h-36 overflow-auto">
              {filtered.map(m => (
                <button key={m.id} onClick={() => { setMention(m); setMemberSearch('') }}
                        className="w-full text-left text-sm px-3 py-1.5 hover:bg-gray-50 dark:hover:bg-slate-700">
                  {m.name}
                </button>
              ))}
              {!filtered.length && <p className="text-xs text-gray-400 p-2">No match</p>}
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-medium text-gray-600 dark:text-slate-300">Message</label>
            <button className="text-xs flex items-center gap-1 text-indigo-600 hover:text-indigo-700 dark:text-indigo-400"
                    disabled={compose.isPending} onClick={() => compose.mutate()}>
              {compose.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
              AI Draft
            </button>
          </div>
          <ErrorBox error={compose.error} />
          <textarea value={message} onChange={e => setMessage(e.target.value)} rows={5}
                    placeholder="Type a message, or click AI Draft to generate one…"
                    className="w-full text-sm border rounded px-2 py-1.5 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-200 resize-none" />
        </div>

        <ErrorBox error={send.error} />

        {sent ? (
          <div className="flex items-center gap-2 text-green-600 dark:text-green-400 text-sm">
            <CheckCircle2 className="h-4 w-4" />Message sent successfully!
            <button className="ml-auto text-xs btn-secondary" onClick={onClose}>Close</button>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <button className="btn-secondary text-xs" onClick={onClose}>Cancel</button>
            <button className="btn-primary text-xs flex items-center gap-1"
                    disabled={send.isPending || (!threadInfo && !channelId) || !message.trim()}
                    onClick={() => send.mutate()}>
              {send.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
              {threadInfo ? 'Reply in thread' : 'Send'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function SendToSlack({ context, title, threadInfo, className = '' }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={e => { e.stopPropagation(); setOpen(true) }}
              className={`text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors ${className}`}
              title="Send to Slack">
        <Send className="h-3.5 w-3.5" />
      </button>
      {open && <SlackSendModal title={title} context={context} threadInfo={threadInfo} onClose={() => setOpen(false)} />}
    </>
  )
}

// ---------------------------------------------------------------- jira comment

function JiraCommentModal({ issueKey, summary, context, onClose }) {
  const [comment, setComment] = useState('')
  const [posted, setPosted] = useState(false)

  const compose = useMutation({
    mutationFn: () => post('/jira/compose', { key: issueKey, context }),
    onSuccess: d => setComment(d.comment || ''),
  })
  const send = useMutation({
    mutationFn: () => post('/jira/comment', { key: issueKey, text: comment }),
    onSuccess: () => setPosted(true),
  })

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose}>
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-2xl w-full max-w-lg mx-4 p-5 space-y-4"
           onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-blue-500" />Add Jira Comment — <span className="text-blue-600 dark:text-blue-400">{issueKey}</span>
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 dark:hover:text-slate-200"><X className="h-4 w-4" /></button>
        </div>

        {summary && <p className="text-xs text-gray-500 dark:text-slate-400 bg-gray-50 dark:bg-slate-700 rounded p-2 italic line-clamp-2">{summary}</p>}

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs font-medium text-gray-600 dark:text-slate-300">Comment</label>
            <button className="text-xs flex items-center gap-1 text-blue-600 hover:text-blue-700 dark:text-blue-400"
                    disabled={compose.isPending} onClick={() => compose.mutate()}>
              {compose.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
              AI Draft
            </button>
          </div>
          <ErrorBox error={compose.error} />
          <textarea value={comment} onChange={e => setComment(e.target.value)} rows={6}
                    placeholder={`Write a comment for ${issueKey}, or click AI Draft…`}
                    className="w-full text-sm border rounded px-2 py-1.5 dark:bg-slate-700 dark:border-slate-600 dark:text-slate-200 resize-none" />
        </div>

        <ErrorBox error={send.error} />

        {posted ? (
          <div className="flex items-center gap-2 text-green-600 dark:text-green-400 text-sm">
            <CheckCircle2 className="h-4 w-4" />Comment posted to {issueKey}!
            <button className="ml-auto text-xs btn-secondary" onClick={onClose}>Close</button>
          </div>
        ) : (
          <div className="flex justify-end gap-2">
            <button className="btn-secondary text-xs" onClick={onClose}>Cancel</button>
            <button className="btn-primary text-xs flex items-center gap-1"
                    disabled={send.isPending || !comment.trim()}
                    onClick={() => send.mutate()}>
              {send.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <ClipboardList className="h-3 w-3" />}
              Post to Jira
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function AddToJira({ issueKey, summary, context, className = '' }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={e => { e.stopPropagation(); setOpen(true) }}
              className={`text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors ${className}`}
              title="Add Jira comment">
        <ClipboardList className="h-3.5 w-3.5" />
      </button>
      {open && <JiraCommentModal issueKey={issueKey} summary={summary} context={context} onClose={() => setOpen(false)} />}
    </>
  )
}

// ---------------------------------------------------------------- qa readiness

function qaReadiness(i) {
  // Epics and product tasks aggregate child work — no direct code/test expectation
  if (['Epic', 'ProductTask'].includes(i.type)) {
    return { level: 'gray', label: 'N/A', tip: 'Epic / ProductTask: readiness is tracked on child tickets' }
  }
  // Completed tickets are exempt
  if (i.category === 'done') {
    return { level: 'green', label: 'Done', tip: 'Jira status is Done' }
  }
  // No code merged yet
  if (!i.code_state || i.code_state === 'none') {
    return { level: 'red', label: 'No merge', tip: 'No code merged to main yet' }
  }
  // Code exists but no test files in the same MRs
  const noTests = !i.test_files || Number(i.test_files) === 0
  const hasNoTestGap = (i.gaps || []).includes('No test changes')
  if (noTests || hasNoTestGap) {
    return { level: 'red', label: 'No tests', tip: 'Code merged but no test file changes found in associated MRs' }
  }
  // Has code + tests — check deployment and validation
  const deployed  = ['deployed', 'partly deployed'].includes(i.code_state)
  const validated = i.validation?.status === 'passed'
  if (!deployed)  return { level: 'amber', label: 'Not deployed',  tip: 'Code merged but not yet deployed to env' }
  if (!validated) return { level: 'amber', label: 'Not validated', tip: 'Deployed but no passing Playwright Lab run' }
  return { level: 'green', label: 'Ready', tip: 'Code merged · tests exist · deployed · validated' }
}

// ---------------------------------------------------------------- overview

function EnvStrip({ env, repo }) {
  if (!env) return null
  const up = env.healthy && env.ready !== false
  const v = env.version || {}
  return (
    <div className="card px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
      <span className="flex items-center gap-2 font-medium">
        <CircleDot className="h-4 w-4" style={{ color: up ? STATUS.good : STATUS.critical }} />
        {up ? 'Environment up' : 'Environment DOWN'}
      </span>
      <a href={env.url} target="_blank" rel="noreferrer" className="text-brand-600 dark:text-brand-300 hover:underline">{env.url?.replace('https://', '')}</a>
      <span>Release <b>{v.release || '—'}</b> · version <b>{v.version || '—'}</b></span>
      <span className="font-mono">sha {short(v.gitSha)}</span>
      <span>built {when(v.builtAt)}</span>
      {repo?.main_ahead_of_deployed != null && (
        <span className={repo.main_ahead_of_deployed ? 'text-amber-600 dark:text-amber-400' : ''}>
          <b>{repo.main_ahead_of_deployed}</b> commits on main not in deployment
        </span>
      )}
      {env.login && <span>QA sign-in {env.login.ok ? <Pill tone="green">ok</Pill> : <Pill tone="red">failed</Pill>}</span>}
      {env.ready_note && <span title={env.ready_note}><Pill tone="amber">readiness unknown</Pill></span>}
    </div>
  )
}

function Overview({ snap, openIssue, goTab }) {
  const qc = useQueryClient()
  const s = snap.summary
  const brief = useMutation({ mutationFn: () => post('/ai/briefing'), onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-snapshot'] }) })
  const b = brief.data || snap.briefing
  return (
    <div className="space-y-4">
      <EnvStrip env={snap.env} repo={snap.repo} />
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <Stat label={`Open tickets (${snap.project})`} value={fmtN(s.open)} sub={`${fmtN(s.in_progress)} in progress · ${fmtN(s.done)} done`} />
        <Stat label="Open bugs" value={fmtN(s.open_bugs)} sub={`with dev${s.bugs_ready_for_test != null ? ` · ${fmtN(s.bugs_ready_for_test)} ready for test` : ''} · ${fmtN(s.bugs_created_7d)} new in 7 days`} tone={s.open_bugs > 20 ? 'warn' : undefined} />
        <Stat label="Tickets with merged code" value={fmtN(s.tickets_with_code)} sub={`${fmtN(s.changes_30d)} merges in 30 days`} />
        <Stat label="Merged, not deployed" value={fmtN(s.merged_not_deployed)} tone={s.merged_not_deployed ? 'warn' : undefined} sub="waiting for the next deployment" />
        <Stat label="Deployed, not validated" value={fmtN(s.deployed_not_validated)} sub="last 30 days, no passing lab run" tone={s.deployed_not_validated ? 'warn' : undefined} />
        <Stat label="UI e2e cases automated" value={`${fmtN(s.plan_automated)} / ${fmtN(s.plan_total)}`} sub={`${fmtN(s.ui_tests)} UI · ${fmtN(s.api_cases)} API · ${fmtN(s.unit_cases)} unit`} />
      </div>

      <div className="grid xl:grid-cols-2 gap-4">
        <Card title="Recommendations" icon={AlertTriangle}>
          <ul className="space-y-2">
            {snap.recommendations.map((r, i) => (
              <li key={i} className="flex gap-2 text-sm items-start">
                <Pill tone={levelTone(r.level)}>{r.area}</Pill>
                <span className="flex-1">{r.text}</span>
                <SendToSlack context={`K1-NG QA recommendation — area: ${r.area}, level: ${r.level}\n${r.text}`} title={`Recommendation: ${r.area}`} className="shrink-0 mt-0.5" />
              </li>
            ))}
            {!snap.recommendations.length && <li className="text-sm text-gray-500">Nothing flagged.</li>}
          </ul>
        </Card>
        <Card title="AI QA briefing" icon={Sparkles} right={
          <span className="flex items-center gap-2">
            {b && <SendToSlack context={`K1-NG AI QA Briefing:\n${b.headline}\n\n${b.status}\n\nTop risks: ${(b.risks || []).map(r => r.title + ' — ' + r.evidence).join('; ')}`} title="AI QA Briefing" />}
            <button className="btn-secondary text-xs flex items-center gap-1" disabled={brief.isPending} onClick={() => brief.mutate()}>
              {brief.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}{b ? 'Regenerate' : 'Generate'}
            </button>
          </span>}>
          <ErrorBox error={brief.error} />
          {!b && !brief.isPending && <p className="text-sm text-gray-500">Claude reads the whole snapshot and writes the QA status, the top risks with evidence and next steps for manual and automation testers.</p>}
          {brief.isPending && <p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Analysing the snapshot…</p>}
          {b && (
            <div className="space-y-3 text-sm">
              <p className="font-semibold">{b.headline}</p>
              <p className="text-gray-700 dark:text-slate-300">{b.status}</p>
              <div>
                <p className="text-xs font-medium text-gray-500 mb-1">Top risks</p>
                <ul className="space-y-1.5">{b.risks.map((r, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <Pill tone={levelTone(r.severity)}>{r.severity}</Pill>
                    <span className="flex-1"><b>{r.title}</b> — <span className="text-gray-600 dark:text-slate-400">{r.evidence}</span></span>
                    <SendToSlack context={`[K1-NG QA Risk · ${r.severity?.toUpperCase()}]\n*${r.title}*\n${r.evidence}`} title={`Risk: ${r.title}`} className="shrink-0 mt-0.5" />
                  </li>
                ))}</ul>
              </div>
              <div className="grid md:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center gap-1.5 mb-1">
                    <p className="text-xs font-medium text-gray-500">Manual testers</p>
                    <SendToSlack context={`[K1-NG Manual Tester Actions]\n${b.manual_next_steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}`} title="Manual Tester Actions" />
                  </div>
                  <ul className="list-disc ml-4 space-y-0.5">{b.manual_next_steps.map((x, i) => <li key={i}>{x}</li>)}</ul>
                </div>
                <div>
                  <div className="flex items-center gap-1.5 mb-1">
                    <p className="text-xs font-medium text-gray-500">Automation</p>
                    <SendToSlack context={`[K1-NG Automation Actions]\n${b.automation_next_steps.map((x, i) => `${i + 1}. ${x}`).join('\n')}`} title="Automation Actions" />
                  </div>
                  <ul className="list-disc ml-4 space-y-0.5">{b.automation_next_steps.map((x, i) => <li key={i}>{x}</li>)}</ul>
                </div>
              </div>
              {b.generated_at && <p className="text-xs text-gray-400">Generated {ago(b.generated_at)}</p>}
            </div>
          )}
        </Card>
      </div>

      <div className="grid xl:grid-cols-2 gap-4">
        <Card title="QA risk by domain" icon={ShieldAlert} right={<button className="text-xs text-brand-600 hover:underline" onClick={() => goTab('domains')}>All domains</button>}>
          <Table columns={['Domain', 'Risk', 'Open bugs', 'Merges 14d', 'Why', '']}
                 rows={snap.domains.slice(0, 7).map(d => [d.domain, <RiskBar value={d.risk} level={d.risk_level} />, d.open_bugs, d.changes_14d,
                   <span className="text-gray-600 dark:text-slate-400">{d.reasons.slice(0, 2).join('; ') || '—'}</span>,
                   <SendToSlack
                     context={`K1-NG domain QA data — domain: ${d.domain}, risk: ${d.risk_level} (score ${d.risk}), open bugs: ${d.open_bugs}, merges in 14 days: ${d.changes_14d}. Reasons: ${d.reasons.join('; ')}`}
                     title={`Domain: ${d.domain}`} />])} />
        </Card>
        <Card title={`Latest merges to ${snap.repo?.tracked_branch || 'main'}`} icon={GitMerge}
              right={snap.recent_changes?.length ? (
                <SendToSlack
                  context={`[K1-NG Latest merges to ${snap.repo?.tracked_branch || 'main'} — last ${snap.recent_changes.length} changes]\n` +
                    snap.recent_changes.slice(0, 15).map(c =>
                      `• ${c.ticket_key || c.ref || '—'} ${c.title || c.message || ''} (${c.author || ''}, ${c.merged_at ? new Date(c.merged_at).toLocaleDateString() : ''})`
                    ).join('\n')}
                  title={`Latest merges to ${snap.repo?.tracked_branch || 'main'}`} />
              ) : null}>
          <MergeList changes={snap.recent_changes} limit={30} onIssue={openIssue} />
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- traceability

const GAP_FILTERS = ['Merged, not deployed', 'Deployed, not validated in env', 'Code merged, Jira not Done', 'No test changes', 'Done in Jira, no code found']

function RunEpicButton({ epicKey, testsCount, onRunCreated }) {
  const [state, setState] = useState('idle') // idle | running | done | error
  const [runId, setRunId] = useState(null)
  const [err, setErr]     = useState('')

  const run = async () => {
    if (!testsCount) return
    setState('running')
    setErr('')
    try {
      const res = await fetch(`/api/nextgen/lab/runs/epic/${epicKey}`, { method: 'POST' })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        throw new Error(j.detail || res.statusText)
      }
      const data = await res.json()
      setRunId(data.id)
      setState('done')
      onRunCreated && onRunCreated(data)
    } catch (e) {
      setErr(e.message)
      setState('error')
    }
  }

  if (!testsCount) return <span className="text-gray-300 dark:text-slate-600 text-xs" title="No child tickets with tests">▶</span>

  if (state === 'idle')
    return (
      <button onClick={e => { e.stopPropagation(); run() }}
              title={`Run all tests for ${epicKey} (${testsCount} children with tests)`}
              className="text-brand-600 hover:text-brand-800 text-xs font-medium flex items-center gap-0.5 whitespace-nowrap">
        ▶ Run
      </button>
    )
  if (state === 'running')
    return <span className="text-xs text-gray-500 animate-pulse">Generating…</span>
  if (state === 'done')
    return (
      <a href={`#lab-run-${runId}`} onClick={e => e.stopPropagation()}
         className="text-green-600 text-xs font-medium whitespace-nowrap" title="Lab run created — view in Playwright Lab tab">
        ✓ Run #{runId}
      </a>
    )
  return <span className="text-red-500 text-xs" title={err}>⚠ Failed</span>
}

function epicQaReadiness(e) {
  if (e.children === 0) return { level: 'gray', label: 'N/A', tip: 'No child tickets' }
  if (e.category === 'done') return { level: 'green', label: 'Done', tip: 'Epic is Done in Jira' }
  if (e.with_code === 0) return { level: 'red', label: 'No merge', tip: `0/${e.children} children have merged code` }
  if (e.tests === 0) return { level: 'red', label: 'No tests', tip: `0/${e.children} children have test file changes` }
  if (e.deployed === 0) return { level: 'amber', label: 'Not deployed', tip: `${e.with_code}/${e.children} with code but 0 deployed` }
  if (e.validated === 0) return { level: 'amber', label: 'Not validated', tip: `${e.deployed}/${e.children} deployed but 0 passed Playwright` }
  const allReady = e.deployed >= e.with_code && e.validated >= e.deployed
  return allReady
    ? { level: 'green', label: 'Ready', tip: `All merged children deployed & validated` }
    : { level: 'amber', label: 'Partial', tip: `${e.validated}/${e.children} validated, ${e.deployed}/${e.children} deployed` }
}

// ---- Epics report: exactly the rows the filters show, columns Epic / Summary / Domain / Version / Children / Progress / Open bugs
const epicVersions = (e) => ((e.versions || []).length ? e.versions : (e.child_versions || [])).join(', ')
const epicPct = (e) => (e.children ? Math.round((e.done / e.children) * 100) : 0)
const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

function epicsReportHtml(rows, base, filterText, forEmail = false) {
  const tot = rows.reduce((a, e) => ({ children: a.children + e.children, done: a.done + e.done, dev: a.dev + (e.dev_open || 0), bugs: a.bugs + (e.open_bugs || 0) }), { children: 0, done: 0, dev: 0, bugs: 0 })
  const th = 'style="text-align:left;padding:6px 8px;background:#1e3a5f;color:#fff;font-size:12px;border:1px solid #ccc"'
  const td = 'style="padding:5px 8px;border:1px solid #ddd;font-size:12px;vertical-align:top"'
  const tdr = 'style="padding:5px 8px;border:1px solid #ddd;font-size:12px;text-align:right;vertical-align:top"'
  const bar = (p) => `<div style="display:inline-block;width:70px;height:8px;background:#e5e7eb;border-radius:4px;vertical-align:middle;margin-right:6px"><div style="width:${p}%;height:8px;background:#16a34a;border-radius:4px"></div></div>`
  const body = rows.map(e => `<tr>
    <td ${td}><a href="${base}/browse/${e.key}">${e.key}</a></td><td ${td}>${escHtml(e.summary)}</td><td ${td} nowrap>${escHtml(e.status || '—')}</td><td ${td}>${escHtml(e.domain)}</td>
    <td ${td}>${escHtml(epicVersions(e)) || '—'}</td><td ${tdr}>${e.children}</td>
    <td ${td} nowrap>${forEmail ? '' : bar(epicPct(e))}${epicPct(e)}% (${e.done}/${e.children})</td>
    <td ${tdr}>${e.dev_open ?? '—'}</td>
    <td ${tdr}>${e.open_bugs ? `<a href="${base}/issues/?jql=${encodeURIComponent(`parent = ${e.key} AND issuetype = Bug AND statusCategory != Done AND status != Inspection`)}" style="color:#dc2626;font-weight:bold">${e.open_bugs}</a>` : 0}</td></tr>`).join('')
  const totalPct = tot.children ? Math.round((tot.done / tot.children) * 100) : 0
  const table = `<table style="border-collapse:collapse;width:100%;font-family:Segoe UI,Arial,sans-serif">
    <thead><tr><th ${th}>Epic</th><th ${th}>Summary</th><th ${th}>Status</th><th ${th}>Domain</th><th ${th}>Version</th><th ${th}>Children</th><th ${th}>Progress</th><th ${th}>Dev open</th><th ${th}>Open bugs</th></tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr style="font-weight:bold;background:#f3f4f6"><td ${td} colspan="5">Total — ${rows.length} epics</td><td ${tdr}>${tot.children}</td><td ${td}>${totalPct}% (${tot.done}/${tot.children})</td><td ${tdr}>${tot.dev}</td><td ${tdr}>${tot.bugs}</td></tr></tfoot></table>`
  const head = `<h2 style="font-family:Segoe UI,Arial,sans-serif;margin:0 0 4px">K1-NG Epics report</h2>
    <p style="font-family:Segoe UI,Arial,sans-serif;color:#555;font-size:12px;margin:0 0 10px">${escHtml(filterText)} · ${new Date().toLocaleString()}</p>
    <p style="font-family:Segoe UI,Arial,sans-serif;color:#777;font-size:11px;margin:0 0 10px">Dev open = stories/tasks not closed and not yet in Inspection (ready for test). Open bugs = bugs not closed and not yet in Inspection. Progress = closed children / all children.</p>`
  return { table, head }
}

function EpicsReport({ rows, base, filterText }) {
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState('')
  const flash = (m) => { setMsg(m); setTimeout(() => setMsg(''), 2500) }
  const stamp = new Date().toISOString().slice(0, 10)
  const openReport = () => {
    const { head, table } = epicsReportHtml(rows, base, filterText)
    const w = window.open('', '_blank')
    if (!w) return flash('Allow pop-ups for this site')
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>K1-NG Epics report ${stamp}</title>
      <style>@media print{.noprint{display:none}} body{margin:24px} a{color:#1d4ed8;text-decoration:none}</style></head><body>
      <div class="noprint" style="margin-bottom:12px"><button onclick="window.print()" style="padding:6px 14px;font-size:13px;cursor:pointer">Print / Save as PDF</button></div>
      ${head}${table}</body></html>`)
    w.document.close()
    setOpen(false)
  }
  const downloadCsv = () => {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = [['Epic', 'Summary', 'Status', 'Domain', 'Version', 'Children', 'Done', 'Progress %', 'Dev open', 'Open bugs', 'Ready for test', 'Jira link'].map(q).join(',')]
    for (const e of rows) lines.push([e.key, e.summary, e.status || '', e.domain, epicVersions(e), e.children, e.done, epicPct(e), e.dev_open ?? '', e.open_bugs || 0, (e.ready_for_test || 0) + (e.bugs_ready_for_test || 0), `${base}/browse/${e.key}`].map(q).join(','))
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })   // BOM so Excel reads Hebrew/UTF-8
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `k1ng-epics-${stamp}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
    setOpen(false)
  }
  const copyTable = async () => {
    const { head, table } = epicsReportHtml(rows, base, filterText, true)
    const tsv = ['Epic\tSummary\tStatus\tDomain\tVersion\tChildren\tProgress\tDev open\tOpen bugs',
      ...rows.map(e => [e.key, e.summary, e.status || '', e.domain, epicVersions(e), e.children, `${epicPct(e)}% (${e.done}/${e.children})`, e.dev_open ?? '', e.open_bugs || 0].join('\t'))].join('\n')
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([head + table], { type: 'text/html' }), 'text/plain': new Blob([tsv], { type: 'text/plain' }) })])
      flash('Copied — paste into Outlook, Teams or Excel')
    } catch {
      await navigator.clipboard?.writeText(tsv)
      flash('Copied as plain text')
    }
    setOpen(false)
  }
  return (
    <span className="relative ml-auto">
      <button className="btn-secondary text-xs px-2.5 py-1 inline-flex items-center gap-1" disabled={!rows.length} onClick={() => setOpen(o => !o)}
              title="Report of the epics the filters show: Epic, Summary, Domain, Version, Children, Progress, Dev open, Open bugs">
        <FileText className="h-3.5 w-3.5" />Report ({rows.length})<ChevronDown className="h-3 w-3" />
      </button>
      {msg && <span className="absolute right-0 top-8 z-30 whitespace-nowrap text-[11px] bg-green-50 text-green-700 border border-green-200 rounded px-2 py-0.5">{msg}</span>}
      {open && <>
        <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
        <div className="absolute right-0 top-8 z-40 w-60 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl py-1 text-xs">
          <button className="w-full text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-slate-800" onClick={openReport}><b>Open report</b><br /><span className="text-gray-500">New tab — print or save as PDF</span></button>
          <button className="w-full text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-slate-800" onClick={downloadCsv}><b>Download for Excel</b><br /><span className="text-gray-500">CSV file with Jira links</span></button>
          <button className="w-full text-left px-3 py-2 hover:bg-gray-50 dark:hover:bg-slate-800" onClick={copyTable}><b>Copy table</b><br /><span className="text-gray-500">Paste into an email, Teams or Excel</span></button>
        </div>
      </>}
    </span>
  )
}

function EpicsCard({ snap, jiraBase, openIssue, toEpicQa }) {
  const [eq, setEq] = useState('')
  const [eDom, setEDom] = useState('')
  const [eProg, setEProg] = useState('')
  const [eBugs, setEBugs] = useState('')
  const [eVer, setEVer] = useState('')
  const [eSort, setESort] = useState('children')
  const [eStatus, setEStatus] = useState('')
  const sel = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'
  const domains = useMemo(() => [...new Set(snap.epics.map(e => e.domain).filter(Boolean))].sort(), [snap])
  const versions = useMemo(() => (snap.releases || []).map(r => r.version).filter(v => v && v !== '(no fix version)'), [snap])

  const filtered = useMemo(() => {
    const t = eq.trim().toLowerCase()
    return snap.epics.filter(e => {
      if (t && !e.key.toLowerCase().includes(t) && !(e.summary || '').toLowerCase().includes(t)) return false
      if (eDom && e.domain !== eDom) return false
      if (eStatus && e.status !== eStatus) return false
      if (eBugs === 'has' && !(e.open_bugs > 0)) return false
      if (eBugs === 'none' && e.open_bugs > 0) return false
      if (eProg === '100' && e.done < e.children) return false
      if (eProg === 'partial' && (e.done === 0 || e.done >= e.children)) return false
      if (eProg === '0' && e.done > 0) return false
      if (eVer) {
        const all = [...(e.versions || []), ...(e.child_versions || [])]
        if (!all.includes(eVer)) return false
      }
      return true
    }).slice().sort((a, b) => {
      if (eSort === 'children') return b.children - a.children
      if (eSort === 'bugs') return b.open_bugs - a.open_bugs
      if (eSort === 'dev') return (b.dev_open || 0) - (a.dev_open || 0)
      if (eSort === 'code') return b.with_code - a.with_code
      if (eSort === 'progress') return (b.done / (b.children || 1)) - (a.done / (a.children || 1))
      return 0
    })
  }, [snap, eq, eDom, eProg, eBugs, eVer, eSort, eStatus])

  const anyFilter = eq || eDom || eProg || eBugs || eVer || eStatus
  const statuses = useMemo(() => [...new Set(snap.epics.map(e => e.status).filter(Boolean))].sort(), [snap])

  return (
    <Card title={`Epics (${filtered.length}${filtered.length !== snap.epics.length ? ` of ${snap.epics.length}` : ''})`} icon={ListChecks}>
      <div className="flex flex-wrap gap-2 mb-3 items-center">
        <div className="relative">
          <Search className="h-3.5 w-3.5 absolute left-2 top-1.5 text-gray-400" />
          <input value={eq} onChange={e => setEq(e.target.value)} placeholder="key or words"
                 className={`${sel} pl-7 w-44`} />
        </div>
        <select className={sel} value={eDom} onChange={e => setEDom(e.target.value)}>
          <option value="">All domains</option>{domains.map(d => <option key={d}>{d}</option>)}
        </select>
        <select className={sel} value={eStatus} onChange={e => setEStatus(e.target.value)}>
          <option value="">Any Jira status</option>{statuses.map(x => <option key={x}>{x}</option>)}
        </select>
        <select className={sel} value={eProg} onChange={e => setEProg(e.target.value)}>
          <option value="">Any progress</option>
          <option value="100">100% done</option>
          <option value="partial">Partial</option>
          <option value="0">Not started</option>
        </select>
        <select className={sel} value={eBugs} onChange={e => setEBugs(e.target.value)}>
          <option value="">Any open bugs</option>
          <option value="has">Has open bugs</option>
          <option value="none">No open bugs</option>
        </select>
        <select className={sel} value={eVer} onChange={e => setEVer(e.target.value)}>
          <option value="">Any version</option>
          {versions.map(v => <option key={v} value={v}>{v}</option>)}
        </select>
        <select className={sel} value={eSort} onChange={e => setESort(e.target.value)}>
          <option value="children">Sort: most children</option>
          <option value="bugs">Sort: most open bugs</option>
          <option value="dev">Sort: most dev open</option>
          <option value="code">Sort: most with code</option>
          <option value="progress">Sort: progress</option>
        </select>
        {anyFilter && (
          <button className="text-xs text-gray-400 hover:text-red-500 underline"
                  onClick={() => { setEq(''); setEDom(''); setEProg(''); setEBugs(''); setEVer(''); setEStatus('') }}>
            Clear
          </button>
        )}
        <EpicsReport rows={filtered} base={jiraBase}
          filterText={[eq && `search “${eq}”`, eDom && `domain ${eDom}`, eStatus && `status ${eStatus}`,
            eProg && { 100: '100% done', partial: 'partially done', 0: 'not started' }[eProg],
            eBugs && (eBugs === 'has' ? 'has open bugs' : 'no open bugs'), eVer && `version ${eVer}`].filter(Boolean).join(' · ')
            || `All ${snap.epics.length} epics`} />
      </div>
      <Table max={480} onRow={(i) => openIssue(filtered[i].key)}
             columns={[
               'Epic', 'Summary',
               { label: 'Status', tip: 'The Epic’s own status in Jira' },
               'Domain',
               { label: 'Version', tip: 'Fix version(s) assigned to this Epic in Jira. Child versions shown when the Epic itself has none.' },
               { label: 'Children', tip: 'Total child tickets (Stories, Tasks, Bugs) linked to this Epic' },
               { label: 'Progress',  tip: 'Jira completion — green = Done, blue = In progress, gray = To do' },
               { label: 'Code',      tip: 'Children with at least one MR merged to main. Example: 69/85 means 69 of the 85 child tickets have merged code.' },
               { label: 'Tests',     tip: 'Children whose MRs included test file changes. A child counts only if its linked merge request touched a test file.' },
               { label: 'Validated', tip: 'Children with a passing Playwright Lab run on the target environment.' },
               { label: 'QA',        tip: 'Overall Epic readiness: No merge → No tests → Not deployed → Not validated → Partial → Ready' },
               { label: 'Dev open', tip: 'Stories and tasks of this Epic still with dev: not closed and not yet in Inspection (ready for test). The small number is how many are already in Inspection.' },
               { label: 'Open bugs', tip: 'Bugs of this Epic still with dev: not closed and not yet in Inspection. +N RFT = bugs already in Inspection (ready for test). Click for the list.' },
               { label: 'Run tests', tip: 'Generate a combined Playwright validation script for all children of this Epic that have test file changes, then start a Lab run' },
               '',
             ]}
             rows={filtered.map(e => {
               const qa = epicQaReadiness(e)
               const tone = qa.level === 'green' ? 'green' : qa.level === 'amber' ? 'amber' : qa.level === 'red' ? 'red' : 'default'
               const ctx = `Epic ${e.key}: ${e.summary}\nDomain: ${e.domain} | Children: ${e.children} | Done: ${e.done}\nCode: ${e.with_code}/${e.children} | Tests: ${e.tests ?? 0}/${e.children} | Validated: ${e.validated ?? 0}/${e.children}\nOpen bugs: ${e.open_bugs} | QA readiness: ${qa.label} (${qa.tip})`
               const verDisplay = (e.versions || []).length > 0 ? e.versions : (e.child_versions || [])
               return [
                 <JiraLink k={e.key} base={jiraBase} />,
                 <span className="line-clamp-2">{e.summary}</span>,
                 <span className="whitespace-nowrap"><Pill tone={catTone(e.category)}>{e.status || '—'}</Pill></span>,
                 e.domain,
                 <span className="text-xs" title={(e.child_versions || []).length > 0 ? `Child versions: ${e.child_versions.join(', ')}` : ''}>
                   {verDisplay.length > 0
                     ? verDisplay.map((v, i) => (
                         <button key={v} className="text-brand-600 dark:text-brand-300 hover:underline font-mono leading-tight block"
                                 onClick={ev => { ev.stopPropagation(); setEVer(v) }}>{v}</button>
                       ))
                     : <span className="text-gray-400">—</span>}
                 </span>,
                 e.children,
                 <ProgressBar done={e.done} progress={0} todo={e.children - e.done} />,
                 e.with_code > 0
                   ? <Pill tone={e.with_code === e.children ? 'green' : 'amber'}>{e.with_code}/{e.children}</Pill>
                   : <Pill tone="red">0/{e.children}</Pill>,
                 (e.tests ?? '—') !== '—'
                   ? (e.tests > 0 ? <Pill tone={e.tests === e.children ? 'green' : 'amber'}>{e.tests}/{e.children}</Pill>
                                  : <Pill tone="red">0/{e.children}</Pill>)
                   : '—',
                 (e.validated ?? '—') !== '—'
                   ? (e.validated > 0 ? <Pill tone={e.validated === e.children ? 'green' : 'amber'}>{e.validated}/{e.children}</Pill>
                                      : <Pill tone="red">0/{e.children}</Pill>)
                   : '—',
                 <span title={qa.tip}><Pill tone={tone}>{qa.label}</Pill></span>,
                 e.dev_open == null ? '—' : (
                   <span className="inline-flex items-center gap-1 whitespace-nowrap" title={`${e.dev_open} stories/tasks still with dev · ${e.ready_for_test ?? 0} in Inspection (ready for test)`}>
                     {e.dev_open ? <Pill tone="amber">{e.dev_open}</Pill> : <span className="text-gray-400">0</span>}
                     {e.ready_for_test > 0 && <span className="text-[10px] text-blue-600">+{e.ready_for_test} RFT</span>}
                   </span>),
                 <EpicBugs epic={e} base={jiraBase} />,
                 <span className="flex items-center gap-1.5">
                   {toEpicQa && <button className="btn-primary text-[11px] px-2 py-0.5 flex items-center gap-1 whitespace-nowrap" title="Open Epic QA: what is ready, generate (Claude / Grok), run, bugs, close the epic"
                                        onClick={ev => { ev.stopPropagation(); toEpicQa(e.key) }}><ClipboardCheck className="h-3 w-3" />Epic QA</button>}
                   <RunEpicButton epicKey={e.key} testsCount={e.tests ?? 0} />
                 </span>,
                 <span className="flex gap-1.5">
                   <SendToSlack context={ctx} title={`${e.key}: ${e.summary.slice(0, 60)}`} />
                   <AddToJira issueKey={e.key} summary={e.summary} context={ctx} />
                 </span>,
               ]
             })} />
    </Card>
  )
}

// Epics column of the Releases table: epics whose own Jira fix version is this release (a link to them in Jira),
// plus epics that only reach the release through their children.
function ReleaseEpics({ r, snap, base }) {
  if (r.version === '(no fix version)') return <span className="text-gray-400">—</span>
  const own = (snap.epics || []).filter(e => (e.versions || []).includes(r.version)).length
  const viaKids = (snap.epics || []).filter(e => !(e.versions || []).includes(r.version) && (e.child_versions || []).includes(r.version)).length
  const jql = `project = ${snap.project || 'K1NG'} AND issuetype = Epic AND fixVersion = "${r.version}" ORDER BY key DESC`
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <a href={jqlUrl(base, jql)} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline inline-flex items-center gap-0.5"
         title={`Open in Jira: the epics whose fix version is ${r.version}`}>{own}<ExternalLink className="h-3 w-3" /></a>
      {viaKids > 0 && <span className="text-[10px] text-gray-500" title={`${viaKids} more epics have no fix version ${r.version} themselves, but have child tickets in it`}>+{viaKids} via children</span>}
    </span>
  )
}

function Trace({ snap, jiraBase, openIssue, toEpicQa }) {
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const [cat, setCat] = useState('open')
  const [code, setCode] = useState('')
  const [dom, setDom] = useState('')
  const [gap, setGap] = useState('')
  const [version, setVersion] = useState('')
  const [qaFilter, setQaFilter] = useState('')
  const [testsFilter, setTestsFilter] = useState('')
  const [validatedFilter, setValidatedFilter] = useState('')
  const [mergesFilter, setMergesFilter] = useState('')
  const [page, setPage] = useState(0)
  const [hideBacklog, setHideBacklog] = useState(true)
  const types = useMemo(() => [...new Set(snap.issues.map(i => i.type))].sort(), [snap])
  const domains = useMemo(() => [...new Set(snap.issues.map(i => i.domain))].sort(), [snap])
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase()
    return snap.issues.filter(i => {
      if (t && !i.key.toLowerCase().includes(t) && !i.summary.toLowerCase().includes(t)) return false
      if (type && i.type !== type) return false
      if (cat && (cat === 'open' ? i.category === 'done' : i.category !== cat)) return false
      if (code && i.code_state !== code) return false
      if (dom && i.domain !== dom) return false
      if (gap && !i.gaps.includes(gap)) return false
      if (version && !(i.versions || []).includes(version)) return false
      if (testsFilter) {
        const hasTests = i.test_files && Number(i.test_files) > 0
        if (testsFilter === 'has' && !hasTests) return false
        if (testsFilter === 'none' && hasTests) return false
      }
      if (validatedFilter) {
        const vs = i.validation?.status
        if (validatedFilter === 'passed' && vs !== 'passed') return false
        if (validatedFilter === 'failed' && vs !== 'failed') return false
        if (validatedFilter === 'none' && vs) return false
      }
      if (mergesFilter) {
        const hasMerges = i.changes && Number(i.changes) > 0
        if (mergesFilter === 'has' && !hasMerges) return false
        if (mergesFilter === 'none' && hasMerges) return false
      }
      if (qaFilter) {
        const qa = qaReadiness(i)
        if (qaFilter === 'red' && qa.level !== 'red') return false
        if (qaFilter === 'amber' && qa.level !== 'amber') return false
        if (qaFilter === 'green' && qa.level !== 'green') return false
        if (qaFilter === 'gray' && qa.level !== 'gray') return false
      }
      return true
    })
  }, [snap, q, type, cat, code, dom, gap, version, testsFilter, validatedFilter, mergesFilter, qaFilter])
  useEffect(() => setPage(0), [q, type, cat, code, dom, gap, version, testsFilter, validatedFilter, mergesFilter, qaFilter])
  const PAGE = 100
  const releases = snap.releases.filter(r => !hideBacklog || (!/backlog/i.test(r.version) && r.version !== '(no fix version)'))
  const sel = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'

  return (
    <div className="space-y-4">
      <Card title="Releases (Jira fix versions) — requirement → code → environment → validation" icon={Rocket}
            right={<label className="text-xs flex items-center gap-1"><input type="checkbox" checked={hideBacklog} onChange={e => setHideBacklog(e.target.checked)} />hide backlog</label>}>
        <Table max={360} columns={['Version', 'Epics', 'Tickets', 'Jira progress', 'With code', 'On env', 'Validated', 'Open bugs', '', '']}
               rows={releases.map(r => [<b>{r.version}</b>, <ReleaseEpics r={r} snap={snap} base={jiraBase} />, r.total, <ProgressBar done={r.done} progress={r.in_progress} todo={r.todo} />,
                 `${r.with_code} (${pct(r.with_code, r.total)})`, `${r.deployed} (${pct(r.deployed, r.total)})`, r.validated,
                 r.open_bugs ? <Pill tone="red">{r.open_bugs}</Pill> : 0,
                 <button className="text-brand-600 hover:underline" onClick={() => { setVersion(r.version === '(no fix version)' ? '' : r.version); setCat('') }}>tickets</button>,
                 <SendToSlack
                   context={`K1-NG release status — version: ${r.version}, tickets: ${r.total} (done ${r.done}, in progress ${r.in_progress}, todo ${r.todo}), with merged code: ${r.with_code} (${pct(r.with_code, r.total)}), deployed to env: ${r.deployed} (${pct(r.deployed, r.total)}), validated: ${r.validated}, open bugs: ${r.open_bugs}`}
                   title={`Release: ${r.version}`} />])} />
        <p className="text-xs text-gray-500 mt-2">With code = a merged MR names the ticket. On env = that code is in the SHA the environment runs. Validated = a passing Playwright Lab run for the ticket.</p>
      </Card>

      <EpicsCard snap={snap} jiraBase={jiraBase} openIssue={openIssue} toEpicQa={toEpicQa} />

      <Card title={`Tickets (${fmtN(rows.length)})`} icon={ListChecks}>
        <div className="flex flex-wrap gap-2 mb-3 items-center">
          <div className="relative"><Search className="h-3.5 w-3.5 absolute left-2 top-1.5 text-gray-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="key or words" className={`${sel} pl-7 w-48`} /></div>
          <select className={sel} value={type} onChange={e => setType(e.target.value)}><option value="">All types</option>{types.map(t => <option key={t}>{t}</option>)}</select>
          <select className={sel} value={cat} onChange={e => setCat(e.target.value)}>
            <option value="open">Not done</option><option value="">Any status</option><option value="new">To do</option><option value="indeterminate">In progress</option><option value="done">Done</option></select>
          <select className={sel} value={code} onChange={e => setCode(e.target.value)}><option value="">Any code state</option>
            {['none', 'merged, not deployed', 'partly deployed', 'deployed', 'merged'].map(x => <option key={x}>{x}</option>)}</select>
          <select className={sel} value={mergesFilter} onChange={e => setMergesFilter(e.target.value)}>
            <option value="">Any merges</option><option value="has">Has merges</option><option value="none">No merges</option></select>
          <select className={sel} value={testsFilter} onChange={e => setTestsFilter(e.target.value)}>
            <option value="">Any tests</option><option value="has">Has test files</option><option value="none">No test files</option></select>
          <select className={sel} value={validatedFilter} onChange={e => setValidatedFilter(e.target.value)}>
            <option value="">Any validation</option><option value="passed">Validated (passed)</option><option value="failed">Failed</option><option value="none">Not validated</option></select>
          <select className={sel} value={dom} onChange={e => setDom(e.target.value)}><option value="">All domains</option>{domains.map(d => <option key={d}>{d}</option>)}</select>
          <select className={sel} value={gap} onChange={e => setGap(e.target.value)}><option value="">Any gap</option>{GAP_FILTERS.map(g => <option key={g}>{g}</option>)}</select>
          <select className={sel} value={version} onChange={e => setVersion(e.target.value)}><option value="">All versions</option>{snap.releases.map(r => <option key={r.version}>{r.version}</option>)}</select>
          <select className={sel} value={qaFilter} onChange={e => setQaFilter(e.target.value)}>
            <option value="">Any QA readiness</option>
            <option value="red">🔴 Not ready / No merge / No tests</option>
            <option value="amber">🟡 Partial (not deployed / not validated)</option>
            <option value="green">🟢 Ready</option>
            <option value="gray">⚪ N/A (Epic / ProductTask)</option>
          </select>
          {(q || type || cat !== 'open' || code || dom || gap || version || testsFilter || validatedFilter || mergesFilter || qaFilter) && (
            <button className="text-xs text-gray-400 hover:text-red-500 underline"
                    onClick={() => { setQ(''); setType(''); setCat('open'); setCode(''); setDom(''); setGap(''); setVersion(''); setTestsFilter(''); setValidatedFilter(''); setMergesFilter(''); setQaFilter('') }}>
              Clear all
            </button>
          )}
        </div>
        {type === 'Epic' && (
          <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded px-3 py-2 mb-2 flex items-center gap-2">
            <span>ℹ️</span>
            <span>Epics are tracked in the <strong>Epics section</strong> below — this Tickets list shows child issues only. The Epic type filter above finds epics that appear as a parent field on child tickets.</span>
          </div>
        )}
        <Table max={620} onRow={(i) => openIssue(rows[page * PAGE + i].key)}
               columns={['Key', 'Type', 'Summary', 'Status', 'Domain', 'Code', 'Merges', 'Tests', 'Validated', 'Gaps', 'QA', '']}
               rows={rows.slice(page * PAGE, page * PAGE + PAGE).map(i => {
                 const qa = qaReadiness(i)
                 const ctx = `Ticket ${i.key} — ${i.type}: ${i.summary}\nStatus: ${i.status} | Domain: ${i.domain} | Code: ${i.code_state}\nTests: ${i.test_files || 0} files | Gaps: ${i.gaps.join(', ') || 'none'}\nQA readiness: ${qa.label} (${qa.tip})`
                 return [
                   <JiraLink k={i.key} base={jiraBase} />, i.type, <span className="line-clamp-2">{i.summary}</span>,
                   <Pill tone={catTone(i.category)}>{i.status}</Pill>, i.domain, <Pill tone={codeTone(i.code_state)}>{i.code_state}</Pill>,
                   i.changes || '—', i.test_files || '—',
                   i.validation ? <Pill tone={runTone(i.validation.status)}>{i.validation.status}</Pill> : '—',
                   <span className="flex flex-wrap gap-1">{i.gaps.map(g => <Pill key={g} tone="amber">{g}</Pill>)}</span>,
                   <span title={qa.tip}><Pill tone={qa.level === 'green' ? 'green' : qa.level === 'amber' ? 'amber' : 'red'}>{qa.label}</Pill></span>,
                   <span className="flex gap-1.5">
                     <SendToSlack context={ctx} title={`${i.key}: ${i.summary.slice(0, 60)}`} />
                     <AddToJira issueKey={i.key} summary={i.summary} context={ctx} />
                   </span>,
                 ]
               })} />
        {rows.length > PAGE && (
          <div className="flex items-center gap-2 mt-2 text-xs">
            <button className="btn-secondary text-xs" disabled={!page} onClick={() => setPage(p => p - 1)}>Previous</button>
            <span>{page * PAGE + 1}–{Math.min(rows.length, (page + 1) * PAGE)} of {rows.length}</span>
            <button className="btn-secondary text-xs" disabled={(page + 1) * PAGE >= rows.length} onClick={() => setPage(p => p + 1)}>Next</button>
          </div>
        )}
      </Card>

    </div>
  )
}

function IssueDrawer({ issueKey, onClose, jiraBase, toLab, toAdvisor, snap }) {
  const q = useQuery({ queryKey: ['ng-issue', issueKey], queryFn: () => get(`/issue/${issueKey}`) })
  const gen = useMutation({ mutationFn: () => post('/ai/lab-script', { issue_key: issueKey }),
                            onSuccess: (d) => { toLab({ name: d.name, script: d.script, issue_key: d.issue_key, notes: d }); onClose() } })
  const d = q.data
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={onClose}>
      <div className="w-full max-w-3xl h-full overflow-auto bg-white dark:bg-slate-900 shadow-xl p-5 space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-start gap-2">
          <div className="flex-1">
            <p className="text-xs text-gray-500">{d?.type} · {d?.status}{d?.versions?.length ? ` · ${d.versions.join(', ')}` : ''}</p>
            <h2 className="font-semibold"><JiraLink k={d?.key || issueKey} base={jiraBase} /> {d?.summary}</h2>
          </div>
          <button onClick={onClose}><X className="h-5 w-5" /></button>
        </div>
        {q.isLoading && <Loader2 className="h-5 w-5 animate-spin" />}
        <ErrorBox error={q.error || gen.error} />
        {d && (
          <>
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary text-xs flex items-center gap-1" disabled={gen.isPending} onClick={() => gen.mutate()}>
                {gen.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}Generate a validation script (Playwright Lab)</button>
              <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => { toAdvisor({ issue_key: d.key }); onClose() }}>
                <Sparkles className="h-3 w-3" />Alternative tests (Grok)</button>
              <a className="btn-secondary text-xs flex items-center gap-1" href={d.url} target="_blank" rel="noreferrer"><ExternalLink className="h-3 w-3" />Open in Jira</a>
            </div>
            {d.row && (
              <div className="flex flex-wrap gap-2 text-xs items-center">
                <span>Domain <b>{d.row.domain}</b></span><Pill tone={codeTone(d.row.code_state)}>{d.row.code_state}</Pill>
                <span>{d.row.changes} merges · {d.row.test_files} test files changed</span>
                {d.row.gaps.map(g => <Pill key={g} tone="amber">{g}</Pill>)}
              </div>
            )}
            <UxForIssue snap={snap} issueKey={d.key} parentKey={d.parent} />
            <Card title="Description"><pre className="whitespace-pre-wrap text-xs font-sans max-h-72 overflow-auto">{d.description || '(empty)'}</pre></Card>
            <Card title={`Merges to main (${d.changes.length})`} icon={GitMerge}>
              <Table max={260} columns={['When', 'SHA', 'Change', 'On env']}
                     rows={d.changes.map(c => [when(c.date), <span className="font-mono">{c.sha}</span>, c.subject,
                       c.deployed === true ? <Pill tone="green">deployed</Pill> : c.deployed === false ? <Pill tone="amber">not yet</Pill> : '?'])} />
              {!d.changes.length && <p className="text-xs text-gray-500 mt-1">Only the latest 150 merges are kept in the snapshot; older work shows in the counters but not here.</p>}
            </Card>
            {!!d.links.length && (
              <Card title="Links"><ul className="text-xs space-y-1">{d.links.map((l, i) => <li key={i}>{l.type}: <JiraLink k={l.key} base={jiraBase} /> {l.summary}</li>)}</ul></Card>
            )}
            <Card title={`Playwright Lab runs (${d.lab_runs.length})`} icon={PlayCircle}>
              <ul className="text-xs space-y-1">{d.lab_runs.map(r => <li key={r.id}>#{r.id} <Pill tone={runTone(r.status)}>{r.status}</Pill> {r.name} · {when(r.created_at)}</li>)}</ul>
              {!d.lab_runs.length && <p className="text-xs text-gray-500">Not validated on the environment yet.</p>}
            </Card>
          </>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- UX reference

const AC_KIND_TONE = { ui: 'blue', behaviour: 'purple', system: 'gray' }
const STATE_TONE = { Empty: 'gray', Loading: 'blue', Populated: 'green', Error: 'red', 'Permission-denied': 'amber', Degraded: 'amber' }

function acChecklist(e) {
  const lines = [`# ${e.epic} — ${e.title} (${e.epic_key})`, '']
  e.stories.forEach(s => {
    lines.push(`## ${s.id} ${s.title} (${s.key})`)
    s.acs.forEach(a => lines.push(`- [ ] ${a.id} [${a.kind}] ${a.text}`))
    lines.push('')
  })
  ;(e.extra?.surfaces || []).forEach(sf => {
    lines.push(`## Surface: ${sf.name}`)
    ;(sf.states || []).forEach(st => lines.push(`- [ ] ${st}: ${sf.details?.[st] || ''}`))
    lines.push('')
  })
  return lines.join('\n')
}

function UxEpic({ e, jiraBase, openIssue, toAdvisor }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const surfaces = e.extra?.surfaces || []
  const notes = e.extra?.fpdStates || []
  return (
    <div className="border border-gray-200 dark:border-slate-700 rounded">
      <button onClick={() => setOpen(o => !o)} className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-gray-50 dark:hover:bg-slate-800">
        <span className="font-mono text-xs text-gray-500 w-16">{e.epic}</span>
        <span className="font-medium text-sm flex-1 min-w-[16rem]">{e.title}</span>
        <JiraLink k={e.epic_key} base={jiraBase} />
        {e.jira && <Pill tone={catTone(e.jira.category)}>{e.jira.status}</Pill>}
        <span className="text-xs text-gray-500">{e.stories.length} stories · {e.acs} ACs</span>
        <span className="text-xs" title="Acceptance criteria named in a repository test">
          <Pill tone={e.acs_tested ? 'green' : 'gray'}>{e.acs_tested}/{e.acs} in tests</Pill></span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-3 border-t border-gray-100 dark:border-slate-700">
          <div className="flex flex-wrap gap-2 pt-3 items-center text-xs">
            {e.figma_url && <a className="btn-secondary text-xs flex items-center gap-1" href={e.figma_url} target="_blank" rel="noreferrer"><ExternalLink className="h-3 w-3" />Figma page</a>}
            {e.design_task_key && <span>Design task <JiraLink k={e.design_task_key} base={jiraBase} /> {e.design_task && <Pill tone={catTone(e.design_task.category)}>{e.design_task.status}</Pill>}</span>}
            <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => toAdvisor({ issue_key: e.epic_key })}><Sparkles className="h-3 w-3" />Test ideas for the epic</button>
            <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => { navigator.clipboard.writeText(acChecklist(e)); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
              <Copy className="h-3 w-3" />{copied ? 'Copied' : 'Copy AC checklist'}</button>
          </div>

          {e.stories.map(s => (
            <div key={s.key || s.id} className="border border-gray-100 dark:border-slate-700 rounded p-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-mono text-xs text-gray-500">{s.id}</span>
                <span className="font-medium flex-1">{s.title}</span>
                {s.key && <button className="font-mono text-xs text-brand-600 dark:text-brand-300 hover:underline" onClick={() => openIssue(s.key)}>{s.key}</button>}
                {s.jira ? <><Pill tone={catTone(s.jira.category)}>{s.jira.status}</Pill><Pill tone={codeTone(s.jira.code_state)}>{s.jira.code_state}</Pill></> : <Pill>not in Jira</Pill>}
                {s.key && <button className="text-xs text-brand-600 hover:underline" onClick={() => toAdvisor({ issue_key: s.key })}>test ideas</button>}
              </div>
              {s.note && <p className="text-xs text-gray-500 mt-1">{s.note}</p>}
              <ul className="mt-1.5 space-y-0.5">
                {s.acs.map(a => (
                  <li key={a.id} className="text-xs flex gap-2 items-start">
                    {a.tested ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5" style={{ color: STATUS.good }} /> : <CircleDot className="h-3.5 w-3.5 shrink-0 mt-0.5 text-gray-300" />}
                    <span className="font-mono text-gray-500 w-20 shrink-0">{a.id}</span>
                    <Pill tone={AC_KIND_TONE[a.kind] || 'gray'}>{a.kind}</Pill>
                    <span>{a.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          {!!surfaces.length && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Surfaces — the states every screen must handle</p>
              <Table max={420} columns={['Surface', ...[...new Set(surfaces.flatMap(sf => sf.states || []))]]}
                     rows={surfaces.map(sf => [<b>{sf.name}</b>, ...[...new Set(surfaces.flatMap(x => x.states || []))].map(st =>
                       sf.details?.[st] ? <span><Pill tone={STATE_TONE[st] || 'gray'}>{st}</Pill><br />{sf.details[st]}</span> : '—')])} />
            </div>
          )}
          {!!notes.length && (
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Design notes</p>
              <ul className="text-xs space-y-0.5">{notes.map((n, i) => <li key={i}><span className="font-mono text-gray-500">{n.story}</span> <b>{n.name}</b>: {n.text}</li>)}</ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function UxTab({ snap, jiraBase, openIssue, toAdvisor }) {
  const qc = useQueryClient()
  const refreshUx = useMutation({ mutationFn: () => post('/ux/refresh'), onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-snapshot'] }) })
  const [q, setQ] = useState('')
  const ux = snap.ux
  if (!ux) {
    return (
      <Card title="UX reference" icon={Palette}>
        <p className="text-sm text-gray-500">Not loaded yet. The hub reads the epic-by-epic UX spec from the K1 prototype on every refresh.</p>
        <button className="btn-primary text-sm mt-2" disabled={refreshUx.isPending} onClick={() => refreshUx.mutate()}>{refreshUx.isPending ? 'Reading…' : 'Read it now'}</button>
        <ErrorBox error={refreshUx.error} />
      </Card>
    )
  }
  const t = q.trim().toLowerCase()
  const epics = ux.epics.filter(e => !t || JSON.stringify(e).toLowerCase().includes(t))
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-3">
        <Stat label="UX spec release" value={ux.release} sub={`spec of ${when(ux.spec_generated_at)}`} />
        <Stat label="Epics · stories" value={`${ux.epics.length} · ${ux.story_count}`} sub="with design tasks and Figma pages" />
        <Stat label="Acceptance criteria" value={fmtN(ux.ac_count)} sub={`${ux.acs_tested} named in repository tests`} />
        <Stat label="Stories with code" value={fmtN(ux.stories_with_code)} sub="a merged MR names the story" />
        <div className="card px-4 py-3 text-xs space-y-1.5">
          <a className="flex items-center gap-1 text-brand-600 dark:text-brand-300 hover:underline" href={ux.source_url} target="_blank" rel="noreferrer"><ExternalLink className="h-3 w-3" />Open the prototype</a>
          {ux.figma_file_url && <a className="flex items-center gap-1 text-brand-600 dark:text-brand-300 hover:underline" href={ux.figma_file_url} target="_blank" rel="noreferrer"><ExternalLink className="h-3 w-3" />Figma file "NextGen"</a>}
          <button className="flex items-center gap-1 text-brand-600 hover:underline" disabled={refreshUx.isPending} onClick={() => refreshUx.mutate()}>
            <RefreshCw className={`h-3 w-3 ${refreshUx.isPending ? 'animate-spin' : ''}`} />Re-read the spec</button>
          <p className="text-gray-400">read {ago(ux.fetched_at)}</p>
        </div>
      </div>
      <ErrorBox error={refreshUx.error} />
      <Card title="Epics in the UX spec" icon={Palette} right={
        <div className="relative"><Search className="h-3.5 w-3.5 absolute left-2 top-1.5 text-gray-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="search ACs, states…" className="border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs pl-7 w-56" /></div>}>
        <p className="text-xs text-gray-500 mb-3">
          The agreed UI/UX for each epic: stories with numbered acceptance criteria, the states every surface must handle (empty, loading, populated, error,
          permission-denied, degraded) and responsive/RTL notes — read from the K1 prototype, linked to Jira and to the Figma page. The AI advisor and the Lab
          script generator use these as the expected behaviour for any ticket in these epics.
        </p>
        <div className="space-y-2">{epics.map(e => <UxEpic key={e.epic_key || e.epic} e={e} jiraBase={jiraBase} openIssue={openIssue} toAdvisor={toAdvisor} />)}</div>
      </Card>
    </div>
  )
}

function UxForIssue({ snap, issueKey, parentKey }) {
  const ux = snap?.ux
  if (!ux) return null
  const hits = []
  ux.epics.forEach(e => {
    const stories = e.stories.filter(s => s.key === issueKey)
    if (stories.length) hits.push({ e, stories })
    else if ([e.epic_key, e.design_task_key].includes(issueKey) || e.epic_key === parentKey) hits.push({ e, stories: e.stories })
  })
  if (!hits.length) return null
  return (
    <Card title="UX reference (prototype spec)" icon={Palette}>
      {hits.map(({ e, stories }) => (
        <div key={e.epic_key} className="text-xs space-y-1.5">
          <p className="font-medium">{e.epic} — {e.title} {e.figma_url && <a className="text-brand-600 hover:underline ml-1" href={e.figma_url} target="_blank" rel="noreferrer">Figma</a>}</p>
          {stories.map(s => (
            <div key={s.id}>
              <p className="font-medium">{s.id} {s.title}</p>
              <ul className="ml-2 space-y-0.5">{s.acs.map(a => (
                <li key={a.id} className="flex gap-2"><span className="font-mono text-gray-500 w-20 shrink-0">{a.id}</span><span>{a.text}</span>{a.tested && <Pill tone="green">in tests</Pill>}</li>))}</ul>
            </div>
          ))}
        </div>
      ))}
    </Card>
  )
}

// ---------------------------------------------------------------- domains

const GRADE_TONE = { strong: 'green', adequate: 'amber', thin: 'amber', missing: 'red' }
const REC_TYPE_LABEL = { manual_test: '🧪 Manual', automation: '🤖 Automation', jira: '📋 Jira' }

function CreateTestButton({ rec, domain }) {
  const qc = useQueryClient()
  const [state, setState] = useState('idle') // idle | form | saving | done | error
  const TYPE_MAP = { manual_test: 'manual', automation: 'ui-e2e', jira: 'manual' }
  const [form, setForm] = useState(null)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const inp = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs w-full'
  const sel = inp

  function open() {
    setForm({
      name: rec.action.slice(0, 140),
      test_type: TYPE_MAP[rec.type] || 'manual',
      area: '',
      domain,
      priority: rec.priority,
      description: rec.detail,
      jira_key: '',
    })
    setState('form')
  }

  async function save() {
    setState('saving')
    try {
      await post('/tests/recommendations', form)
      qc.invalidateQueries({ queryKey: ['ng-recs'] })
      setState('done')
    } catch { setState('error') }
  }

  if (state === 'done') return <span className="text-xs text-green-600 dark:text-green-400 font-medium">✓ Added to QA Recommendations</span>

  if (state === 'idle') return (
    <button onClick={open}
            className="mt-1 text-xs text-purple-600 dark:text-purple-400 hover:underline flex items-center gap-0.5">
      <span>+</span> Create Test
    </button>
  )

  return (
    <div className="mt-2 p-2.5 border border-purple-200 dark:border-purple-700 rounded-lg bg-purple-50 dark:bg-purple-900/20 space-y-2 text-xs">
      <p className="font-semibold text-purple-800 dark:text-purple-300">New QA Recommended Test</p>
      <div className="grid grid-cols-2 gap-1.5">
        <div className="col-span-2">
          <label className="text-[10px] text-gray-500 block mb-0.5">Test name *</label>
          <input className={inp} value={form.name} onChange={e => set('name', e.target.value)} />
        </div>
        <div>
          <label className="text-[10px] text-gray-500 block mb-0.5">Type</label>
          <select className={sel} value={form.test_type} onChange={e => set('test_type', e.target.value)}>
            <option value="ui-e2e">UI e2e (Playwright)</option>
            <option value="api-e2e">API e2e</option>
            <option value="unit">Unit / integration</option>
            <option value="manual">Manual</option>
          </select>
        </div>
        <div>
          <label className="text-[10px] text-gray-500 block mb-0.5">Priority</label>
          <select className={sel} value={form.priority} onChange={e => set('priority', e.target.value)}>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
        <div>
          <label className="text-[10px] text-gray-500 block mb-0.5">Area / module</label>
          <input className={inp} value={form.area} onChange={e => set('area', e.target.value)} placeholder="e.g. cameras, ptz" />
        </div>
        <div>
          <label className="text-[10px] text-gray-500 block mb-0.5">Jira key (optional)</label>
          <input className={inp} value={form.jira_key} onChange={e => set('jira_key', e.target.value)} placeholder="K1NG-1234" />
        </div>
        <div className="col-span-2">
          <label className="text-[10px] text-gray-500 block mb-0.5">What to test</label>
          <textarea className={inp + ' resize-none'} rows={2} value={form.description} onChange={e => set('description', e.target.value)} />
        </div>
      </div>
      {state === 'error' && <p className="text-red-500">Failed to save — try again</p>}
      <div className="flex gap-2">
        <button onClick={save} disabled={!form.name || state === 'saving'}
                className="px-3 py-1 bg-purple-600 text-white rounded text-xs hover:bg-purple-700 disabled:opacity-50">
          {state === 'saving' ? 'Saving…' : 'Save'}
        </button>
        <button onClick={() => setState('idle')}
                className="px-3 py-1 border border-gray-300 dark:border-slate-600 rounded text-xs hover:bg-gray-50 dark:hover:bg-slate-700">
          Cancel
        </button>
      </div>
    </div>
  )
}

function DomainAnalysisPanel({ result, loading, error }) {
  if (loading) return (
    <div className="p-4 flex items-center gap-2 text-sm text-gray-500">
      <Loader2 className="h-4 w-4 animate-spin" /> Analysing domain — this may take 15–30 s…
    </div>
  )
  if (error) return <div className="p-4 text-sm text-red-500">{error}</div>
  if (!result) return null
  const { bug_analysis: ba, e2e_coverage: ec, coverage_gaps: gaps, recommendations: recs } = result
  return (
    <div className="border-t border-brand-200 dark:border-brand-800 bg-brand-50/40 dark:bg-slate-800/60 p-4 space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Bugs */}
        <div className="space-y-2 min-w-0 overflow-hidden break-words">
          <p className="font-semibold text-sm flex items-center gap-1.5">
            <span className="text-red-500">🐛</span> Bug Analysis
            <Pill tone="red">{result.open_bugs_count} open</Pill>
          </p>
          <p className="text-xs text-gray-600 dark:text-gray-300">{ba.summary}</p>
          {ba.themes.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {ba.themes.map((t, i) => <Pill key={i} tone="default">{t}</Pill>)}
            </div>
          )}
          {ba.critical_bugs.length > 0 && (
            <div className="space-y-0.5">
              <p className="text-xs font-medium text-red-600 dark:text-red-400">Critical:</p>
              {ba.critical_bugs.map(b => (
                <p key={b.key} className="text-xs text-gray-600 dark:text-gray-300">
                  <span className="font-mono text-brand-600 dark:text-brand-300">{b.key}</span> — {b.reason}
                </p>
              ))}
            </div>
          )}
          {ba.patterns && <p className="text-xs text-gray-500 italic">{ba.patterns}</p>}
        </div>

        {/* E2E Coverage */}
        <div className="space-y-2 min-w-0 overflow-hidden break-words">
          <p className="font-semibold text-sm flex items-center gap-1.5">
            <span>🎯</span> E2E Coverage
            <Pill tone={GRADE_TONE[ec.grade] || 'default'}>{ec.grade} · {result.e2e_test_count} tests</Pill>
          </p>
          <p className="text-xs text-gray-600 dark:text-gray-300">{ec.what_is_covered}</p>
          {ec.covered_flows.length > 0 && (
            <ul className="text-xs text-gray-500 dark:text-gray-400 list-disc list-inside space-y-0.5">
              {ec.covered_flows.map((f, i) => <li key={i}>{f}</li>)}
            </ul>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Coverage Gaps */}
        <div className="space-y-2 min-w-0 overflow-hidden break-words">
          <p className="font-semibold text-sm flex items-center gap-1.5">
            <span className="text-amber-500">⚠️</span> Coverage Gaps
          </p>
          <ul className="text-xs text-gray-600 dark:text-gray-300 space-y-1">
            {gaps.map((g, i) => (
              <li key={i} className="flex gap-1.5">
                <span className="text-amber-400 flex-shrink-0">•</span>{g}
              </li>
            ))}
          </ul>
        </div>

        {/* Recommendations */}
        <div className="space-y-2 min-w-0 overflow-hidden break-words">
          <p className="font-semibold text-sm flex items-center gap-1.5">
            <span className="text-green-500">✅</span> Recommendations
          </p>
          <div className="space-y-2">
            {recs.map((r, i) => (
              <div key={i} className={`rounded p-2 text-xs space-y-0.5 ${r.priority === 'high' ? 'bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800' : r.priority === 'medium' ? 'bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800' : 'bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600'}`}>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-medium">{r.action}</span>
                  <Pill tone={r.priority === 'high' ? 'red' : r.priority === 'medium' ? 'amber' : 'default'}>{r.priority}</Pill>
                  <span className="text-gray-400">{REC_TYPE_LABEL[r.type] || r.type}</span>
                </div>
                <p className="text-gray-500 dark:text-gray-400">{r.detail}</p>
                <CreateTestButton rec={r} domain={result.domain} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <p className="text-[10px] text-gray-400">Generated {result.generated_at ? new Date(result.generated_at).toLocaleString() : ''}</p>
    </div>
  )
}

function DomainRowAnalyzable({ d, toAdvisor }) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  async function analyze() {
    setOpen(o => !o)
    if (result || loading) return
    setLoading(true); setError(null)
    try {
      const r = await post('/ai/domain-analysis', { domain: d.domain })
      setResult(r)
    } catch (e) {
      setError(String(e.message || e))
    } finally { setLoading(false) }
  }

  const tone = d.risk_level === 'high' ? 'red' : d.risk_level === 'medium' ? 'amber' : 'green'
  return (
    <div className={`border border-gray-100 dark:border-slate-700 rounded-lg overflow-hidden mb-1.5 ${open ? 'ring-1 ring-brand-400 dark:ring-brand-600' : ''}`}>
      <div className="grid gap-x-3 items-center px-3 py-2 hover:bg-gray-50 dark:hover:bg-slate-800/50 cursor-pointer text-sm"
           style={{ gridTemplateColumns: '140px 180px 90px 100px 60px 60px 60px 70px 80px 1fr auto' }}
           onClick={analyze}>
        <span className="font-semibold truncate">{d.domain}</span>
        <RiskBar value={d.risk} level={d.risk_level} />
        <span className="text-xs text-gray-500">{d.changes_30d} / {d.changes_14d}</span>
        <span className="text-xs text-gray-500">{d.test_share == null ? '—' : `${Math.round(d.test_share * 100)}%`}</span>
        <span className="text-xs">{fmtN(d.ui_tests)}</span>
        <span className="text-xs">{fmtN(d.api_cases)}</span>
        <span className="text-xs">{fmtN(d.unit_cases)}</span>
        <span>{d.open_bugs ? <Pill tone="red">{d.open_bugs}</Pill> : <span className="text-xs text-gray-400">0</span>}</span>
        <span className="text-xs text-gray-500">{d.open_issues || 0}</span>
        <span className="text-xs text-gray-400 truncate" title={d.reasons.join('; ')}>{d.reasons.slice(0, 2).join('; ') || '—'}</span>
        <button
          className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${open ? 'bg-brand-600 text-white' : 'bg-brand-50 dark:bg-brand-900/30 text-brand-600 dark:text-brand-300 border border-brand-200 dark:border-brand-700 hover:bg-brand-100 dark:hover:bg-brand-800/40'}`}
          onClick={e => { e.stopPropagation(); analyze() }}>
          {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          {loading ? 'Analysing…' : open ? 'Close' : 'Analyze'}
        </button>
      </div>
      {open && <DomainAnalysisPanel result={result} loading={loading} error={error} />}
    </div>
  )
}

function Domains({ snap, toAdvisor }) {
  return (
    <div className="space-y-4">
      <Card title="QA risk by domain" icon={ShieldAlert}>
        {/* Header row */}
        <div className="grid gap-x-3 px-3 py-1.5 text-xs font-medium text-gray-500 dark:text-slate-400 border-b border-gray-100 dark:border-slate-700 mb-1"
             style={{ gridTemplateColumns: '140px 180px 90px 100px 60px 60px 60px 70px 80px 1fr auto' }}>
          <span>Domain</span><span>Risk</span><span>Merges 30d/14d</span><span>Test share</span>
          <span>UI e2e</span><span>API e2e</span><span>Unit</span><span>Open bugs</span><span>Open tickets</span>
          <span>Why</span><span></span>
        </div>
        {snap.domains.map(d => <DomainRowAnalyzable key={d.domain} d={d} toAdvisor={toAdvisor} />)}
        <p className="text-xs text-gray-500 mt-2">
          Domains come from the paths each MR changed (libs/&lt;scope&gt;, web pages, connectors…) and, for tickets without code, from their wording.
          The risk score adds open bugs, churn in the last 14 days, merges that changed no test, thin e2e coverage, undeployed and unvalidated work.
          Click <b>Analyze</b> on any row for a full AI breakdown — bugs, E2E scenarios covered, gaps and recommendations.
        </p>
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- tests helpers

const ciTone = (s) => ({ success: 'green', failed: 'red', running: 'blue', pending: 'amber', canceled: 'gray', skipped: 'gray', manual: 'gray' }[s] || 'gray')
const priTone = (p) => ({ high: 'red', medium: 'amber', low: 'blue' }[p] || 'gray')
const recTone = (s) => ({ suggested: 'purple', 'in-progress': 'amber', done: 'green' }[s] || 'gray')

function ExpandRow({ label, children }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(o => !o)}
              className="flex items-center gap-1 text-brand-600 dark:text-brand-300 hover:underline text-xs">
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        {label}
      </button>
      {open && <div className="mt-1">{children}</div>}
    </>
  )
}

function TestNameList({ names }) {
  const [all, setAll] = useState(false)
  const shown = all ? names : names.slice(0, 15)
  return (
    <div className="bg-gray-50 dark:bg-slate-800 rounded p-2 text-xs space-y-0.5 mt-1">
      {shown.map((n, i) => (
        <div key={i} className="text-gray-700 dark:text-gray-300 truncate flex gap-1.5" title={n}>
          <span className="text-gray-400 dark:text-gray-500 select-none font-mono w-6 text-right flex-shrink-0">{i + 1}.</span>
          <span>{n}</span>
        </div>
      ))}
      {names.length > 15 && !all && (
        <button onClick={() => setAll(true)} className="text-brand-600 dark:text-brand-300 hover:underline mt-1">
          + {names.length - 15} more…
        </button>
      )}
    </div>
  )
}

function AiDescCell({ area, testNames }) {
  const [desc, setDesc] = useState(null)
  const [loading, setLoading] = useState(false)
  async function load() {
    if (desc || loading) return
    setLoading(true)
    try {
      const r = await post('/tests/describe', { area, test_names: testNames })
      setDesc(r.description)
    } catch { setDesc('') }
    finally { setLoading(false) }
  }
  return (
    <ExpandRow label={loading ? 'Loading…' : desc ? 'What it tests' : 'Ask AI'}>
      {!desc && !loading && (
        <button onClick={load} className="text-xs text-brand-600 hover:underline">Generate description</button>
      )}
      {loading && <Loader2 className="h-3 w-3 animate-spin inline" />}
      {desc && <p className="text-xs text-gray-600 dark:text-gray-400 italic mt-1">{desc}</p>}
    </ExpandRow>
  )
}

function AddRecommendationForm({ onAdd, onCancel }) {
  const [form, setForm] = useState({ name: '', test_type: 'ui-e2e', area: '', domain: '', priority: 'medium', description: '', jira_key: '' })
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))
  const sel = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'
  const inp = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs w-full'
  return (
    <div className="border border-dashed border-purple-300 dark:border-purple-700 rounded p-3 bg-purple-50 dark:bg-purple-900/20 space-y-2 text-xs">
      <p className="font-semibold text-purple-800 dark:text-purple-300">Add QA Recommended Test</p>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-gray-500 mb-0.5">Test name *</label>
          <input className={inp} value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. PTZ presets persist across sessions" />
        </div>
        <div>
          <label className="block text-gray-500 mb-0.5">Area / module</label>
          <input className={inp} value={form.area} onChange={e => set('area', e.target.value)} placeholder="e.g. cameras, ptz, bookmarks" />
        </div>
        <div>
          <label className="block text-gray-500 mb-0.5">Type</label>
          <select className={sel} value={form.test_type} onChange={e => set('test_type', e.target.value)}>
            <option value="ui-e2e">UI e2e (Playwright)</option>
            <option value="api-e2e">API e2e</option>
            <option value="unit">Unit / integration</option>
            <option value="manual">Manual</option>
          </select>
        </div>
        <div>
          <label className="block text-gray-500 mb-0.5">Priority</label>
          <select className={sel} value={form.priority} onChange={e => set('priority', e.target.value)}>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
        <div>
          <label className="block text-gray-500 mb-0.5">Jira key (optional)</label>
          <input className={inp} value={form.jira_key} onChange={e => set('jira_key', e.target.value)} placeholder="K1NG-1234" />
        </div>
        <div>
          <label className="block text-gray-500 mb-0.5">Domain</label>
          <input className={inp} value={form.domain} onChange={e => set('domain', e.target.value)} placeholder="e.g. Video" />
        </div>
      </div>
      <div>
        <label className="block text-gray-500 mb-0.5">Description / what to test</label>
        <textarea className={inp + ' resize-none'} rows={2} value={form.description} onChange={e => set('description', e.target.value)} placeholder="Describe the scenario or gap this test should cover…" />
      </div>
      <div className="flex gap-2 mt-1">
        <button onClick={() => form.name && onAdd(form)}
                className="px-3 py-1 bg-purple-600 text-white rounded text-xs hover:bg-purple-700 disabled:opacity-50"
                disabled={!form.name}>Add</button>
        <button onClick={onCancel} className="px-3 py-1 border border-gray-300 dark:border-slate-600 rounded text-xs hover:bg-gray-50 dark:hover:bg-slate-700">Cancel</button>
      </div>
    </div>
  )
}

function RecCard({ r, updM, delM, jiraBase, toLab }) {
  const [editingNote, setEditingNote] = useState(false)
  const [noteText, setNoteText] = useState(r.description || '')
  const typeLabel = { 'ui-e2e': 'UI e2e', 'api-e2e': 'API e2e', unit: 'Unit', manual: 'Manual' }

  function saveNote() {
    updM.mutate({ id: r.id, data: { description: noteText } })
    setEditingNote(false)
  }

  function handleCreateAutomation() {
    const script = `import { test, expect } from '@playwright/test'

// Auto-generated from QA recommendation: ${r.name}
// Area: ${r.area || 'general'} | Priority: ${r.priority}
// ${r.description ? '// ' + r.description : ''}

test('${r.name}', async ({ page }) => {
  // TODO: implement the test steps
  await page.goto('/')

})
`
    toLab({ name: r.name, script, issue_key: r.jira_key || undefined })
  }

  return (
    <div className="border border-gray-200 dark:border-slate-700 rounded p-2 text-xs">
      <div className="flex items-start gap-2 flex-wrap">
        <Pill tone="purple">QA</Pill>
        <Pill tone={priTone(r.priority)}>{r.priority}</Pill>
        <Pill tone="gray">{typeLabel[r.test_type] || r.test_type}</Pill>
        <Pill tone={recTone(r.status)}>{r.status}</Pill>
        {r.area && <Pill tone="gray">{r.area}</Pill>}
        {r.jira_key && <JiraLink k={r.jira_key} base={jiraBase} />}
        <span className="flex-1 font-medium text-gray-800 dark:text-gray-200">{r.name}</span>
        <div className="flex items-center gap-1 ml-auto">
          {r.test_type === 'ui-e2e' && toLab && (
            <button onClick={handleCreateAutomation}
                    className="flex items-center gap-0.5 text-brand-600 dark:text-brand-400 hover:underline font-medium"
                    title="Open in Playwright Lab">
              <Play className="h-3 w-3" /> Create Automation
            </button>
          )}
          <button onClick={() => { setNoteText(r.description || ''); setEditingNote(e => !e) }}
                  className={`${editingNote || r.description ? 'text-brand-500' : 'text-gray-400'} hover:text-brand-600 dark:hover:text-brand-400 transition-colors`}
                  title="Add / edit note">
            <MessageSquare className="h-3.5 w-3.5" />
          </button>
          {r.status !== 'done' && (
            <button onClick={() => updM.mutate({ id: r.id, data: { status: r.status === 'suggested' ? 'in-progress' : 'done' } })}
                    className="text-gray-400 hover:text-green-600 dark:hover:text-green-400 transition-colors" title="Advance status">
              <CheckCircle2 className="h-3.5 w-3.5" />
            </button>
          )}
          <button onClick={() => { if (window.confirm('Delete this recommendation?')) delM.mutate(r.id) }}
                  className="text-gray-400 hover:text-red-500 dark:hover:text-red-400 transition-colors" title="Delete">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {/* note display */}
      {!editingNote && r.description && (
        <p className="mt-1 text-gray-500 dark:text-gray-400 italic cursor-pointer" onClick={() => { setNoteText(r.description || ''); setEditingNote(true) }}>
          {r.description}
        </p>
      )}
      {/* inline note editor */}
      {editingNote && (
        <div className="mt-1.5 space-y-1">
          <textarea rows={2} value={noteText} onChange={e => setNoteText(e.target.value)}
                    placeholder="Add a note or comment…"
                    className="w-full border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs resize-none" />
          <div className="flex gap-1.5">
            <button onClick={saveNote} className="px-2 py-0.5 bg-brand-600 text-white rounded text-xs hover:bg-brand-700">Save</button>
            <button onClick={() => setEditingNote(false)} className="px-2 py-0.5 border border-gray-300 dark:border-slate-600 rounded text-xs hover:bg-gray-50 dark:hover:bg-slate-700">Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}

function QARecommendations({ jiraBase, toLab }) {
  const qc = useQueryClient()
  const recQ = useQuery({ queryKey: ['ng-recs'], queryFn: () => get('/tests/recommendations') })
  const [adding, setAdding] = useState(false)
  const addM = useMutation({
    mutationFn: (data) => post('/tests/recommendations', data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ng-recs'] }); setAdding(false) },
  })
  const delM = useMutation({
    mutationFn: (id) => api.delete(`/tests/recommendations/${id}`).then(r => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-recs'] }),
  })
  const updM = useMutation({
    mutationFn: ({ id, data }) => api.patch(`/tests/recommendations/${id}`, data).then(r => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-recs'] }),
  })

  const recs = recQ.data?.recommendations || []

  return (
    <Card title="QA Recommended Tests" icon={ClipboardList}
          right={<button onClick={() => setAdding(a => !a)} className="flex items-center gap-1 text-xs text-purple-600 dark:text-purple-400 hover:underline"><Plus className="h-3 w-3" />Add</button>}>
      {adding && <div className="mb-3"><AddRecommendationForm onAdd={d => addM.mutate(d)} onCancel={() => setAdding(false)} /></div>}
      {!recs.length && !adding && <p className="text-xs text-gray-500 py-2">No QA recommendations yet. Click Add to suggest a test the R&amp;D automation doesn&apos;t cover.</p>}
      {!!recs.length && (
        <div className="space-y-2">
          {recs.map(r => <RecCard key={r.id} r={r} updM={updM} delM={delM} jiraBase={jiraBase} toLab={toLab} />)}
        </div>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- tests

const FEAS_LABEL = { a: 'automatable now', b: 'needs enabler', c: 'manual / blocked' }
const FEAS_TONE  = { a: 'green', b: 'blue', c: 'gray' }

const PLAN_AREA_NAMES = {
  AUD:'Audit log', AUTH:'Authentication & sessions', BM:'Bookmarks',
  CAMIMP:'Camera import wizard', DOCK:'Video dock', EXP:'Export',
  FLAG:'Feature flags', ICON:'Icons / UI chrome', IDP:'Identity provider (federated sign-in)',
  KEYS:'Keyboard shortcuts', LIVE:'Live wall', LOCALE:'Localisation (RTL / i18n)',
  ORG:'Organizations', PANE:'Camera pane / video panel', PB:'Playback',
  PTZ:'PTZ (pan-tilt-zoom & presets)', PWP:'Password policy', ROLE:'Roles & permissions',
  ROWMENU:'Row context-menu', SESS:'Session management', SET:'Settings pages',
  SETSHELL:'Settings shell', SHELL:'Shell / navigation', SNAP:'Snapshot / still capture',
  STAT:'Statistics / health report', STREAM:'Video stream', SV:'Saved views',
  SWEEP:'Sweeps', TOUR:'Tours', TREE:'Camera tree', TREEADM:'Camera tree admin',
  TREEIMP:'Camera tree import', USR:'Users', WIN:'Floating windows', WM:'Watermark admin',
}

function PlanAreaDetail({ area, jiraBase }) {
  const q = useQuery({
    queryKey: ['ng-plan-area', area],
    queryFn: () => get(`/tests/plan-area/${area}`),
    staleTime: 10 * 60 * 1000,
  })
  if (q.isLoading) return <p className="text-xs text-gray-400 py-2">Loading cases…</p>
  if (q.error || !q.data) return <p className="text-xs text-red-500 py-2">Could not load plan cases.</p>
  const { name, cases = [], total, automated } = q.data
  const jiraSearch = `${jiraBase}/issues/?jql=project%3DK1NG%20AND%20text%20~%20%22${encodeURIComponent(name)}%22%20ORDER%20BY%20created%20DESC`
  const gaps = cases.filter(c => !c.automated)
  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">{name}</span>
        <a href={jiraSearch} target="_blank" rel="noreferrer"
           className="text-xs text-brand-600 dark:text-brand-300 hover:underline flex items-center gap-1">
          Search in Jira ↗
        </a>
        <span className="text-xs text-gray-500">{automated}/{total} automated</span>
      </div>
      {gaps.length > 0 && (
        <div>
          <p className="text-xs font-medium text-amber-700 dark:text-amber-400 mb-1">{gaps.length} not yet automated:</p>
          <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
            {gaps.map(c => (
              <div key={c.id} className="flex gap-2 text-xs items-start">
                <span className="font-mono text-gray-400 flex-shrink-0 w-24">{c.id}</span>
                <Pill tone={FEAS_TONE[c.feasibility]}>{c.priority}</Pill>
                <span className="text-gray-600 dark:text-gray-300">{c.scenario}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {cases.filter(c => c.automated).length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-gray-500 hover:text-gray-700">
            {cases.filter(c => c.automated).length} automated cases ▸
          </summary>
          <div className="space-y-1 mt-1 max-h-40 overflow-y-auto pr-1">
            {cases.filter(c => c.automated).map(c => (
              <div key={c.id} className="flex gap-2 items-start">
                <span className="font-mono text-gray-400 flex-shrink-0 w-24">{c.id}</span>
                <span className="text-green-600 dark:text-green-400">✓</span>
                <span className="text-gray-600 dark:text-gray-300">{c.scenario}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}

function UiAreaPanel({ ui }) {
  const [expanded, setExpanded] = useState(null)
  const areas = (ui?.areas || []).slice().sort((a, b) => b.tests - a.tests)
  const maxTests = areas.reduce((m, a) => Math.max(m, a.tests), 0)
  const totalTests = areas.reduce((s, a) => s + a.tests, 0)
  const totalFiles = areas.reduce((s, a) => s + a.files, 0)
  const totalSkipped = areas.reduce((s, a) => s + (a.skipped || 0), 0)
  const byDomain = {}
  for (const a of areas) byDomain[a.domain] = (byDomain[a.domain] || 0) + a.tests

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4 text-sm">
        <span><span className="font-semibold">{areas.length}</span> <span className="text-gray-500">areas</span></span>
        <span><span className="font-semibold">{totalTests.toLocaleString()}</span> <span className="text-gray-500">tests</span></span>
        <span><span className="font-semibold">{totalFiles}</span> <span className="text-gray-500">spec files</span></span>
        {totalSkipped > 0 && <span className="text-amber-700 dark:text-amber-400"><span className="font-semibold">{totalSkipped}</span> skipped</span>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(byDomain).sort((a, b) => b[1] - a[1]).map(([dom, cnt]) => (
          <span key={dom} className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-gray-300">
            {dom} <span className="font-semibold">{cnt}</span>
          </span>
        ))}
      </div>
      <p className="text-xs text-gray-400">Click any area to see test names & AI description</p>
      <div className="max-h-96 overflow-y-auto space-y-px">
        {areas.map((a, i) => {
          const isOpen = expanded === i
          const barPct = maxTests ? Math.round(a.tests / maxTests * 100) : 0
          const hasSkipped = (a.skipped || 0) > 0
          return (
            <div key={a.area}>
              <div
                onClick={() => setExpanded(isOpen ? null : i)}
                title={`${a.domain} · ${a.tests} tests · ${a.files} spec files${hasSkipped ? ` · ${a.skipped} skipped` : ''}`}
                className={`flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer text-xs hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors ${isOpen ? 'bg-gray-50 dark:bg-slate-800' : ''}`}
              >
                {isOpen ? <ChevronDown className="h-3 w-3 text-gray-400 flex-shrink-0" /> : <ChevronRight className="h-3 w-3 text-gray-400 flex-shrink-0" />}
                <div className="flex-shrink-0 w-44">
                  <span className="font-medium">{a.area}</span>
                  <span className="text-gray-400 dark:text-gray-500 ml-1.5 text-[11px]">{a.domain}</span>
                </div>
                <div className="flex-1 h-1 bg-gray-100 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${hasSkipped ? 'bg-amber-500' : 'bg-blue-500'}`} style={{ width: `${barPct}%` }} />
                </div>
                <span className="font-mono text-xs font-semibold w-10 text-right text-blue-700 dark:text-blue-400">{a.tests}</span>
                {hasSkipped
                  ? <span className="text-[11px] text-amber-600 dark:text-amber-400 w-16 text-right whitespace-nowrap">{a.skipped} skipped</span>
                  : <span className="w-16" />}
                <span className="text-gray-400 w-14 text-right text-[11px]">{a.files} files</span>
              </div>
              {isOpen && (
                <div className="ml-6 mr-2 mb-2 mt-1 p-3 bg-gray-50 dark:bg-slate-800/60 rounded-lg" onClick={e => e.stopPropagation()}>
                  {(a.test_names || []).length ? (
                    <>
                      <p className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{a.test_names.length} test{a.test_names.length !== 1 ? 's' : ''} in specs</p>
                      <TestNameList names={a.test_names} />
                      <div className="mt-2"><AiDescCell area={a.area} testNames={a.test_names} /></div>
                    </>
                  ) : (
                    <p className="text-xs text-gray-400 italic">No test names — click Refresh to rebuild snapshot.</p>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ApiSuitesPanel({ api }) {
  const [expanded, setExpanded] = useState(null)
  const suites = (api?.suites || []).slice().sort((a, b) => b.cases - a.cases)
  const maxCases = suites.reduce((m, s) => Math.max(m, s.cases), 0)
  const totalCases = suites.reduce((s, x) => s + x.cases, 0)
  const byDomain = {}
  for (const s of suites) byDomain[s.domain] = (byDomain[s.domain] || 0) + s.cases

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4 text-sm">
        <span><span className="font-semibold">{suites.length}</span> <span className="text-gray-500">suites</span></span>
        <span><span className="font-semibold">{totalCases.toLocaleString()}</span> <span className="text-gray-500">test cases</span></span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(byDomain).sort((a, b) => b[1] - a[1]).map(([dom, cnt]) => (
          <span key={dom} className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-gray-300">
            {dom} <span className="font-semibold">{cnt}</span>
          </span>
        ))}
      </div>
      <p className="text-xs text-gray-400">Click any suite to see test cases & AI description</p>
      <div className="max-h-80 overflow-y-auto space-y-px">
        {suites.map((s, i) => {
          const isOpen = expanded === i
          const barPct = maxCases ? Math.round(s.cases / maxCases * 100) : 0
          return (
            <div key={s.suite}>
              <div
                onClick={() => setExpanded(isOpen ? null : i)}
                className={`flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer text-xs hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors ${isOpen ? 'bg-gray-50 dark:bg-slate-800' : ''}`}
              >
                {isOpen ? <ChevronDown className="h-3 w-3 text-gray-400 flex-shrink-0" /> : <ChevronRight className="h-3 w-3 text-gray-400 flex-shrink-0" />}
                <div className="flex-shrink-0 w-52">
                  <span className="font-medium font-mono">{s.suite}</span>
                  <span className="text-gray-400 dark:text-gray-500 ml-1.5 text-[11px]">{s.domain}</span>
                </div>
                <div className="flex-1 h-1 bg-gray-100 dark:bg-slate-700 rounded-full overflow-hidden">
                  <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${barPct}%` }} />
                </div>
                <span className="font-mono text-xs font-semibold w-12 text-right text-indigo-700 dark:text-indigo-400">{s.cases}</span>
              </div>
              {isOpen && (
                <div className="ml-6 mr-2 mb-2 mt-1 p-3 bg-gray-50 dark:bg-slate-800/60 rounded-lg" onClick={e => e.stopPropagation()}>
                  {(s.test_names || []).length ? (
                    <>
                      <p className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{s.test_names.length} test case{s.test_names.length !== 1 ? 's' : ''}:</p>
                      <TestNameList names={s.test_names} />
                      <div className="mt-2"><AiDescCell area={s.suite.replace('.mjs', '')} testNames={s.test_names} /></div>
                    </>
                  ) : (
                    <p className="text-xs text-gray-500 italic">Test names not available — rebuild snapshot.</p>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function UnitTestsPanel({ unit }) {
  const [expanded, setExpanded] = useState(null)
  const projects = (unit?.projects || []).slice().sort((a, b) => b.cases - a.cases)
  const maxCases = projects.reduce((m, p) => Math.max(m, p.cases), 0)
  const totalCases = projects.reduce((s, p) => s + p.cases, 0)
  const totalFiles = projects.reduce((s, p) => s + p.files, 0)
  const byDomain = {}
  for (const p of projects) byDomain[p.domain] = (byDomain[p.domain] || 0) + p.cases

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4 text-sm">
        <span><span className="font-semibold">{projects.length}</span> <span className="text-gray-500">projects</span></span>
        <span><span className="font-semibold">{totalCases.toLocaleString()}</span> <span className="text-gray-500">unit cases</span></span>
        <span><span className="font-semibold">{totalFiles}</span> <span className="text-gray-500">test files</span></span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(byDomain).sort((a, b) => b[1] - a[1]).map(([dom, cnt]) => (
          <span key={dom} className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-gray-300">
            {dom} <span className="font-semibold">{cnt}</span>
          </span>
        ))}
      </div>
      <p className="text-xs text-gray-400">Click any project to highlight it</p>
      <div className="max-h-80 overflow-y-auto space-y-px">
        {projects.map((p, i) => {
          const isOpen = expanded === i
          const barPct = maxCases ? Math.round(p.cases / maxCases * 100) : 0
          return (
            <div key={p.project}
              onClick={() => setExpanded(isOpen ? null : i)}
              className={`flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer text-xs hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors ${isOpen ? 'bg-gray-50 dark:bg-slate-800 ring-1 ring-inset ring-gray-200 dark:ring-slate-600' : ''}`}
            >
              <div className="flex-shrink-0 w-52">
                <span className="font-mono font-medium">{p.project}</span>
                <span className="text-gray-400 dark:text-gray-500 ml-1.5 text-[11px]">{p.domain}</span>
              </div>
              <div className="flex-1 h-1 bg-gray-100 dark:bg-slate-700 rounded-full overflow-hidden">
                <div className="h-full bg-teal-500 rounded-full" style={{ width: `${barPct}%` }} />
              </div>
              <span className="font-mono text-xs font-semibold w-16 text-right text-teal-700 dark:text-teal-400">{p.cases.toLocaleString()}</span>
              <span className="text-gray-400 w-10 text-right">{p.files}f</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function PlanCoveragePanel({ plan, jiraBase }) {
  const [expanded, setExpanded] = useState(null)
  const areas = (plan.areas || []).slice().sort((a, b) => (a.automated / a.planned) - (b.automated / b.planned))
  const totalPlanned = areas.reduce((s, a) => s + a.planned, 0)
  const totalAuto = areas.reduce((s, a) => s + a.automated, 0)
  const pctAll = totalPlanned ? Math.round(totalAuto / totalPlanned * 100) : 0
  return (
    <div>
      <div className="flex items-center gap-3 mb-3">
        <div className="h-2 flex-1 bg-gray-100 dark:bg-slate-700 rounded-sm overflow-hidden">
          <div className="h-2 rounded-sm" style={{ width: `${pctAll}%`, background: pctAll >= 80 ? STATUS.good : STATUS.warning }} />
        </div>
        <span className="text-sm font-semibold tabular-nums">{pctAll}%</span>
        <span className="text-xs text-gray-500">{fmtN(totalAuto)}/{fmtN(totalPlanned)} automated</span>
      </div>
      <p className="text-xs text-gray-400 mb-2">Click any area to see planned test cases and Jira link</p>
      <div className="max-h-80 overflow-y-auto space-y-px">
        {areas.map(a => {
          const isOpen = expanded === a.area
          const pctArea = a.planned ? Math.round(a.automated / a.planned * 100) : 0
          const hasGap = a.automated < a.planned
          return (
            <div key={a.area} className="border border-gray-100 dark:border-slate-700 rounded">
              <div className="flex items-center gap-2 px-2 py-1.5 cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-800"
                   title={PLAN_AREA_NAMES[a.area] || a.area}
                   onClick={() => setExpanded(isOpen ? null : a.area)}>
                {isOpen ? <ChevronDown className="h-3 w-3 text-gray-400 flex-shrink-0" /> : <ChevronRight className="h-3 w-3 text-gray-400 flex-shrink-0" />}
                <div className="flex-shrink-0 w-36">
                  <span className={`font-mono text-xs font-semibold ${hasGap ? 'text-amber-700 dark:text-amber-400' : 'text-green-700 dark:text-green-400'}`}>{a.area}</span>
                  <span className="text-xs text-gray-400 dark:text-gray-500 ml-1.5">{PLAN_AREA_NAMES[a.area] || ''}</span>
                </div>
                <div className="h-1.5 w-24 bg-gray-100 dark:bg-slate-700 rounded-sm overflow-hidden flex-shrink-0">
                  <div className="h-1.5" style={{ width: `${pctArea}%`, background: pctArea < 50 ? STATUS.warning : STATUS.good }} />
                </div>
                <span className="text-xs tabular-nums text-gray-600 dark:text-gray-400 w-10 flex-shrink-0">{pctArea}%</span>
                <span className="text-xs text-gray-500 flex-shrink-0">{a.automated}/{a.planned}</span>
                {hasGap && <span className="text-xs text-amber-600 dark:text-amber-400 ml-auto">{a.planned - a.automated} gaps</span>}
                {!hasGap && <span className="text-xs text-green-600 dark:text-green-400 ml-auto">✓ full</span>}
              </div>
              {isOpen && (
                <div className="px-3 pb-3 border-t border-gray-100 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/50">
                  <PlanAreaDetail area={a.area} jiraBase={jiraBase} />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Tests({ snap, jiraBase, toLab }) {
  const t = snap.tests || {}
  const plan = t.plan || {}
  const ci = t.ci || []

  const ciRunsQ = useQuery({
    queryKey: ['ng-ci-runs'],
    queryFn: () => get('/tests/ci-runs'),
    staleTime: 300000,
  })
  const ciRunMap = useMemo(() => {
    const m = {}
    for (const r of ciRunsQ.data?.runs || []) m[r.job] = r
    return m
  }, [ciRunsQ.data])

  const testsSendContext = `K1-NG test coverage summary — UI e2e (Playwright): ${fmtN(t.ui?.tests)} tests in ${fmtN(t.ui?.files)} spec files (${fmtN(t.ui?.skipped)} skipped). API e2e: ${fmtN(t.api?.cases)} cases in ${t.api?.suites?.length || 0} suites. Unit/use-case: ${fmtN(t.unit?.cases)} cases. UI automation plan: ${snap.summary.plan_automated} of ${plan.total || '?'} (${plan.total ? pct(snap.summary.plan_automated, plan.total) : '?'}).`

  return (
    <div className="space-y-4">
      {/* ── Stats row ── */}
      <div className="relative">
        <div className="absolute top-0 right-0 z-10">
          <SendToSlack context={testsSendContext} title="Tests & Coverage summary" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <Stat label="UI e2e (Playwright)" value={fmtN(t.ui?.tests)} sub={`${fmtN(t.ui?.files)} spec files · ${fmtN(t.ui?.skipped)} skipped`} />
          <Stat label="API e2e cases" value={fmtN(t.api?.cases)} sub={`${t.api?.suites?.length || 0} suites`} />
          <Stat label="Unit / use-case cases" value={fmtN(t.unit?.cases)} sub={`${fmtN(t.unit?.files)} spec files`} />
          <Stat label="Contract suites" value={fmtN(t.unit?.contract_files)} sub="fake vs real repository" />
          <Stat label="Connector tests (pytest)" value={fmtN((t.python || []).reduce((a, p) => a + p.cases, 0))} sub={(t.python || []).map(p => `${p.connector} ${p.cases}`).join(' · ')} />
          <Stat label="UI plan automated" value={plan.total ? pct(snap.summary.plan_automated, plan.total) : '—'}
                sub={plan.total ? `${fmtN(snap.summary.plan_automated)} of ${fmtN(plan.total)} · ${plan.need_player} need the player, ${plan.manual} manual` : ''} />
        </div>
      </div>

      {/* ── CI gates + Coverage plan ── */}
      <div className="grid xl:grid-cols-2 gap-4">
        <Card title="CI gates (.gitlab-ci.yml)" icon={CheckCircle2}>
          <div className="flex flex-wrap gap-1.5">
            {ci.map(j => {
              const run = ciRunMap[j.job]
              return (
                <span key={j.job + j.file} title={run ? `Last: ${run.status} · ${ago(run.finished_at)}` : j.file}>
                  <Pill tone={j.placeholder ? 'red' : run ? ciTone(run.status) : 'green'}>
                    {j.job}{j.placeholder ? ' (placeholder)' : ''}
                    {run && !j.placeholder && <span className="ml-1 opacity-60">{ago(run.finished_at)}</span>}
                  </Pill>
                </span>
              )
            })}
          </div>
          <p className="text-xs text-gray-500 mt-2">Red = placeholder. {ciRunsQ.isLoading ? 'Loading CI run status…' : ciRunsQ.data?.runs?.length ? `${ciRunsQ.data.runs.length} jobs fetched from GitLab.` : 'CI run status not available (configure GitLab token).'}</p>
        </Card>
        <Card title="UI coverage plan vs automated specs" icon={FlaskConical}>
          <PlanCoveragePanel plan={plan} jiraBase={jiraBase} />
        </Card>
      </div>

      {/* ── QA Recommendations ── */}
      <QARecommendations jiraBase={jiraBase} toLab={toLab} />

      {/* ── UI e2e by area ── */}
      <Card title="UI e2e by area" icon={PlayCircle}>
        <UiAreaPanel ui={t.ui} />
      </Card>

      {/* ── API e2e suites ── */}
      <Card title="API e2e suites" icon={Server}>
        <ApiSuitesPanel api={t.api} />
      </Card>

      {/* ── Unit tests by project ── */}
      <Card title="Unit tests by project" icon={FlaskConical}>
        <UnitTestsPanel unit={t.unit} />
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- environment

function Environment({ snap }) {
  const qc = useQueryClient()
  const hist = useQuery({ queryKey: ['ng-env'], queryFn: () => get('/env', { limit: 300 }), refetchInterval: 60000 })
  const check = useMutation({ mutationFn: () => post('/env/check'), onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-env'] }) })
  const [deploysOnly, setDeploysOnly] = useState(true)
  const cur = check.data || snap?.env
  const rows = useMemo(() => {
    const h = hist.data?.history || []
    if (!deploysOnly) return h
    return h.filter((r, i) => { const older = h[i + 1]; return !older || older.git_sha !== r.git_sha || older.healthy !== r.healthy || older.ready !== r.ready || older.login_ok !== r.login_ok })
  }, [hist.data, deploysOnly])
  const v = cur?.version || {}
  return (
    <div className="space-y-4">
      <Card title="Current state" icon={Server} right={
        <button className="btn-secondary text-xs flex items-center gap-1" disabled={check.isPending} onClick={() => check.mutate()}>
          {check.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}Check now</button>}>
        <ErrorBox error={check.error} />
        {cur ? (
          <div className="grid lg:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <p><b>{cur.url}</b></p>
              <p>Product {v.product} · release <b>{v.release}</b> · version <b>{v.version}</b></p>
              <p>git <span className="font-mono">{v.gitSha}</span></p>
              <p>built {when(v.builtAt)} · checked {ago(cur.checked_at)}{cur.uptime_s ? ` · up ${Math.round(cur.uptime_s / 3600)} h` : ''}</p>
              {snap?.repo?.heads && <p>{snap.repo.tracked_branch || 'main'} head <span className="font-mono">{short((snap.repo.heads[snap.repo.tracked_branch] || snap.repo.heads.main || [])[0])}</span> — {snap.repo.main_ahead_of_deployed ?? '?'} commits on main not in deployment</p>}
            </div>
            <div>
              <Table max={200} columns={['Endpoint', 'Status', 'ms']} rows={Object.entries(cur.endpoints || {}).map(([p, e]) => [p, e.status ?? <Pill tone="red">{e.error || 'error'}</Pill>, e.ms])} />
              <div className="flex flex-wrap gap-1 mt-2">{(cur.ready_checks || []).map(c => <Pill key={c.name} tone={c.ok ? 'green' : 'red'}>{c.name} {c.durationMs}ms</Pill>)}</div>
              {cur.ready_note && <p className="mt-2 text-amber-700 dark:text-amber-400">{cur.ready_note}</p>}
            </div>
            <div className="space-y-1">
              <p className="font-medium">QA account sign-in</p>
              {!cur.login && <p className="text-gray-500">{cur.login_skipped || 'No QA account configured (Settings → Environment).'}</p>}
              {cur.login && <p>{cur.login.ok ? <Pill tone="green">signed in</Pill> : <Pill tone="red">failed {cur.login.status || ''}</Pill>} {cur.login.ms} ms {cur.login.detail || cur.login.error || ''}</p>}
              {cur.login?.roles && <p>Roles: {cur.login.roles.join(', ') || '—'}</p>}
              {v.subsystems && <pre className="bg-gray-50 dark:bg-slate-800 rounded p-2 overflow-auto max-h-40">{JSON.stringify(v.subsystems, null, 1)}</pre>}
            </div>
          </div>
        ) : <p className="text-sm text-gray-500">Not checked yet.</p>}
      </Card>
      <Card title="Deployments and outages" icon={Rocket}
            right={<label className="text-xs flex items-center gap-1"><input type="checkbox" checked={deploysOnly} onChange={e => setDeploysOnly(e.target.checked)} />changes only</label>}>
        <Table max={520} columns={['Checked', 'SHA', 'Version', 'Release', 'Built', 'Healthy', 'Ready', 'QA sign-in']}
               rows={rows.map(r => [when(r.checked_at), <span className="font-mono">{short(r.git_sha)}</span>, r.version, r.release, when(r.built_at),
                 r.healthy ? <Pill tone="green">yes</Pill> : <Pill tone="red">no</Pill>,
                 r.ready == null ? <Pill tone="amber">unknown</Pill> : r.ready ? <Pill tone="green">yes</Pill> : <Pill tone="red">no</Pill>,
                 r.login_ok == null ? '—' : r.login_ok ? <Pill tone="green">ok</Pill> : <Pill tone="red">failed</Pill>])} />
        <p className="text-xs text-gray-500 mt-2">Checked every 5 minutes in the background. A new SHA or an outage raises a notification.</p>
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- playwright lab

const VERDICT = {
  product_bug: ['Product bug', 'red'], not_deployed: ['Not deployed yet', 'purple'], script_issue: ['Script issue', 'amber'],
  environment: ['Environment', 'blue'], test_data: ['Test data / permissions', 'blue'], unclear: ['Unclear', 'gray'],
}

function bugText(b, run) {
  return [`${b.title}`, '', `Found by NextGen QA Hub lab run #${run.id} on ${run.env_url}${run.issue_key ? ` (${run.issue_key})` : ''}`,
    `Severity: ${b.severity}`, '', 'Steps to reproduce:', ...b.steps.map((s, i) => `${i + 1}. ${s}`), '',
    `Expected: ${b.expected}`, `Actual: ${b.actual}`].join('\n')
}

function FailureExplanation({ run, onApplyScript, autoRef }) {
  const qc = useQueryClient()
  const [copied, setCopied] = useState('')
  const stored = run.result?.explanation
  const explain = useMutation({
    mutationFn: (refresh) => post(`/lab/runs/${run.id}/explain`, { refresh: !!refresh }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-lab-run', run.id] }),
  })
  if (autoRef) autoRef.current = () => { if (!explain.isPending) explain.mutate(false) }
  const x = explain.data || stored
  const copy = (what, text) => { navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(''), 1500) }
  const [label, tone] = VERDICT[x?.verdict] || VERDICT.unclear
  return (
    <div className="border-2 border-amber-300 dark:border-amber-600/60 bg-amber-50/60 dark:bg-amber-900/10 rounded p-3 text-xs space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="h-4 w-4 text-amber-600" />
        <span className="font-semibold text-sm flex-1">Why did it fail?</span>
        {!x && <button className="btn-primary text-xs flex items-center gap-1" disabled={explain.isPending} onClick={() => explain.mutate(false)}>
          {explain.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {explain.isPending ? 'Analysing the screenshot, page and log…' : 'Explain failure'}</button>}
        {x && <button className="text-brand-600 hover:underline flex items-center gap-1" disabled={explain.isPending} onClick={() => explain.mutate(true)}>
          <RefreshCw className={`h-3 w-3 ${explain.isPending ? 'animate-spin' : ''}`} />Ask again</button>}
      </div>
      {!x && !explain.isPending && <p className="text-gray-600 dark:text-slate-400">Claude reads the failure screenshot, what was on the page, the failed API calls, console errors, the script and the ticket, and says whether it is a product bug, a script problem, the environment or test data — with a fixed script or a bug draft.</p>}
      <ErrorBox error={explain.error} />
      {x && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={tone}>{label}</Pill><Pill>{x.confidence} confidence</Pill>
            {x.failed_step && <span className="text-gray-500">step “{x.failed_step}”</span>}
          </div>
          <p className="text-sm font-medium">{x.summary}</p>
          <p>{x.what_happened}</p>
          {x.root_cause && <p><b>Root cause:</b> {x.root_cause}</p>}
          {!!x.evidence?.length && <><p className="font-medium">Evidence</p><ul className="list-disc ml-4 space-y-0.5">{x.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul></>}
          {!!x.next_steps?.length && <><p className="font-medium">Next steps</p><ol className="list-decimal ml-4 space-y-0.5">{x.next_steps.map((e, i) => <li key={i}>{e}</li>)}</ol></>}
          {x.lesson?.worth_learning && (
            <p className="border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 rounded p-2">
              <BookOpen className="inline h-3.5 w-3.5 mr-1 text-blue-600" /><b>Lesson for the debugger skill:</b> {x.lesson.title}. <i>{x.lesson.rule}</i>
              {' '}<span className="text-gray-500">{x.lesson_proposed ? `Proposed as ${x.lesson_proposed}: accept or reject it in the "Debugger skill" tab.` : 'Already covered by an existing lesson.'}</span></p>)}
          {x.fixed_script && (
            <div className="space-y-1">
              <p className="font-medium">Suggested script fix</p>
              {x.fix_explanation && <p>{x.fix_explanation}</p>}
              <div className="flex gap-2">
                <button className="btn-primary text-xs flex items-center gap-1" onClick={() => onApplyScript(x.fixed_script)}><Wand2 className="h-3 w-3" />Load the fixed script</button>
                <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => copy('script', x.fixed_script)}><Copy className="h-3 w-3" />{copied === 'script' ? 'Copied' : 'Copy'}</button>
              </div>
            </div>
          )}
          {x.bug?.title && (
            <div className="space-y-1 border-t border-amber-200 dark:border-amber-700/40 pt-2">
              <p className="font-medium">Bug draft <span className="font-normal text-gray-500">(not filed — review it, then file it in Jira yourself)</span></p>
              <pre className="whitespace-pre-wrap bg-white dark:bg-slate-900 rounded p-2 border border-gray-200 dark:border-slate-700">{bugText(x.bug, run)}</pre>
              <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => copy('bug', bugText(x.bug, run))}><Copy className="h-3 w-3" />{copied === 'bug' ? 'Copied' : 'Copy bug text'}</button>
            </div>
          )}
          <p className="text-gray-400">{x.model} · {ago(x.generated_at)}</p>
        </>
      )}
    </div>
  )
}

function FullPlanPanel({ script, kind, ticketsCovered }) {
  const [open, setOpen] = useState(false)
  const lines = script ? script.split('\n') : []
  const steps = lines.reduce((acc, line) => {
    const m = line.match(/\/\/\s*(K1NG-\d[\d\w,/ ]+?(?=\s+\w))/)
    if (m) acc.push({ ticket: m[1].trim(), line })
    return acc
  }, [])
  const stepRe = /await step\(['"`]([^'"`]+)['"`]/g
  const stepNames = []
  let sm
  while ((sm = stepRe.exec(script)) !== null) stepNames.push(sm[1])

  return (
    <div className="border border-indigo-200 dark:border-indigo-700 rounded">
      <button
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded transition-colors">
        <FileCode2 className="h-3.5 w-3.5 shrink-0" />
        <span className="flex-1 text-left">
          Show full plan — {stepNames.length} test step{stepNames.length !== 1 ? 's' : ''}
          {kind === 'epic' && ticketsCovered?.length ? ` across ${ticketsCovered.length} tickets` : ''}
        </span>
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="border-t border-indigo-200 dark:border-indigo-700 p-3 space-y-3">
          {stepNames.length > 0 && (
            <div>
              <p className="text-xs font-semibold text-gray-600 dark:text-slate-400 mb-1.5">Planned steps</p>
              <ol className="space-y-1">
                {stepNames.map((s, i) => {
                  const ticketMatch = s.match(/^(K1NG-[\d]+(?:\/K1NG-\d+)*)/i)
                  const label = ticketMatch ? s.replace(ticketMatch[0], '').trim() : s
                  return (
                    <li key={i} className="flex items-start gap-2 text-xs">
                      <span className="shrink-0 w-5 h-5 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 flex items-center justify-center text-[10px] font-bold">{i + 1}</span>
                      <span className="flex-1">
                        {ticketMatch && <code className="text-[10px] bg-gray-100 dark:bg-slate-800 px-1 rounded mr-1 font-mono">{ticketMatch[0]}</code>}
                        {label || s}
                      </span>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}
          <details className="text-xs">
            <summary className="cursor-pointer text-gray-500 dark:text-slate-400 hover:text-gray-700 select-none">View raw script</summary>
            <pre className="mt-2 bg-slate-950 text-slate-200 text-[11px] rounded p-2 max-h-96 overflow-auto whitespace-pre-wrap">{script}</pre>
          </details>
        </div>
      )}
    </div>
  )
}

// ---- After a Lab run on a ticket: its Jira status, the status change (explicit, confirmed) and the Slack update
// File a K1NG bug for a failed Lab run, then announce it in Slack. Prefilled from the AI bug draft when
// "Explain failure" produced one, otherwise from the failed steps. Nothing is written until you confirm.
const BUG_PRIOS = ['Highest', 'High', 'Medium', 'Low', 'Lowest']
const SEV_PRIO = { critical: 'Highest', high: 'High', medium: 'Medium', low: 'Low' }

// plain-text evidence block for the Jira bug: how it was tested and the API proof
function evidenceText(run, repro) {
  const ev = failureEvidence(run)
  const m = ev.mode
  const out = ['--- Evidence (NextGen QA Hub) ---',
    `How: Playwright + Chromium · browser UI: ${m.uiLabel}${m.opens.length ? ` (${m.opens.join(', ')})` : ''} · API calls: ${m.apiAny ? 'yes' : 'no'}${m.mocks ? ' · mocked responses' : ''}`,
    `Result: ${ev.steps.filter(s => s.ok).length}/${ev.steps.length} steps ok${ev.tests.length ? `, ${ev.tests.filter(t => t.ok).length}/${ev.tests.length} checks ok` : ''} · failure type: ${ev.kind[0]}`]
  ev.tests.filter(t => !t.ok).forEach(t => out.push(`Failed check ${t.id}: ${t.title} — ${t.error || ''}`))
  if (ev.proof.length) {
    out.push('', 'API calls at the failure:')
    ev.proof.slice(0, 5).forEach(c => out.push(`${c.m} ${c.p} -> ${c.blocked ? 'blocked (read-only)' : c.s}${c.req ? `\n  request: ${c.req.slice(0, 300)}` : ''}\n  response: ${(c.res || '').slice(0, 500)}`))
  }
  if (ev.first?.url) out.push('', `Page at failure: ${ev.first.url}`)
  const fx = repro?.context?.fix
  if (fx) {
    const v = reproVerdict(repro, run.status, ev)
    out.push('', `Reproduction verdict: ${v ? v[1] : '-'}`, `Fix state: ${fx.state} · build on k1-ng-dev ${(fx.deployed_sha || '?').slice(0, 9)}`)
    fx.commits.forEach(c => out.push(`- ${c.short} ${c.subject} · ${c.on_deploy_branch ? 'merged' : 'branch only'} · ${c.deployed ? 'deployed' : c.deployed === false ? 'NOT deployed' : 'deploy unknown'}${c.url ? ` · ${c.url}` : ''}`))
    if (repro.repro_steps?.length) out.push('', 'Reproduction steps replayed:', ...repro.repro_steps.map((r, k) => `${k + 1}. ${r.step} (source: ${r.source})`))
    if (repro.expected_after_fix) out.push(`Expected after the fix: ${repro.expected_after_fix}`)
  }
  return out.join('\n')
}

function FileBugPanel({ run, jiraBase, repro }) {
  const qc = useQueryClient()
  const x = run.result?.explanation
  const draft = x?.bug?.title ? x.bug : null
  const steps = run.result?.steps || []
  const failed = steps.filter(s => !s.ok)
  const filed = run.result?.bug_filed
  const chans = useQuery({ queryKey: ['ng-slack-channels'], queryFn: () => get('/slack/channels'), staleTime: 600000 })
  const initial = () => draft
    ? { summary: draft.title, description: `${bugText(draft, run)}\n\n${evidenceText(run, repro)}`, priority: SEV_PRIO[(draft.severity || '').toLowerCase()] || 'Medium' }
    : { summary: `${run.issue_key ? `${run.issue_key}: ` : ''}${failed[0]?.name || run.name} fails on k1-ng-dev`,
        description: [`Found by NextGen QA Hub lab run #${run.id} on ${run.env_url}${run.issue_key ? ` (${run.issue_key})` : ''}`, '',
          'Failed steps:', ...failed.map(s => `- ${s.name}: ${s.error || 'failed'}${s.url ? ` (${s.url})` : ''}`), '',
          'Expected: the step passes.', `Actual: ${failed[0]?.error || run.result?.error || 'the step failed'}`, '', evidenceText(run, repro)].join('\n'),
        priority: 'Medium' }
  const [open, setOpen] = useState(false)
  const [f, setF] = useState(initial)
  useEffect(() => { if (!open) setF(initial()) }, [draft?.title, run.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const [shot, setShot] = useState(true)
  const [link, setLink] = useState(true)
  const [toSlack, setToSlack] = useState(true)
  const [channel, setChannel] = useState(() => localStorage.getItem('ng-lab-bug-slack-channel') || localStorage.getItem('ng-lab-slack-channel') || '')
  useEffect(() => { if (channel) localStorage.setItem('ng-lab-bug-slack-channel', channel) }, [channel])
  const chName = (chans.data?.channels || []).find(c => c.id === channel)?.name || channel
  const slackText = (b) => [
    `:beetle: *New bug ${b.key}* — ${b.summary}`,
    `Priority ${f.priority} · found by Playwright Lab run #${run.id} on k1-ng-dev (${run.status})${run.issue_key ? ` while testing *${run.issue_key}*` : ''}`,
    ...(failed.length ? [`Failed: ${failed.slice(0, 3).map(s => s.name).join('; ')}`] : []),
    b.url,
  ].join('\n')
  const [result, setResult] = useState(null)
  const fileBug = useMutation({
    mutationFn: async () => {
      const b = await post(`/lab/runs/${run.id}/bug`, { ...f, attach_screenshot: shot, link })
      const sl = toSlack && channel && !b.already_filed ? await trySlack(channel, slackText(b)) : { slack: false, slackErr: null }
      return { ...b, ...sl }
    },
    onSuccess: (b) => { setResult(b); qc.invalidateQueries({ queryKey: ['ng-lab-run', run.id] }) },
  })
  const resend = useMutation({ mutationFn: (b) => post('/slack/send', { channel_id: channel, text: slackText(b) }) })
  const confirmFile = () => window.confirm(`Create a Bug in Jira K1NG?\n\n${f.summary}\nPriority ${f.priority}`
    + `${link && run.issue_key ? `\nLinked (Relates) to ${run.issue_key}` : ''}${shot ? '\nWith the failure screenshot' : ''}`
    + `${toSlack && channel ? `\nThen announce it in #${chName}` : ''}`) && fileBug.mutate()
  const sel = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'
  const done = result && !result.already_filed ? result : filed
  const [vLabel, vTone] = x ? (VERDICT[x.verdict] || VERDICT.unclear) : []

  if (done) return (
    <div className="border border-red-200 dark:border-red-900 rounded p-3 text-xs space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <Bug className="h-4 w-4 text-red-500" /><span className="font-semibold">Bug filed</span>
        <a className="font-mono text-brand-600 underline" href={done.url || `${jiraBase}/browse/${done.key}`} target="_blank" rel="noreferrer">{done.key}</a>
        <span className="flex-1 truncate">{done.summary}</span>
        {result?.slack && <Pill tone="green">posted to #{chName}</Pill>}
      </div>
      {done.linked_to && <p className="text-gray-500">Relates to {done.linked_to}{done.fix_versions?.length ? ` · fix version ${done.fix_versions.join(', ')}` : ''}</p>}
      {!!result?.notes?.length && <p className="text-amber-700">{result.notes.join(' · ')}</p>}
      <SlackWarn err={result?.slackErr} />
      <div className="flex flex-wrap items-center gap-2">
        <select className={sel} value={channel} onChange={e => setChannel(e.target.value)}>
          <option value="">— Slack channel —</option>
          {(chans.data?.channels || []).map(c => <option key={c.id} value={c.id}>#{c.name}</option>)}
        </select>
        <button className="btn-secondary text-xs flex items-center gap-1" disabled={!channel || resend.isPending}
                onClick={() => window.confirm(`Post ${done.key} to #${chName}?`) && resend.mutate(done)}>
          {resend.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}{result?.slack ? 'Post to Slack again' : 'Post to Slack'}</button>
        {resend.isSuccess && <Pill tone="green">posted</Pill>}
      </div>
      <ErrorBox error={resend.error} />
    </div>
  )

  return (
    <div className="border border-red-200 dark:border-red-900 rounded p-3 text-xs space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Bug className="h-4 w-4 text-red-500" /><span className="font-semibold flex-1">Open a bug for this failure</span>
        {x && <Pill tone={vTone}>AI: {vLabel}</Pill>}
        <button className="btn-secondary text-xs" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Prepare bug'}</button>
      </div>
      {x && x.verdict !== 'product_bug' && <p className="text-amber-700">The failure analysis says this is <b>{vLabel}</b>, not a product bug — check before filing.</p>}
      {!x && <p className="text-gray-500">Tip: run <b>Explain failure</b> first — its bug draft (steps, expected, actual) fills this form.</p>}
      {open && (
        <>
          <input className={`${sel} w-full`} value={f.summary} onChange={e => setF(v => ({ ...v, summary: e.target.value }))} placeholder="Bug summary" />
          <textarea className={`${sel} w-full font-mono`} rows={8} value={f.description} onChange={e => setF(v => ({ ...v, description: e.target.value }))} />
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1">Priority
              <select className={sel} value={f.priority} onChange={e => setF(v => ({ ...v, priority: e.target.value }))}>{BUG_PRIOS.map(p => <option key={p}>{p}</option>)}</select></label>
            {run.issue_key && <label className="flex items-center gap-1"><input type="checkbox" checked={link} onChange={e => setLink(e.target.checked)} />link to {run.issue_key} (fix version taken from it)</label>}
            <label className="flex items-center gap-1"><input type="checkbox" checked={shot} onChange={e => setShot(e.target.checked)} />attach the failure screenshot</label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1"><input type="checkbox" checked={toSlack} onChange={e => setToSlack(e.target.checked)} />notify Slack about the new bug</label>
            <select className={sel} value={channel} onChange={e => setChannel(e.target.value)}>
              <option value="">— Slack channel —</option>
              {(chans.data?.channels || []).map(c => <option key={c.id} value={c.id}>#{c.name}</option>)}
            </select>
            {chans.isLoading && <Loader2 className="h-3 w-3 animate-spin" />}
          </div>
          {toSlack && <pre className="bg-gray-50 dark:bg-slate-900 rounded p-2 whitespace-pre-wrap text-[11px] text-gray-700 dark:text-slate-300">{slackText({ key: 'K1NG-…', summary: f.summary, url: `${jiraBase}/browse/K1NG-…` })}</pre>}
          <button className="btn-primary text-xs flex items-center gap-1" disabled={!f.summary.trim() || fileBug.isPending || (toSlack && !channel)} onClick={confirmFile}>
            {fileBug.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bug className="h-3.5 w-3.5" />}
            File bug in Jira{toSlack && channel ? ' + notify Slack' : ''}</button>
          <ErrorBox error={fileBug.error} />
        </>
      )}
    </div>
  )
}

// Status choices for a K1NG ticket/epic: Jira's direct transitions, plus later workflow statuses (Cleared, Done) that
// Jira only reaches step by step — those are walked by POST /jira/issue/{key}/move-to (never via Deleted).
const FORWARD = ['customs', 'cleared', 'done']
function statusOptions(trans) {
  const direct = trans.map(t => ({ value: `t:${t.id}`, label: t.to_status || t.name, via: t.name && t.to_status && t.name !== t.to_status ? t.name : '', t }))
  const have = new Set(direct.map(o => o.label.toLowerCase()))
  const extra = ['Cleared', 'Done'].filter(x => !have.has(x.toLowerCase()))
    .map(x => ({ value: `to:${x}`, label: x, via: x === 'Done' ? 'Customs → Cleared → Done' : 'Customs → Cleared', multi: true }))
  return [...direct, ...extra]
}
async function trySlack(channel, text) {
  try { await post('/slack/send', { channel_id: channel, text }); return { slack: true, slackErr: null } }
  catch (e) { return { slack: false, slackErr: errText(e) } }
}
const SlackWarn = ({ err }) => err ? (
  <p className="text-amber-700 dark:text-amber-300 flex items-start gap-1"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
    <span>Jira was updated, but the Slack post failed: <b>{err}</b>
      {/missing_scope|not_in_channel|channel_not_found/.test(err) && <> — the hub's Slack app needs the <code>chat:write</code> scope (Slack app → OAuth &amp; Permissions → add it, reinstall) and must be invited to the channel (<code>/invite @nextgen_qa_hub</code>).</>}</span></p>) : null

async function applyStatus(key, opt, comment) {
  if (opt.multi) return post(`/jira/issue/${key}/move-to`, { target: opt.label, comment })
  return post(`/jira/issue/${key}/transition`, { transition_id: opt.t.id, comment })
}

function TicketStatusPanel({ run, jiraBase, onMoved, approve = false }) {
  const key = run.issue_key
  const qc = useQueryClient()
  const st = useQuery({ queryKey: ['ng-jira-status', key], queryFn: () => get(`/jira/issue/${key}/status`) })
  const chans = useQuery({ queryKey: ['ng-slack-channels'], queryFn: () => get('/slack/channels'), staleTime: 600000 })
  const [val, setVal] = useState('')
  const [comment, setComment] = useState(true)
  const [toSlack, setToSlack] = useState(true)
  const [channel, setChannel] = useState(() => localStorage.getItem('ng-lab-slack-channel') || '')
  const [note, setNote] = useState('')
  const [done, setDone] = useState(null)   // {status, slack}
  const passed = run.status === 'passed'
  const steps = run.result?.steps || []
  const okN = steps.filter(s => s.ok).length
  const failedNames = steps.filter(s => !s.ok).map(s => s.name)
  const trans = st.data?.transitions || []
  const opts = useMemo(() => statusOptions(trans), [trans])
  const suggested = useMemo(() => {
    if (!opts.length) return null
    // K1NG: Inspection → Customs (QA passed) → Cleared → Done; never suggest Deleted
    const by = (re) => opts.find(o => re.test(o.label))
    return passed || approve ? (by(/^customs$/i) || by(/^cleared$/i) || by(/^done$/i) || null)
                             : (by(/under construction/i) || null)
  }, [opts, passed, approve])
  useEffect(() => { if (!val && suggested) setVal(suggested.value) }, [suggested]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (channel) localStorage.setItem('ng-lab-slack-channel', channel) }, [channel])
  const chosen = opts.find(o => o.value === val)
  const before = st.data?.status || '?'
  // approving a ticket whose run did not pass: an explicit QA decision, with a reason that goes to Jira and Slack
  const override = !passed && !!chosen && FORWARD.includes(chosen.label.toLowerCase())
  const needReason = override && !note.trim()

  const message = (after) => [
    `${passed ? ':white_check_mark:' : override ? ':large_yellow_circle:' : ':x:'} *${key}* — ${st.data?.summary || run.name}`,
    `Tested on k1-ng-dev (Playwright Lab run #${run.id}): *${run.status}* — ${okN}/${steps.length} steps passed.`,
    ...(failedNames.length ? [`Failed: ${failedNames.slice(0, 4).join('; ')}${failedNames.length > 4 ? ` (+${failedNames.length - 4})` : ''}`] : []),
    ...(override ? [`*Approved by QA despite the failed validation.*`] : []),
    `Jira status: ${after && after !== before ? `${before} → *${after}*` : `*${before}*`}`,
    ...(note.trim() ? [`${override ? 'Reason: ' : ''}${note.trim()}`] : []),
    `${jiraBase}/browse/${key}`,
  ].join('\n')
  const jiraComment = (after) => `QA Hub — Playwright Lab run #${run.id} on k1-ng-dev: ${run.status}, ${okN}/${steps.length} steps passed.`
    + (failedNames.length ? `\nFailed steps: ${failedNames.join('; ')}` : '')
    + (override ? '\nApproved by QA despite the failed validation.' : '')
    + `\nStatus: ${before} → ${after}.` + (note.trim() ? `\n${override ? 'Reason: ' : ''}${note.trim()}` : '')

  const slack = useMutation({ mutationFn: (text) => post('/slack/send', { channel_id: channel, text }) })
  const move = useMutation({
    mutationFn: async () => {
      const r = await applyStatus(key, chosen, comment ? jiraComment(chosen.label) : '')
      const sl = toSlack && channel ? await trySlack(channel, message(r.status)) : { slack: false, slackErr: null }
      return { status: r.status, path: r.path, ...sl }
    },
    onSuccess: (x) => { setDone(x); onMoved?.(x.status); qc.invalidateQueries({ queryKey: ['ng-jira-status', key] }) },
  })
  const confirmMove = () => {
    if (!chosen || needReason) return
    const ch = (chans.data?.channels || []).find(c => c.id === channel)
    if (window.confirm(`${override ? `APPROVE ${key} although run #${run.id} ${run.status}.\n\n` : ''}Change ${key} in Jira: ${before} → ${chosen.label}${chosen.multi ? ` (step by step: ${chosen.via})` : ''}?`
      + `${comment ? '\nA comment with the run result is added.' : ''}${toSlack && channel ? `\nThen post the update to #${ch?.name || channel}.` : ''}`)) move.mutate()
  }
  const sel = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'

  return (
    <div className={`border rounded p-3 text-xs space-y-2 ${override ? 'border-amber-400 bg-amber-50/50 dark:bg-amber-900/10' : 'border-gray-200 dark:border-slate-700'}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold">Ticket status</span>
        <JiraLink k={key} base={jiraBase} />
        {st.isLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : st.data && <Pill tone={catTone(st.data.status_cat)}>{st.data.status}</Pill>}
        <span className="text-gray-500">Run #{run.id} {run.status} · {okN}/{steps.length} steps</span>
      </div>
      <ErrorBox error={st.error} />
      {st.data && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span>Move to</span>
            <select className={sel} value={val} onChange={e => setVal(e.target.value)}>
              <option value="">— choose a status —</option>
              {opts.map(o => <option key={o.value} value={o.value}>{o.label}{o.via ? ` (via ${o.multi ? '' : '“'}${o.via}${o.multi ? '' : '”'})` : ''}{suggested && suggested.value === o.value ? '  (suggested)' : ''}</option>)}
            </select>
            <label className="flex items-center gap-1"><input type="checkbox" checked={comment} onChange={e => setComment(e.target.checked)} />add the result as a Jira comment</label>
          </div>
          {override && <p className="text-amber-800 dark:text-amber-300 flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5" />
            The run did not pass. Moving it to <b>{chosen.label}</b> means QA approves it with known issues — write why below (required; it goes to the Jira comment and Slack).</p>}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1"><input type="checkbox" checked={toSlack} onChange={e => setToSlack(e.target.checked)} />post the status to Slack</label>
            <select className={sel} value={channel} onChange={e => setChannel(e.target.value)}>
              <option value="">— Slack channel —</option>
              {(chans.data?.channels || []).map(c => <option key={c.id} value={c.id}>#{c.name}</option>)}
            </select>
            {chans.isLoading && <Loader2 className="h-3 w-3 animate-spin" />}
          </div>
          <input className={`${sel} w-full ${needReason ? '!border-amber-500' : ''}`} value={note} onChange={e => setNote(e.target.value)}
                 placeholder={override ? 'Reason for approving despite the failure (required)' : 'Optional note for Slack and the Jira comment'} />
          <pre className="bg-gray-50 dark:bg-slate-900 rounded p-2 whitespace-pre-wrap text-[11px] text-gray-700 dark:text-slate-300">{message(chosen ? chosen.label : null)}</pre>
          <div className="flex flex-wrap gap-2">
            <button className={`text-xs flex items-center gap-1 px-3 py-1.5 rounded text-white disabled:opacity-50 ${override ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-600 hover:bg-brand-700'}`}
                    disabled={!chosen || needReason || move.isPending || (toSlack && !channel)} onClick={confirmMove}>
              {move.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              {override ? 'Approve anyway' : 'Change Jira status'}{toSlack && channel ? ' + post to Slack' : ''}</button>
            <button className="btn-secondary text-xs flex items-center gap-1" disabled={!channel || slack.isPending} onClick={() => slack.mutate(message(null))}
                    title="Post the result with the current Jira status, without changing it">
              {slack.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Only post to Slack</button>
          </div>
          {done && <p className="text-green-700 dark:text-green-400">Moved to {done.status} in Jira{done.path?.length > 1 ? ` (${done.path.join(' → ')})` : ''}{done.slack ? ' and posted to Slack' : ''}.</p>}
          {done && <SlackWarn err={done.slackErr} />}
          {slack.isSuccess && <p className="text-green-700 dark:text-green-400">Posted to Slack.</p>}
          <ErrorBox error={move.error || slack.error} />
          <p className="text-gray-400">Suggested: passed → Customs (the K1NG step after Inspection, then Cleared → Done), failed → Under Construction. Cleared / Done are reached step by step. Nothing changes in Jira or Slack until you click and confirm.</p>
        </>
      )}
    </div>
  )
}

function Lab({ draft, clearDraft, jiraBase }) {
  const qc = useQueryClient()
  const tpl = useQuery({ queryKey: ['ng-lab-tpl'], queryFn: () => get('/lab/templates') })
  const runs = useQuery({ queryKey: ['ng-lab-runs'], queryFn: () => get('/lab/runs'), refetchInterval: 5000 })
  const [name, setName] = useState('Smoke — sign in and open every main page')
  const [issueKey, setIssueKey] = useState('')
  const [script, setScript] = useState('')
  const [routes, setRoutes] = useState('')
  const [notes, setNotes] = useState(null)
  const [runId, setRunId] = useState(null)
  const [genKey, setGenKey] = useState('')
  const [genProvider, setGenProvider] = useState(() => localStorage.getItem('ng-lab-gen-provider') || 'claude')
  useEffect(() => { localStorage.setItem('ng-lab-gen-provider', genProvider) }, [genProvider])

  useEffect(() => {
    if (tpl.data && !script && !draft) { setScript(tpl.data.templates[0].script); setRoutes(tpl.data.routes.join(', ')) }
  }, [tpl.data]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (draft) { setName(draft.name); setScript(draft.script); setIssueKey(draft.issue_key || ''); setNotes(draft.notes || null); if (draft.runId) setRunId(draft.runId); clearDraft() }
  }, [draft, clearDraft])

  const run = useMutation({
    mutationFn: () => post('/lab/runs', { name, script, issue_key: issueKey || null, kind: notes ? 'ai' : 'script',
      routes: routes.split(',').map(r => r.trim()).filter(Boolean) }),
    onSuccess: (r) => { setRunId(r.id); qc.invalidateQueries({ queryKey: ['ng-lab-runs'] }) },
  })
  const gen = useMutation({
    mutationFn: () => post('/ai/lab-script', { issue_key: genKey.trim(), provider: genProvider }),
    onSuccess: (d) => { setName(d.name); setScript(d.script); setIssueKey(d.issue_key); setNotes(d) },
  })
  const detail = useQuery({
    queryKey: ['ng-lab-run', runId], enabled: !!runId, queryFn: () => get(`/lab/runs/${runId}`),
    refetchInterval: (q) => (['pending', 'running'].includes(q.state.data?.status) ? 1500 : false),
  })
  const explainRef = useRef(null)
  const logRef = useRef(null)
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight }, [detail.data?.log])
  const sel = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'
  const d = detail.data
  const res = d?.result

  return (
    <div className="space-y-4">
      <div className="grid xl:grid-cols-2 gap-4">
        <Card title="Script" icon={PlayCircle}>
          <div className="flex flex-wrap gap-2 mb-2 items-center">
            <select className={sel} onChange={e => { const t = tpl.data.templates.find(x => x.id === e.target.value); if (t) { setScript(t.script); setName(t.name); setNotes(null) } }} defaultValue="">
              <option value="" disabled>Template…</option>{tpl.data?.templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <input className={`${sel} flex-1 min-w-[12rem]`} value={name} onChange={e => setName(e.target.value)} placeholder="Run name" />
            <input className={`${sel} w-32 font-mono`} value={issueKey} onChange={e => setIssueKey(e.target.value)} placeholder="K1NG-…" title="Link the run to a ticket: a pass marks it validated" />
          </div>
          <textarea value={script} onChange={e => setScript(e.target.value)} spellCheck={false}
                    className="w-full h-80 font-mono text-xs border border-gray-300 dark:border-slate-600 dark:bg-slate-950 rounded p-2" />
          <div className="flex flex-wrap gap-2 mt-2 items-center">
            <input className={`${sel} flex-1`} value={routes} onChange={e => setRoutes(e.target.value)} title="CFG.routes for the smoke template" placeholder="routes for CFG.routes" />
            <button className="btn-primary flex items-center gap-1 text-sm" disabled={run.isPending || !script.trim()} onClick={() => run.mutate()}>
              {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}Run on environment</button>
          </div>
          <ErrorBox error={run.error} />
          <details className="mt-2 text-xs text-gray-600 dark:text-slate-400">
            <summary className="cursor-pointer">What the script can use</summary>
            <p className="mt-1"><code>login()</code> signs in with the hub's QA account · <code>open('/route')</code> navigates and waits for the page to render (don't use 'networkidle': the app keeps live streams open) · <code>step(name, async () =&gt; …)</code> timed + screenshotted step (throws on failure) ·
              <code> expect.visible(sel)</code>, <code>expect.text(words)</code>, <code>expect.ok(cond, msg)</code> · <code>page</code>, <code>context</code>, <code>log()</code>, <code>CFG.url</code>, <code>CFG.routes</code>.
              Console errors and failed API calls are recorded automatically.</p>
          </details>
          <div className="border-t border-gray-200 dark:border-slate-700 mt-3 pt-3 flex flex-wrap gap-2 items-center">
            <Wand2 className="h-4 w-4 text-brand-600" /><span className="text-xs">Generate from a ticket with</span>
            <select className={sel} value={genProvider} onChange={e => setGenProvider(e.target.value)}>
              <option value="claude">Claude</option><option value="grok">Grok (xAI)</option></select>
            <input className={`${sel} w-32 font-mono`} value={genKey} onChange={e => setGenKey(e.target.value)} placeholder="K1NG-1234" />
            <button className="btn-secondary text-xs" disabled={gen.isPending || !genKey.trim()} onClick={() => gen.mutate()}>
              {gen.isPending ? `${genProvider === 'grok' ? 'Grok' : 'Claude'} is writing…` : 'Generate'}</button>
          </div>
          <ErrorBox error={gen.error} />
          {notes && (
            <div className="text-xs mt-2 space-y-1">
              {notes.provider && <p className="text-gray-400">Written by {notes.provider === 'grok' ? `Grok${notes.model ? ` (${notes.model})` : ''}` : 'Claude'}</p>}
              <p>{notes.explanation}</p>
              {!!notes.manual_checks?.length && <><p className="font-medium">Still check by hand:</p><ul className="list-disc ml-4">{notes.manual_checks.map((m, i) => <li key={i}>{m}</li>)}</ul></>}
            </div>
          )}
        </Card>

        <Card title={d ? `Run #${d.id} — ${d.name}` : 'Run'} icon={CircleDot} right={d && <Pill tone={runTone(d.status)}>{d.status}</Pill>}>
          {!d && <p className="text-sm text-gray-500">Run a script, or open a run from the history below.</p>}
          {d && (
            <div className="space-y-3">
              {d.script && <FullPlanPanel script={d.script} kind={d.kind} ticketsCovered={d.tickets_covered} />}
              <pre ref={logRef} className="bg-slate-950 text-slate-200 text-[11px] rounded p-2 h-48 overflow-auto whitespace-pre-wrap">{d.log || 'Starting…'}</pre>
              {res?.error && <ErrorBox error={res.error} />}
              {d.issue_key && ['passed', 'failed', 'error'].includes(d.status) && <TicketStatusPanel key={d.id} run={d} jiraBase={jiraBase} />}
              {['failed', 'error'].includes(d.status) && (
                <FailureExplanation key={d.id} run={d} autoRef={explainRef}
                                    onApplyScript={(s) => { setScript(s); setName(d.name); setIssueKey(d.issue_key || '') }} />
              )}
              {['failed', 'error'].includes(d.status) && <FileBugPanel key={`bug-${d.id}`} run={d} jiraBase={jiraBase} />}
              {res?.steps && (
                <div className="space-y-2">
                  {res.steps.map((s, i) => (
                    <div key={i} className="flex gap-3 items-start border border-gray-200 dark:border-slate-700 rounded p-2">
                      {s.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: STATUS.good }} /> : <XCircle className="h-4 w-4 shrink-0" style={{ color: STATUS.critical }} />}
                      <div className="flex-1 text-xs">
                        <p className="font-medium">{s.name} <span className="text-gray-500 font-normal">{s.ms} ms</span></p>
                        {s.error && <p className="text-red-600 dark:text-red-400">{s.error}</p>}
                        {!s.ok && !res.explanation && <button className="text-brand-600 hover:underline flex items-center gap-1 mt-0.5" onClick={() => explainRef.current?.()}>
                          <Sparkles className="h-3 w-3" />Why did this step fail?</button>}
                        <p className="text-gray-400 truncate">{s.url}</p>
                      </div>
                      {s.shot && <a href={`${BASE_URL}/nextgen/lab/runs/${d.id}/shot/${s.shot}`} target="_blank" rel="noreferrer">
                        <img src={`${BASE_URL}/nextgen/lab/runs/${d.id}/shot/${s.shot}`} alt={s.name} className="w-40 rounded border border-gray-200 dark:border-slate-700" /></a>}
                    </div>
                  ))}
                </div>
              )}
              {!!res?.failedRequests?.length && (
                <div><p className="text-xs font-medium mb-1">Failed API calls ({res.failedRequests.length})</p>
                  <pre className="text-[11px] bg-gray-50 dark:bg-slate-800 rounded p-2 max-h-40 overflow-auto">{[...new Set(res.failedRequests)].join('\n')}</pre></div>
              )}
              {!!res?.console?.length && (
                <div><p className="text-xs font-medium mb-1">Console errors ({res.console.length})</p>
                  <pre className="text-[11px] bg-gray-50 dark:bg-slate-800 rounded p-2 max-h-40 overflow-auto">{[...new Set(res.console)].join('\n')}</pre></div>
              )}
            </div>
          )}
        </Card>
      </div>

      <Card title="Run history" icon={ListChecks}>
        <Table max={360} onRow={(i) => setRunId(runs.data.runs[i].id)}
               columns={['#', 'Name', 'Ticket', 'Kind', 'Status', 'Steps', 'Started', 'Finished']}
               rows={(runs.data?.runs || []).map(r => [r.id, r.name, <JiraLink k={r.issue_key} base={jiraBase} />, r.kind,
                 <Pill tone={runTone(r.status)}>{r.status}</Pill>, r.steps ? `${r.steps - r.failed_steps}/${r.steps} ok` : '—', when(r.created_at), when(r.finished_at)])} />
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------- AI advisor

function toMarkdown(r) {
  const lines = [`# Alternative tests — ${r.subject} (${r.provider})`, '', r.analysis, '', '## Gaps', ...r.gaps.map(g => `- ${g}`), '', '## Manual tests']
  r.manual_tests.forEach((t, i) => lines.push('', `### ${i + 1}. [${t.priority}] ${t.title} (${t.type})`, `Preconditions: ${t.preconditions}`, ...t.steps.map((s, j) => `${j + 1}. ${s}`), `Expected: ${t.expected}`))
  lines.push('', '## Automation tests')
  r.automation_tests.forEach(t => lines.push(`- [${t.priority}] **${t.title}** — ${t.level} in \`${t.where}\`: ${t.sketch}`))
  return lines.join('\n')
}

// ---- Advisor → real test code: one automation suggestion turned into a repo file (+ a Lab version that runs on k1-ng-dev)
function GeneratedTestCode({ g, onLab }) {
  const [copied, setCopied] = useState(false)
  const download = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([g.code], { type: 'text/plain;charset=utf-8' }))
    a.download = (g.path || 'test.ts').split('/').pop()
    a.click(); URL.revokeObjectURL(a.href)
  }
  return (
    <div className="border border-indigo-200 dark:border-indigo-700 rounded p-2 text-xs space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <b className="flex-1 min-w-[12rem]">{g.title}</b>
        <Pill tone="blue">{g.level}</Pill><Pill tone="purple">{g.provider}</Pill>
        <button className="btn-secondary text-[11px] px-2 py-0.5 flex items-center gap-1" onClick={() => { navigator.clipboard.writeText(g.code); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
          <Copy className="h-3 w-3" />{copied ? 'Copied' : 'Copy'}</button>
        <button className="btn-secondary text-[11px] px-2 py-0.5" onClick={download}>Download</button>
        {g.lab_script && <button className="btn-primary text-[11px] px-2 py-0.5 flex items-center gap-1" onClick={() => onLab(g)}
                                 title="Open the Lab version in the Playwright Lab to run it on k1-ng-dev"><Play className="h-3 w-3" />Run in Playwright Lab</button>}
      </div>
      <p className="font-mono text-gray-600 dark:text-slate-400">{g.path}</p>
      <pre className="bg-slate-950 text-slate-200 text-[11px] rounded p-2 max-h-96 overflow-auto whitespace-pre">{g.code}</pre>
      {g.run && <p><b>Run:</b> <code className="bg-gray-100 dark:bg-slate-800 px-1 rounded">{g.run}</code></p>}
      {g.notes && <p className="text-gray-600 dark:text-slate-400 whitespace-pre-wrap"><b>Notes:</b> {g.notes}</p>}
      {!!g.samples?.length && <p className="text-gray-400">Follows the repo's existing tests: {g.samples.join(', ')}</p>}
    </div>
  )
}

// ---- Generated tests tab: Advisor batches — generated code for every automation test + their Lab runs on k1-ng-dev
const genTone = (s) => ({ done: 'green', passed: 'green', error: 'red', failed: 'red', generating: 'blue', running: 'blue', queued: 'gray' }[s] || 'gray')

// ---------------------------------------------------------------- Epic QA
// One epic from ready-for-test to Done: choose → scope (what is ready, which bugs are not) → generate (Claude / Grok)
// → run on k1-ng-dev → open bugs + Slack on failures → move the epic in Jira. Writes only after a confirm.
const SRC = {
  generated: ['Generated', 'purple', 'A Lab test written by the AI for this ticket'],
  from_code: ['From code', 'blue', 'A test from the NextGen repo, ported to the Lab so it runs on k1-ng-dev'],
  repo_only: ['From code · repo only', 'gray', 'A unit / contract test from the repo: it runs in CI or locally, not on the environment'],
}
const STAGE = { ready: ['Ready (Inspection)', 'blue'], dev: ['Still with dev', 'amber'], qa_passed: ['QA passed', 'green'], closed: ['Closed', 'green'] }
const sel2 = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'

function StepHead({ n, title, done, active, children }) {
  return (
    <div className="flex items-center gap-2 mb-3">
      <span className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold ${done ? 'bg-green-600 text-white' : active ? 'bg-brand-600 text-white' : 'bg-gray-200 dark:bg-slate-700 text-gray-600 dark:text-slate-300'}`}>
        {done ? <CheckCircle2 className="h-4 w-4" /> : n}</span>
      <h3 className="font-semibold text-sm flex-1">{title}</h3>
      {children}
    </div>
  )
}

function EpicQA({ snap, jiraBase, toLab, epicKey: initialEpic }) {
  const qc = useQueryClient()
  const [epicKey, setEpicKey] = useState(initialEpic || localStorage.getItem('ng-epicqa-epic') || '')
  useEffect(() => { if (initialEpic) setEpicKey(initialEpic) }, [initialEpic])
  useEffect(() => { if (epicKey) localStorage.setItem('ng-epicqa-epic', epicKey) }, [epicKey])
  const [allEpics, setAllEpics] = useState(false)
  const [q, setQ] = useState('')
  const epics = useMemo(() => (snap?.epics || [])
    .filter(e => allEpics || (e.status || '').toLowerCase() === 'inspection')
    .filter(e => !q || `${e.key} ${e.summary} ${(e.versions || []).join(' ')}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true })), [snap, allEpics, q])

  const scope = useQuery({ queryKey: ['ng-epicqa-scope', epicKey], enabled: !!epicKey, queryFn: () => get(`/epic-qa/scope/${epicKey}`), staleTime: 60000 })
  const sc = scope.data
  const [pick, setPick] = useState({})       // ticket key → bool
  const [files, setFiles] = useState({})     // repo path → bool
  useEffect(() => {
    if (!sc) return
    setPick(Object.fromEntries([...sc.work, ...sc.bugs].map(r => [r.key, r.stage === 'ready'])))
    setFiles(Object.fromEntries(sc.code_tests.map(f => [f.path, true])))
  }, [sc?.epic?.key, scope.dataUpdatedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  const [runNow, setRunNow] = useState(true)
  const [writes, setWrites] = useState(false)
  const [deep, setDeep] = useState(true)

  const plansQ = useQuery({ queryKey: ['ng-epicqa-plans', epicKey], enabled: !!epicKey, queryFn: () => get('/epic-qa/plans', { epic: epicKey }),
    refetchInterval: (x) => ((x.state.data?.plans || []).some(p => p.busy) ? 5000 : 30000) })
  const plans = plansQ.data?.plans || []
  const [planId, setPlanId] = useState(null)
  useEffect(() => { setPlanId(null) }, [epicKey])
  useEffect(() => { if (!planId && plans.length) setPlanId(plans[0].id) }, [plans, planId])
  const create = useMutation({
    mutationFn: (provider) => post('/epic-qa/plans', { epic_key: epicKey, provider, run: runNow, allow_writes: writes, deep,
      keys: Object.keys(pick).filter(k => pick[k]), code_files: Object.keys(files).filter(f => files[f]) }),
    onSuccess: (p) => { setPlanId(p.id); qc.invalidateQueries({ queryKey: ['ng-epicqa-plans', epicKey] }) },
  })
  const nTickets = Object.values(pick).filter(Boolean).length
  const chosenFiles = (sc?.code_tests || []).filter(f => files[f.path])
  const nPort = Math.min(chosenFiles.filter(f => f.runnable).length, 12)
  const notReadyBugs = (sc?.bugs || []).filter(b => b.stage === 'dev')
  const notReadyWork = (sc?.work || []).filter(b => b.stage === 'dev')
  const cur = epics.find(e => e.key === epicKey) || (snap?.epics || []).find(e => e.key === epicKey)

  const Row = ({ r }) => (
    <tr className={`border-t border-gray-100 dark:border-slate-800 ${r.stage === 'dev' ? 'bg-amber-50/60 dark:bg-amber-900/10' : ''}`}>
      <td className="py-1 pr-1"><input type="checkbox" checked={!!pick[r.key]} onChange={e => setPick(p => ({ ...p, [r.key]: e.target.checked }))} /></td>
      <td className="pr-2"><JiraLink k={r.key} base={jiraBase} /></td>
      <td className="pr-2">{r.type}</td>
      <td className="pr-2 max-w-[30rem]"><span className="line-clamp-2" title={r.summary}>{r.summary}</span></td>
      <td className="pr-2 whitespace-nowrap"><Pill tone={STAGE[r.stage][1]} title={r.status}>{r.status}</Pill></td>
      <td className="pr-2 text-gray-500 whitespace-nowrap">{r.relation === 'child' ? 'child' : r.relation}</td>
      <td className="pr-2 whitespace-nowrap">{r.code_tests.length ? <Pill tone="blue" title={r.code_tests.join('\n')}>{r.code_tests.length} from code</Pill> : <span className="text-gray-400">—</span>}</td>
    </tr>)
  // one click: a header checkbox per table, and Select all / Clear all for everything
  const setRows = (rows, v) => setPick(p => ({ ...p, ...Object.fromEntries(rows.map(r => [r.key, v])) }))
  const HeadBox = ({ on, some, onChange, title }) => (
    <input type="checkbox" title={title} checked={on} ref={el => { if (el) el.indeterminate = !on && some }} onChange={e => onChange(e.target.checked)} />)
  const setAll = (v) => { setRows([...sc.work, ...sc.bugs], v); setFiles(f => Object.fromEntries(Object.keys(f).map(k => [k, v]))) }
  const Tbl = ({ rows, empty }) => rows.length ? (
    <table className="w-full text-xs"><thead><tr className="text-left text-gray-500"><th className="w-6">
      <HeadBox on={rows.every(r => pick[r.key])} some={rows.some(r => pick[r.key])} onChange={v => setRows(rows, v)} title="Select / clear all rows of this table" /></th><th>Key</th><th>Type</th><th>Summary</th><th>Status</th><th>Belongs</th><th>Repo tests</th></tr></thead>
      <tbody>{rows.map(r => <Row key={r.key} r={r} />)}</tbody></table>) : <p className="text-xs text-gray-500">{empty}</p>

  return (
    <div className="space-y-4">
      {/* 1. choose */}
      <Card>
        <StepHead n={1} title="Choose an epic" done={!!sc} active={!epicKey}>
          <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={allEpics} onChange={e => setAllEpics(e.target.checked)} />show every epic (not only Inspection)</label>
        </StepHead>
        <div className="flex flex-wrap gap-2 items-center">
          <input className={`${sel2} w-56`} placeholder="search epic, version…" value={q} onChange={e => setQ(e.target.value)} />
          <select className={`${sel2} min-w-[28rem]`} value={epicKey} onChange={e => setEpicKey(e.target.value)}>
            <option value="">— {epics.length} epic{epics.length !== 1 ? 's' : ''} {allEpics ? '' : 'in Inspection'} —</option>
            {epicKey && !epics.some(e => e.key === epicKey) && <option value={epicKey}>{epicKey}{cur ? ` — ${cur.summary}` : ''}</option>}
            {epics.map(e => <option key={e.key} value={e.key}>{e.key} — {e.summary} · {e.status}{(e.versions || [])[0] ? ` · ${e.versions[0]}` : ''} · {e.children} children</option>)}
          </select>
          {epicKey && <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => scope.refetch()} disabled={scope.isFetching}>
            <RefreshCw className={`h-3 w-3 ${scope.isFetching ? 'animate-spin' : ''}`} />Reload from Jira</button>}
        </div>
        {!epicKey && <p className="text-xs text-gray-500 mt-2">Pick an epic that QA can take now (status Inspection). The hub then reads Jira live: its stories and every bug that belongs to it.</p>}
      </Card>

      {epicKey && (scope.isLoading ? <Card><p className="text-sm text-gray-500 flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Reading {epicKey} from Jira and the repo tests that belong to it… (up to ~30 s the first time)</p></Card>
        : scope.error ? <ErrorBox error={scope.error} /> : sc && <>
        {/* 2. scope */}
        <Card>
          <StepHead n={2} title={<>What is ready — <JiraLink k={sc.epic.key} base={jiraBase} /> {sc.epic.summary}</>} done={!!plans.length} active={!plans.length}>
            <Pill tone={catTone(sc.epic.category)}>{sc.epic.status}</Pill>
          </StepHead>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
            <Stat label="Stories / tasks ready" value={`${sc.counts.work_ready}/${sc.counts.work}`} sub={`${sc.counts.work_dev} with dev · ${sc.counts.work_closed} passed QA / closed`} tone={sc.counts.work_dev ? 'warn' : undefined} />
            <Stat label="Bugs ready" value={`${sc.counts.bugs_ready}/${sc.counts.bugs}`} sub={`${sc.counts.bugs_dev} with dev · ${sc.counts.bugs_closed} passed QA / closed`} tone={sc.counts.bugs_dev ? 'warn' : undefined} />
            <Stat label="Repo tests (from code)" value={sc.code_tests.length} sub={`${sc.code_tests.filter(f => f.runnable).length} UI/API e2e · ${sc.code_tests.filter(f => !f.runnable).length} unit/contract`} />
            <Stat label="Selected to test" value={nTickets} sub={`+ ${chosenFiles.length} repo test files`} />
          </div>
          {(notReadyBugs.length > 0 || notReadyWork.length > 0) ? (
            <div className="border border-amber-300 bg-amber-50 dark:bg-amber-900/20 dark:border-amber-700 rounded p-2 text-xs mb-3">
              <p className="font-semibold flex items-center gap-1"><AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                Not ready for test: {notReadyBugs.length} bug{notReadyBugs.length !== 1 ? 's' : ''}{notReadyWork.length ? ` and ${notReadyWork.length} stor${notReadyWork.length !== 1 ? 'ies/tasks' : 'y/task'}` : ''} of this epic are still with dev</p>
              <ul className="mt-1 space-y-0.5">{[...notReadyBugs, ...notReadyWork].map(b => <li key={b.key}><JiraLink k={b.key} base={jiraBase} /> {b.summary} — <b>{b.status}</b>{b.relation !== 'child' && b.relation ? ` (${b.relation})` : ''}</li>)}</ul>
              <p className="mt-1 text-gray-600 dark:text-slate-400">They are not selected. The epic should not be closed until they are fixed and tested.</p>
            </div>
          ) : <p className="text-xs text-green-700 dark:text-green-400 mb-3 flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" />Everything open in this epic is in Inspection — nothing is still with dev.</p>}
          <div className="flex flex-wrap items-center gap-2 text-xs mb-2">
            <span className="text-gray-500">Selection:</span>
            <button className="btn-secondary text-xs px-2 py-0.5" onClick={() => setAll(true)}>Select all ({sc.work.length + sc.bugs.length} tickets + {sc.code_tests.length} repo tests)</button>
            <button className="btn-secondary text-xs px-2 py-0.5" onClick={() => setAll(false)}>Clear all</button>
            <button className="btn-secondary text-xs px-2 py-0.5" onClick={() => { setAll(false); setRows([...sc.work, ...sc.bugs].filter(r => r.stage === 'ready'), true) }}>Only ready tickets</button>
            <button className="btn-secondary text-xs px-2 py-0.5" onClick={() => { setAll(false); setRows(sc.bugs.filter(r => r.stage === 'ready'), true) }}>Only ready bugs</button>
          </div>
          <div className="space-y-3">
            <div><p className="text-xs font-semibold mb-1">Stories &amp; tasks ({sc.work.length})</p><Tbl rows={sc.work} empty="No stories or tasks under this epic." /></div>
            <div><p className="text-xs font-semibold mb-1">Bugs of this epic ({sc.bugs.length}) <span className="font-normal text-gray-500">— child bugs and bugs linked to the epic or to one of its tickets</span></p><Tbl rows={sc.bugs} empty="No bugs belong to this epic." /></div>
            <div>
              <p className="text-xs font-semibold mb-1 flex items-center gap-2">Tests from code ({sc.code_tests.length}) <span className="font-normal text-gray-500">— repo test files of these tickets on {sc.repo_ref}</span>
                {sc.code_tests.length > 0 && <button className="text-brand-600 hover:underline font-normal" onClick={() => setFiles(f => Object.fromEntries(Object.keys(f).map(k => [k, !Object.values(f).every(Boolean)])))}>toggle all</button>}</p>
              {!sc.repo_available ? <p className="text-xs text-gray-500">The NextGen repo is not available to the hub — only generated tests.</p>
                : !sc.code_tests.length ? <p className="text-xs text-gray-500">No repo tests name these tickets.</p> : (
                <table className="w-full text-xs"><thead><tr className="text-left text-gray-500"><th className="w-6">
                  <HeadBox on={sc.code_tests.every(f => files[f.path])} some={sc.code_tests.some(f => files[f.path])} title="Select / clear all repo tests"
                           onChange={v => setFiles(f => Object.fromEntries(Object.keys(f).map(k => [k, v])))} /></th><th>Source</th><th>Level</th><th>File</th><th>Tickets</th><th>Runs</th></tr></thead>
                  <tbody>{sc.code_tests.map(f => (
                    <tr key={f.path} className="border-t border-gray-100 dark:border-slate-800">
                      <td className="py-1"><input type="checkbox" checked={!!files[f.path]} onChange={e => setFiles(x => ({ ...x, [f.path]: e.target.checked }))} /></td>
                      <td className="pr-2"><Pill tone={SRC[f.runnable ? 'from_code' : 'repo_only'][1]}>From code</Pill></td>
                      <td className="pr-2"><Pill>{f.level}</Pill></td>
                      <td className="pr-2 font-mono break-all">{f.path}</td>
                      <td className="pr-2">{f.keys.join(', ')}</td>
                      <td className="pr-2 text-gray-500 whitespace-nowrap" title={f.run}>{f.runnable ? 'on k1-ng-dev (ported)' : 'in CI / locally'}</td>
                    </tr>))}</tbody></table>)}
            </div>
          </div>
        </Card>

        {/* 3. generate */}
        <Card>
          <StepHead n={3} title="Generate the tests" done={!!plans.length} active={!plans.length} />
          <p className="text-xs text-gray-600 dark:text-slate-300 mb-2">
            <b>{nTickets}</b> generated test{nTickets !== 1 ? 's' : ''} (one per selected ticket) <Pill tone="purple">Generated</Pill> ·{' '}
            <b>{nPort}</b> repo e2e test{nPort !== 1 ? 's' : ''} ported to run on k1-ng-dev <Pill tone="blue">From code</Pill> ·{' '}
            <b>{chosenFiles.length - nPort}</b> listed as repo-only <Pill>From code · repo only</Pill>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn-primary flex items-center gap-2 px-4 py-2" disabled={create.isPending || (!nTickets && !chosenFiles.length)} onClick={() => create.mutate('claude')}>
              {create.isPending && create.variables === 'claude' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Generate with Claude</button>
            <button className="btn-primary flex items-center gap-2 px-4 py-2 !bg-slate-800 hover:!bg-slate-700" disabled={create.isPending || (!nTickets && !chosenFiles.length)} onClick={() => create.mutate('grok')}>
              {create.isPending && create.variables === 'grok' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}Generate with Grok</button>
            <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={runNow} onChange={e => setRunNow(e.target.checked)} />run them on k1-ng-dev right after generating</label>
            <label className="text-xs flex items-center gap-1" title="Off: every API write is blocked and recorded (read-only run)"><input type="checkbox" checked={writes} onChange={e => setWrites(e.target.checked)} />allow writes (QA data)</label>
            <label className="text-xs flex items-center gap-1" title="On: the debugger reviews every script against the API contract, the web routes, the developer tests and its lessons before the first run (thinking deeply), and every failure goes straight into Auto-fix, so each test ends with a verdict (PASS / FAIL / BUG REPRODUCES / NOT REPRODUCED / CANNOT TEST). Slower and uses more AI tokens."><input type="checkbox" checked={deep} onChange={e => setDeep(e.target.checked)} /><Wrench className="h-3 w-3" />deep mode: review before running + auto-fix failures</label>
          </div>
          <ErrorBox error={create.error} />
        </Card>

        {/* 4–5. results */}
        {plans.length > 0 && <EpicQaPlan planId={planId} plans={plans} setPlanId={setPlanId} jiraBase={jiraBase} toLab={toLab} epic={sc.epic}
                                          notReady={[...notReadyBugs, ...notReadyWork]} onEpicMoved={() => scope.refetch()} />}
      </>)}
    </div>
  )
}

function EpicQaPlan({ planId, plans, setPlanId, jiraBase, toLab, epic, notReady, onEpicMoved }) {
  const qc = useQueryClient()
  const det = useQuery({ queryKey: ['ng-epicqa-plan', planId], enabled: !!planId, queryFn: () => get(`/epic-qa/plans/${planId}`),
    refetchInterval: (x) => ((x.state.data?.items || []).some(i => ['queued', 'generating', 'reviewing'].includes(i.state) || ['queued', 'running'].includes(i.run_state)
      || ['queued', 'running'].includes(i.autofix?.state)) ? 3000 : false) })
  const p = det.data
  const refresh = () => { qc.invalidateQueries({ queryKey: ['ng-epicqa-plan', planId] }); qc.invalidateQueries({ queryKey: ['ng-epicqa-plans'] }) }
  const runM = useMutation({ mutationFn: (arg) => post(`/epic-qa/plans/${planId}/run`, Array.isArray(arg) || arg == null ? { only: arg } : arg), onSuccess: refresh })
  const regen = useMutation({ mutationFn: (i) => post(`/epic-qa/plans/${planId}/items/${i}/regenerate`), onSuccess: refresh })
  const writesM = useMutation({ mutationFn: ({ i, v }) => post(`/epic-qa/plans/${planId}/items/${i}/writes`, { allow_writes: v }), onSuccess: refresh })
  const fixM = useMutation({ mutationFn: (i) => post(i == null ? `/epic-qa/plans/${planId}/autofix` : `/epic-qa/plans/${planId}/items/${i}/autofix`, { max_attempts: 3 }),
    onSuccess: (_, i) => { refresh(); if (i != null) setOpen(o => ({ ...o, [i]: true })) } })
  // per-test write mode: undefined = follows the plan, true = always writes, false = always read-only
  const cycleWrites = (it) => {
    const cur = it.allow_writes
    const next = cur === undefined || cur === null ? true : cur === true ? false : null
    if (next === true && !window.confirm(`Always run "${it.title}" with writes allowed?\n\nIt may create, change and delete data on k1-ng-dev ` +
      `(named "QA-HUB …", removed in its Cleanup step) every time it runs: Run all, Re-run failed and Run again. The other tests keep their own setting.`)) return
    writesM.mutate({ i: it.i, v: next })
  }
  const delM = useMutation({ mutationFn: (id) => api.delete(`/epic-qa/plans/${id}`).then(r => r.data), onSuccess: () => { setPlanId(null); qc.invalidateQueries({ queryKey: ['ng-epicqa-plans'] }) } })
  const [open, setOpen] = useState({})
  const [bugFor, setBugFor] = useState(null)    // run id
  const [moveFor, setMoveFor] = useState(null)  // run id
  const [moved, setMoved] = useState({})        // item index → new status (this session)
  if (!p) return <Card><Loader2 className="h-5 w-5 animate-spin" /></Card>
  const its = p.items
  const runnable = its.filter(i => i.kind !== 'repo_only')
  const passed = runnable.filter(i => i.run_state === 'passed').length
  const failed = runnable.filter(i => ['failed', 'error'].includes(i.run_state))
  const busy = its.some(i => ['queued', 'generating', 'reviewing'].includes(i.state) || ['queued', 'running'].includes(i.run_state)
    || ['queued', 'running'].includes(i.autofix?.state))
  const notRun = runnable.filter(i => !i.run_state || i.state === 'error').length
  const allPassed = runnable.length > 0 && passed === runnable.length
  const openInLab = (it) => toLab?.({ name: it.title, script: it.script, issue_key: it.keys[0] || epic.key, runId: it.run_id || undefined,
    notes: { explanation: `${SRC[it.kind][0]} test from Epic QA #${p.id}. ${it.explanation || ''}`, manual_checks: it.manual_checks || [], provider: p.provider } })

  return (
    <>
      <Card>
        <StepHead n={4} title="Run on k1-ng-dev — results" done={!busy && runnable.length > 0 && notRun === 0} active={busy || notRun > 0}>
          <select className={sel2} value={planId || ''} onChange={e => setPlanId(+e.target.value)}>
            {plans.map(x => <option key={x.id} value={x.id}>#{x.id} · {x.provider} · {ago(x.created_at)} · {x.passed} passed / {x.failed} failed{x.busy ? ' · running' : ''}</option>)}
          </select>
          <button className="btn-primary text-xs flex items-center gap-1" disabled={busy || runM.isPending || !its.some(i => i.script)} onClick={() => runM.mutate(null)}>
            {busy || runM.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}{busy ? 'Working…' : 'Run all again'}</button>
          {failed.length > 0 && !busy && <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => runM.mutate(failed.map(i => i.i))}><RefreshCw className="h-3 w-3" />Re-run failed ({failed.length})</button>}
          {failed.length > 0 && !busy && <button className="btn-primary text-xs flex items-center gap-1 !bg-indigo-600 hover:!bg-indigo-700" disabled={fixM.isPending}
            title="For every failed test, one after the other: the debugger diagnoses the run, fixes the script and runs it again (up to 3 times), then gives a clear conclusion"
            onClick={() => window.confirm(`Auto-fix ${failed.length} failed test(s)?\n\nFor each: diagnose → fix the script → run again on k1-ng-dev, up to 3 times, then a conclusion (PASS / BUG REPRODUCES / FAIL / CANNOT TEST / INCONCLUSIVE).\nRuns sign in as the QA account. Tests pinned to writes may create QA-HUB data (cleaned up).`) && fixM.mutate(null)}>
            <Wrench className="h-3 w-3" />Auto-fix failed ({failed.length})</button>}
          <button className="text-gray-400 hover:text-red-500" title="Delete this plan (the Lab runs stay)" onClick={() => window.confirm(`Delete plan #${p.id}?`) && delM.mutate(p.id)}><Trash2 className="h-3.5 w-3.5" /></button>
        </StepHead>
        <div className="flex flex-wrap items-center gap-2 text-xs mb-2">
          <Pill tone="purple">{p.provider}</Pill>
          <span>{runnable.length} runnable · <b className="text-green-700">{passed} passed</b> · <b className="text-red-600">{failed.length} failed</b> · {notRun} not run{its.length > runnable.length ? ` · ${its.length - runnable.length} repo-only` : ''}</span>
          <span className="text-gray-500">· {p.allow_writes ? 'writes allowed' : 'read-only'} · one run at a time</span>
          {p.code_ref
            ? <span title={`Tests were generated / ported from this code. develop head: ${p.code_ref.dev_head || '?'}${p.code_ref.fetched_at ? ` · repo fetched ${ago(p.code_ref.fetched_at)}` : ''}${p.code_ref.fetch_error ? ` · fetch failed: ${p.code_ref.fetch_error}` : ''}`}>
                <Pill tone={p.code_ref.on_build && !p.code_ref.fetch_error ? 'green' : 'amber'}>code: {p.code_ref.label}</Pill></span>
            : <span title="Created before plans recorded their code version — create a new plan"><Pill tone="amber">code version not recorded (old plan)</Pill></span>}
        </div>
        {runnable.length > 0 && <div className="h-2 rounded bg-gray-200 dark:bg-slate-700 overflow-hidden flex mb-3">
          <div className="bg-green-500" style={{ width: `${(passed / runnable.length) * 100}%` }} />
          <div className="bg-red-500" style={{ width: `${(failed.length / runnable.length) * 100}%` }} /></div>}
        <ErrorBox error={runM.error || regen.error || writesM.error || fixM.error || det.error} />
        <div className="space-y-1.5">
          {its.map(it => {
            const [sl, st, stip] = SRC[it.kind]
            return (
              <div key={it.i} className={`border rounded text-xs ${['failed', 'error'].includes(it.run_state) ? 'border-red-300 dark:border-red-800' : it.run_state === 'passed' ? 'border-green-300 dark:border-green-800' : 'border-gray-200 dark:border-slate-700'}`}>
                <div className="flex flex-wrap items-center gap-2 p-2">
                  <button onClick={() => setOpen(o => ({ ...o, [it.i]: !o[it.i] }))}><ChevronRight className={`h-3.5 w-3.5 transition-transform ${open[it.i] ? 'rotate-90' : ''}`} /></button>
                  <span title={stip}><Pill tone={st}>{sl}</Pill></span>
                  {it.level && <Pill>{it.level}</Pill>}
                  <b className="flex-1 min-w-[16rem] truncate" title={it.path || it.title}>{it.title}</b>
                  {it.kind !== 'generated' && <span className="text-gray-500">{it.keys.join(', ')}</span>}
                  {it.repro?.context?.fix && <span title="Bug reproduction: is the fix merged and in the build on k1-ng-dev?"><Pill tone={FIX_TONE(it.repro.context.fix.state)}>fix: {it.repro.context.fix.state}</Pill></span>}
                  {it.kind === 'repo_only'
                    ? <span className="text-gray-500 font-mono" title="Run it in the repo">{it.run_cmd}</span>
                    : <>
                      <span className="flex items-center gap-1">{['generating', 'reviewing'].includes(it.state) && <Loader2 className="h-3 w-3 animate-spin" />}
                        <Pill tone={genTone(it.state === 'ready' ? 'done' : it.state)}>{it.state === 'ready' ? 'script ready' : it.state}</Pill></span>
                      <span className="flex items-center gap-1">{it.run_state === 'running' && <Loader2 className="h-3 w-3 animate-spin" />}
                        {it.run_state ? <Pill tone={genTone(it.run_state)}>{it.run_state}{it.steps ? ` · ${it.steps_ok}/${it.steps}` : ''}</Pill> : <span className="text-gray-400">not run</span>}</span>
                      {it.run_id && !['queued', 'running'].includes(it.run_state) &&
                        <button className="text-[11px] px-2 py-0.5 rounded border border-brand-500 text-brand-600 hover:bg-brand-50 dark:hover:bg-slate-800 flex items-center gap-1"
                                title="Show what Playwright saw: every step with its screenshot" onClick={() => setOpen(o => ({ ...o, [it.i]: !o[it.i] }))}>
                          <PlayCircle className="h-3 w-3" />{open[it.i] ? 'Hide screens' : 'Screens'}</button>}
                      {it.run_id && <button className="text-brand-600 hover:underline" onClick={() => openInLab(it)} title="Open the run (log, screenshots) in the Playwright Lab">run #{it.run_id}</button>}
                      {it.bug && <a className="font-mono text-red-600 underline" href={it.bug.url} target="_blank" rel="noreferrer" title={it.bug.summary}>{it.bug.key}</a>}
                      {it.run_state === 'passed' && it.run_id && it.keys.length === 1 && (moved[it.i]
                        ? <Pill tone="green">{it.keys[0]} → {moved[it.i]}</Pill>
                        : <button className="text-[11px] px-2 py-0.5 rounded flex items-center gap-1 text-white bg-green-600 hover:bg-green-700"
                                  title={`Passed — change ${it.keys[0]} in Jira (e.g. Inspection → Customs) and post it to Slack`}
                                  onClick={() => setMoveFor({ runId: it.run_id, i: it.i })}><CheckCircle2 className="h-3 w-3" />Move {it.keys[0]} in Jira</button>)}
                      {['failed', 'error'].includes(it.run_state) && it.run_id && !it.bug &&
                        <button className="btn-primary text-[11px] px-2 py-0.5 flex items-center gap-1 !bg-red-600 hover:!bg-red-700" onClick={() => setBugFor(it.run_id)}><Bug className="h-3 w-3" />Open bug</button>}
                      {['failed', 'error'].includes(it.run_state) && it.run_id && it.keys.length === 1 && !moved[it.i] &&
                        <button className="text-[11px] px-2 py-0.5 rounded flex items-center gap-1 border border-amber-500 text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-900/20"
                                title={`Your decision: approve ${it.keys[0]} despite the failure (moves it on in Jira with your reason)`}
                                onClick={() => setMoveFor({ runId: it.run_id, i: it.i, approve: true })}><CheckCircle2 className="h-3 w-3" />Approve anyway</button>}
                      {['failed', 'error'].includes(it.run_state) && moved[it.i] && <Pill tone="amber">{it.keys[0]} → {moved[it.i]} (approved)</Pill>}
                      {(() => {
                        const w = it.allow_writes, eff = w ?? !!p.allow_writes
                        return <button disabled={writesM.isPending || ['queued', 'running'].includes(it.run_state)} onClick={() => cycleWrites(it)}
                          title={`Click to change. Now: ${w === true ? 'ALWAYS with writes allowed' : w === false ? 'always read-only' : `follows the plan (${p.allow_writes ? 'writes allowed' : 'read-only'})`}. Cycle: follow plan → always writes → always read-only.`}
                          className={`text-[11px] px-2 py-0.5 rounded border ${eff ? 'border-amber-500 text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-900/20' : 'border-gray-300 text-gray-500 dark:border-slate-600'}`}>
                          {eff ? '✎ writes' : 'read-only'}{w == null ? ' (plan)' : ' · pinned'}</button>
                      })()}
                      {it.script && ['failed', 'error'].includes(it.run_state) && !['queued', 'running'].includes(it.autofix?.state) &&
                        <button className="text-[11px] px-2 py-0.5 rounded flex items-center gap-1 text-white bg-indigo-600 hover:bg-indigo-700" disabled={fixM.isPending}
                                title="The debugger diagnoses this failure, fixes the script and runs it again (up to 3 times) until it passes or a clear conclusion is reached"
                                onClick={() => fixM.mutate(it.i)}><Wrench className="h-3 w-3" />Auto-fix</button>}
                      {it.script && !['queued', 'running'].includes(it.run_state) &&
                        <button className="btn-secondary text-[11px] px-2 py-0.5 flex items-center gap-1" disabled={runM.isPending} onClick={() => runM.mutate([it.i])}><Play className="h-3 w-3" />{it.run_state ? 'Run again' : 'Run'}</button>}
                      {!['generating', 'reviewing', 'queued'].includes(it.state) && !['queued', 'running'].includes(it.run_state) &&
                        <button className="text-gray-400 hover:text-brand-600" title={`Write this test again with ${p.provider}`} onClick={() => regen.mutate(it.i)}><Wand2 className="h-3.5 w-3.5" /></button>}
                    </>}
                </div>
                {it.review && <ReviewPanel rv={it.review} />}
                {it.autofix && <AutoFixPanel af={it.autofix} />}
                {['failed', 'error'].includes(it.run_state) && it.run_id && <FailureEvidence runId={it.run_id} item={it} toLab={toLab || null}
                  onRunWithWrites={() => runM.mutate({ only: [it.i], allow_writes: true })} />}
                {it.error && <p className="px-8 pb-2 text-red-600">{it.error}</p>}
                {it.repro && it.run_state === 'passed' && <p className="px-8 pb-1 text-green-700 dark:text-green-400"><b>Verdict: {reproVerdict(it.repro, 'passed')[1]}</b> — {reproVerdict(it.repro, 'passed')[2]}</p>}
                {open[it.i] && (
                  <div className="px-8 pb-2 space-y-1">
                    {it.run_id && !['queued', 'running'].includes(it.run_state) && <RunGallery runId={it.run_id} />}
                    {!['failed', 'error'].includes(it.run_state) && <ReproPanel repro={it.repro} />}
                    {it.path && <p className="font-mono text-gray-500">{it.path} <span className="font-sans">· run in the repo: <code>{it.run_cmd}</code></span></p>}
                    {it.explanation && <p className="text-gray-600 dark:text-slate-300">{it.explanation}</p>}
                    {!!it.skipped?.length && <div><p className="font-medium">Not ported (cannot run on a shared environment):</p><ul className="list-disc ml-4">{it.skipped.map((s, k) => <li key={k}>{s.test} — <span className="text-gray-500">{s.reason}</span></li>)}</ul></div>}
                    {!!it.manual_checks?.length && <div><p className="font-medium">Still check by hand:</p><ul className="list-disc ml-4">{it.manual_checks.map((s, k) => <li key={k}>{s}</li>)}</ul></div>}
                    {it.script && <pre className="bg-slate-950 text-slate-200 text-[11px] rounded p-2 overflow-auto max-h-72">{it.script}</pre>}
                  </div>)}
              </div>)
          })}
        </div>
      </Card>

      <EpicQaSlack p={p} epic={epic} passed={passed} failed={failed} runnable={runnable} notReady={notReady} jiraBase={jiraBase} />
      <EpicClosePanel epic={epic} allPassed={allPassed && !busy} busy={busy} failed={failed.length} notRun={notRun} notReady={notReady} plan={p} jiraBase={jiraBase} onMoved={onEpicMoved} />
      {bugFor && <BugModal runId={bugFor} item={its.find(x => x.run_id === bugFor)} jiraBase={jiraBase} toLab={toLab} onClose={() => { setBugFor(null); refresh() }} />}
      {moveFor && <MoveTicketModal runId={moveFor.runId} jiraBase={jiraBase} approve={!!moveFor.approve}
                                   onMoved={(st) => setMoved(m => ({ ...m, [moveFor.i]: st }))}
                                   onClose={() => { setMoveFor(null); onEpicMoved?.() }} />}
    </>
  )
}

// ---- Failure evidence: what the test did (UI? API?), why it failed and the proof, from the run record itself
const UI_ACT_RE = /\.(click|dblclick|fill|press|type|check|uncheck|selectOption|hover|setInputFiles|dragTo)\(/g
function scriptMode(script = '') {
  const s = String(script)
  const opens = [...new Set([...s.matchAll(/\bopen\(\s*['"`]([^'"`]+)/g)].map(m => m[1]))]
  const actions = (s.match(UI_ACT_RE) || []).length
  const uiChecks = (s.match(/expect\.(visible|hidden|text|count)\(|getBy\w+\(|\blocator\(/g) || []).length
  const apiUses = [...new Set([...s.matchAll(/\bapi\(\s*['"`](\w+)['"`]\s*,\s*['"`]([^'"`$]+)/g)].map(m => `${m[1].toUpperCase()} ${m[2]}`))]
  const apiAny = /\bapi\(/.test(s)
  const mocks = /page\.route\(/.test(s)
  const ui = opens.length || actions || uiChecks
  return { opens, actions, uiChecks, apiUses, apiAny, mocks, login: /\blogin\(/.test(s),
    uiLabel: ui ? 'Yes' : /\blogin\(/.test(s) ? 'Only to sign in' : 'No',
    kind: ui && apiAny ? 'UI + API' : ui ? 'UI' : apiAny ? 'API' : 'Other' }
}
function failKind(err = '') {
  const e = String(err)
  if (/SESSION (REVOKED|IDLE|EXPIRED)|sessionEndReason=revoked/i.test(e))
    return ['Session revoked', 'amber', 'Someone else signed in as the same QA account during the run (k1-ng-dev allows one session per user: flag identity.single-session), which signed this test out. Not a product failure: make sure nobody uses the QA account while tests run (give people their own accounts), then re-run.']
  if (/is not defined|is not a function|Cannot read prop|SyntaxError|TypeError|ReferenceError|Unexpected token/.test(e))
    return ['Script error', 'amber', 'The test code itself broke. This is NOT proof of a product bug; regenerate or fix the script.']
  if (/Login failed|No QA account|no Bearer token/i.test(e))
    return ['Sign-in / environment', 'amber', 'The run could not sign in or get an API token. Check the environment and the QA account.']
  // The script's own verdict prefixes come first: only a message that STARTS with "BUG STILL REPRODUCES" is about the bug.
  if (/^\s*SCRIPT:/i.test(e))
    return ['Script error', 'amber', 'The test says its own check could not work (wrong selector, page or assumption). This is NOT proof of a product bug: regenerate the test, or fix the script.']
  if (/SETUP:/i.test(e) && /\b(400|422)\b.{0,80}(validation|invalid|must |required|errors)/i.test(e))
    return ['Script sent an invalid request', 'amber', 'The server rejected the request body the script sent while setting up (a validation error). The product was right; the script built the request wrong. Regenerate it: the generator now copies the payloads from the developer tests.']
  if (/SETUP:/i.test(e) && /\b403\b/.test(e) && !/^\s*SETUP:.{0,200}(second (user|account)|scoped (test )?account)/i.test(e))
    return ['Refused by a product rule', 'amber', 'The product refused a setup action with 403. Read the server message: it is often a business rule for every user (e.g. a root organisation is created only by provisioning), not a missing permission. The script must set up differently (e.g. create the organisation under the existing root).']
  if (/^\s*SETUP:.{0,300}(second (user|account)|scoped (test )?account|another account)/i.test(e))
    return ['Needs a second account', 'amber', 'This is a permission/visibility bug. The QA account is an administrator that sees everything, so it cannot show the bug either way. Nothing was proven: check it by hand with a user who lacks the permission, or get a scoped test account for k1-ng-dev.']
  if (/^SETUP:|SETUP:|no .{0,60} found on k1-ng-dev|precondition/i.test(e) && !/^\s*BUG STILL REPRODUCES/.test(e))
    return ['Test data missing', 'amber', 'The environment lacks data or a precondition the test needs (see the SETUP message). Not a product failure: add the data on k1-ng-dev, or allow writes so the test can create it.']
  if (/blockedByQaGuard|blocked/i.test(e))
    return ['Blocked write', 'amber', 'The run was read-only, so a write it needed was blocked. Re-run with writes allowed.']
  if (/Timeout|waiting for|exceeded/i.test(e))
    return ['UI element not found in time', 'red', 'The screen did not show what the test waited for. Check the screenshot: either the feature is broken or the selector is wrong.']
  if (/net::|ECONN|socket hang up|5\d\d /.test(e))
    return ['Server / network error', 'red', 'The server failed or could not be reached.']
  return ['Assertion failed', 'red', 'The product answered differently from what the ticket expects; see the API responses and screenshot below.']
}
const sCls = (s) => s >= 500 ? 'text-red-600 font-bold' : s >= 400 && s !== 418 ? 'text-orange-600 font-bold' : s === 418 ? 'text-amber-600' : 'text-green-700'

function failureEvidence(run) {
  const res = run?.result || {}
  const steps = res.steps || []
  const tests = res.tests || []
  const failedSteps = steps.map((s, idx) => ({ ...s, idx })).filter(s => !s.ok)
  const calls = res.apiCalls || []
  const first = failedSteps[0]
  const err = first?.detail || first?.error || res.error || ''
  // the calls that prove it: those made in the failing step, else in the failing test, else the last few
  let proof = first ? calls.filter(c => c.step === first.name && (!first.test || c.test === first.test)) : []
  if (!proof.length && first?.test) proof = calls.filter(c => c.test === first.test).slice(-6)
  if (!proof.length) proof = calls.filter(c => c.s >= 400).slice(-6)
  if (!proof.length) proof = calls.slice(-4)
  const lines = (run?.log || '').split('\n')
  const at = lines.findIndex(l => /FAILED/.test(l))
  const logTail = at >= 0 ? lines.slice(Math.max(0, at - 10), at + 4).join('\n') : lines.slice(-14).join('\n')
  return { res, steps, tests, failedSteps, calls, first, err, proof, logTail, mode: scriptMode(run?.script), kind: failKind(err),
           uiSteps: steps.filter(s => s.url && !/sign-in/.test(s.url)).length, pages: res.pages || [] }
}

// ---- Bug reproduction (debugger method): fix state on k1-ng-dev + the verdict that combines it with the run
const FIX_TONE = (st = '') => st === 'deployed' ? 'green' : /not deployed|not merged|no fix/.test(st) ? 'red' : st === 'partly deployed' ? 'amber' : 'gray'
function reproVerdict(repro, runState, ev) {
  const st = repro?.context?.fix?.state || 'unknown'
  const sha = (repro?.context?.fix?.deployed_sha || '').slice(0, 9)
  if (runState === 'passed')
    return ['green', 'Fixed on k1-ng-dev', `The original reproduction no longer reproduces${st === 'deployed' ? ` on build ${sha}, which contains the fix` : ''}.`]
  if (!['failed', 'error'].includes(runState)) return null
  if (ev && ev.kind[0] === 'Script error') return ['amber', 'Test problem — not a verdict on the bug', 'The script itself broke before it could check the bug. Regenerate it.']
  if (ev && ['Sign-in / environment', 'Blocked write', 'Test data missing', 'Session revoked', 'Needs a second account',
             'Script sent an invalid request', 'Refused by a product rule'].includes(ev.kind[0])) return ['amber', 'Could not test', ev.kind[2]]
  if (st === 'no fix commit') return ['red', 'Still failing — and no fix commit found', 'No commit in the repo mentions this bug, so there is no traceable fix. Ask R&D which change fixed it before re-testing.']
  if (st.startsWith('not merged')) return ['red', 'Fix not merged — failure expected', `The fix exists only on a branch (${(repro.context.fix.commits.find(c => !c.on_deploy_branch)?.branches || []).join(', ') || 'unmerged'}), not on the deploy branch. It should not be in Inspection yet.`]
  if (st === 'merged, not deployed') return ['red', 'Fix not deployed — failure expected', `The fix is merged but not in the build on k1-ng-dev (${sha}). Re-test after the next deploy; moving it to Inspection was early.`]
  if (st === 'partly deployed') return ['amber', 'Only part of the fix is deployed', `Some fix commits are not in build ${sha}. Re-test after the next deploy.`]
  // Only the script's bug check may conclude the bug is back: its message starts with BUG STILL REPRODUCES (skill L-010).
  // Any other failure (a selector timeout, an expect without that prefix) is not evidence about the bug.
  if (ev && !/^\s*BUG STILL REPRODUCES/i.test(ev.first?.error || ev.err || ''))
    return ['amber', 'Inconclusive: the bug check itself did not fail',
      `The run failed at "${ev.first?.name || 'a step'}" with a message that is not the bug check (${ev.kind[0]}). Look at the evidence or click Explain failure before opening a bug.`]
  if (st === 'deployed') return ['red', 'BUG STILL REPRODUCES with the fix deployed', `Build ${sha} contains every fix commit and the reported scenario still fails. This is evidence to reopen the bug.`]
  if (repro?.context?.fix?.stale_clone) return ['red', 'Still failing — fix merged, deployment cannot be checked',
    `k1-ng-dev runs build ${sha}, which the hub's copy of the repo does not have (its newest commit: ${repro.context.fix.clone_head}). The GitLab token in Settings cannot fetch (it needs read_repository / Code: Download). Replace it, refresh the hub and regenerate.`]
  return ['red', 'Still failing', 'The deployment state of the fix is unknown (refresh the hub to read the build on k1-ng-dev).']
}

function ReproPanel({ repro }) {
  if (!repro) return null
  const t = repro.context?.ticket || {}
  const fx = repro.context?.fix || {}
  return (
    <section className="border border-indigo-200 dark:border-indigo-900 rounded p-2 space-y-1.5 bg-indigo-50/40 dark:bg-indigo-900/10">
      <p className="font-semibold flex flex-wrap items-center gap-2">Reproduction (debugger method)
        <Pill tone={FIX_TONE(fx.state)}>fix: {fx.state}</Pill>
        <Pill tone={repro.confidence >= 0.75 ? 'green' : repro.confidence >= 0.6 ? 'amber' : 'red'}>confidence {Math.round((repro.confidence || 0) * 100)}%</Pill>
        {repro.fix_layer && <Pill>fix in {repro.fix_layer}</Pill>}</p>
      <div className="grid md:grid-cols-2 gap-2">
        <div><p className="text-gray-500">Reported behaviour (bug)</p><p>{repro.bug_behaviour}</p></div>
        <div><p className="text-gray-500">Expected after the fix</p><p>{repro.expected_after_fix}</p></div>
      </div>
      {!!repro.repro_steps?.length && <div><p className="text-gray-500">Reproduction steps the test replays</p>
        <ol className="list-decimal ml-5 space-y-0.5">{repro.repro_steps.map((r, k) => <li key={k}>{r.step} <span className="text-gray-400">— source: {r.source}</span></li>)}</ol></div>}
      {repro.root_cause && <p><span className="text-gray-500">Root cause (from the fix diff): </span>{repro.root_cause}</p>}
      {!!repro.hypotheses?.length && <div><p className="text-amber-700 dark:text-amber-300">Unclear — hypotheses</p><ul className="list-disc ml-5">{repro.hypotheses.map((h, k) => <li key={k}>{h}</li>)}</ul></div>}
      {fx.stale_clone && <p className="text-red-700 dark:text-red-300 font-medium">⚠ The hub's repo copy is stale (newest commit {fx.clone_head}) and does not contain the build running on k1-ng-dev. Fix the GitLab token in Settings (read_repository / Code: Download), then refresh.</p>}
      <div><p className="text-gray-500">Fix commits ({(fx.commits || []).length}) · build on k1-ng-dev <code>{(fx.deployed_sha || '?').slice(0, 9)}</code> · branch {fx.ref}</p>
        {(fx.commits || []).length ? <ul className="space-y-0.5">{fx.commits.map(c => <li key={c.sha} className="font-mono text-[11px]">
          {c.url ? <a className="text-brand-600 underline" href={c.url} target="_blank" rel="noreferrer">{c.short}</a> : c.short} {c.date}
          <span className="font-sans"> {c.subject} </span>
          <Pill tone={c.on_deploy_branch ? 'green' : 'red'}>{c.on_deploy_branch ? 'merged' : `branch only${c.branches?.length ? `: ${c.branches[0]}` : ''}`}</Pill>{' '}
          <Pill tone={c.deployed ? 'green' : c.deployed === false ? 'red' : 'gray'}>{c.deployed ? 'deployed' : c.deployed === false ? 'not deployed' : 'deploy ?'}</Pill>
          {!!c.files?.length && <span className="font-sans text-gray-400" title={c.files.join('\n')}> · {c.files.length} file{c.files.length > 1 ? 's' : ''}</span>}</li>)}</ul>
          : <p className="text-red-600">No commit mentions this bug (or its old KNG key).</p>}</div>
      {!!fx.dev_tests?.length && <p><span className="text-gray-500">Developer tests added with the fix: </span><span className="font-mono text-[11px]">{fx.dev_tests.join(', ')}</span></p>}
      <p className="text-gray-500">Ticket evidence read: description, {t.comments?.length || 0} comment{t.comments?.length === 1 ? '' : 's'}, {t.attachments?.length || 0} attachment{t.attachments?.length === 1 ? '' : 's'}
        {(t.history || []).length > 0 && <> · status history: {t.history.slice(-4).map(h => `${h.to} (${h.date.slice(0, 10)})`).join(' → ')}</>}</p>
      {!!t.attachments?.length && <p className="flex flex-wrap gap-2">{t.attachments.map(a => <a key={a.url} className="text-brand-600 underline" href={`${t.url?.split('/browse/')[0]}/browse/${t.key}`} target="_blank" rel="noreferrer" title={`${a.mime} · ${a.date}`}>{a.name}</a>)}</p>}
    </section>)
}

// ---- What Playwright saw: every step of a run with its screenshot (passed runs too), big view on click
// ---- Auto-fix & conclude: the debugger loop run by the hub (diagnose → fix the script → run again → conclusion)
const CONCLUSION = {
  PASS: ['PASS', 'bg-green-600', 'The test passed on k1-ng-dev.'],
  NOT_REPRODUCED: ['NOT REPRODUCED: fixed', 'bg-green-600', 'The original bug no longer reproduces on the build.'],
  BUG_REPRODUCES: ['BUG REPRODUCES', 'bg-red-600', 'The reproduction reached the bug check and the product still behaves wrongly.'],
  FAIL: ['FAIL: product', 'bg-red-600', 'The product does not meet the checked behaviour.'],
  CANNOT_TEST: ['CANNOT TEST', 'bg-amber-600', 'A precondition cannot be met here, so nothing was proven either way.'],
  INCONCLUSIVE: ['INCONCLUSIVE', 'bg-gray-500', 'The loop could not reach a reliable answer.'],
}
const DECISION = { fix_script: ['script fixed', 'blue'], product_failure: ['product failure', 'red'], cannot_test: ['cannot test', 'amber'], inconclusive: ['inconclusive', 'gray'] }

function ReviewPanel({ rv }) {
  const [open, setOpen] = useState(false)
  const f = rv.findings || []
  return (
    <div className="mt-2 rounded border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-900/10 p-2 text-xs">
      <button className="flex items-center gap-1 font-medium text-indigo-800 dark:text-indigo-200" onClick={() => setOpen(o => !o)}>
        <Wrench className="h-3 w-3" />Deep review before the first run: {rv.error ? `skipped (${rv.error.slice(0, 120)})` : rv.changed ? `${f.length} correction${f.length !== 1 ? 's' : ''} made` : 'the script was already right'}
        {f.length > 0 && <span className="text-gray-500 font-normal">{open ? '· hide' : '· show'}</span>}</button>
      {open && f.length > 0 && <ul className="mt-1 space-y-1">{f.map((x, k) => (
        <li key={k}><b>{x.issue}</b> → {x.fix} <span className="text-gray-500">({x.source})</span></li>))}</ul>}
    </div>)
}

function AutoFixPanel({ af }) {
  const [open, setOpen] = useState({})
  const c = af.conclusion
  const [label, bg, meaning] = (c && CONCLUSION[c.result]) || []
  const running = ['queued', 'running'].includes(af.state)
  return (
    <div className="mx-2 mb-2 border-2 border-indigo-300 dark:border-indigo-700 rounded p-2 space-y-1.5 bg-indigo-50/40 dark:bg-indigo-900/10">
      <div className="flex flex-wrap items-center gap-2">
        <Wrench className="h-4 w-4 text-indigo-600" />
        <b className="flex-1">Auto-fix &amp; conclude <span className="font-normal text-gray-500">· debugger loop, up to {af.max} script fixes · started {ago(af.started_at)}</span></b>
        {running && <span className="flex items-center gap-1 text-indigo-700 dark:text-indigo-300"><Loader2 className="h-3.5 w-3.5 animate-spin" />{af.phase}</span>}
        {af.state === 'error' && <Pill tone="red">stopped: {af.error}</Pill>}
      </div>
      {c && (
        <div className={`rounded text-white p-2 ${bg}`}>
          <p className="text-base font-bold">{label} <span className="text-xs font-normal opacity-90">· {meaning}</span></p>
          <p className="text-sm">{c.reason}</p>
          {c.next_step && <p className="text-xs mt-0.5"><b>Next:</b> {c.next_step}</p>}
          <p className="text-[11px] opacity-90 mt-0.5">{c.attempts} script fix{c.attempts === 1 ? '' : 'es'} · final run #{c.run_id}</p>
        </div>)}
      {!!c?.evidence?.length && <ul className="list-disc ml-5 space-y-0.5">{c.evidence.map((e, k) => <li key={k}>{e}</li>)}</ul>}
      {!!af.attempts?.length && (
        <div className="space-y-1">
          <p className="font-medium text-gray-600 dark:text-slate-300">What the debugger did</p>
          {af.attempts.map(a => {
            const [dl, dt] = DECISION[a.decision] || [a.decision, 'gray']
            return (
              <div key={a.n} className="border rounded border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <b>Look {a.n}</b><span className="text-gray-500">run #{a.run_id}</span><Pill tone={dt}>{dl}</Pill>
                  <span className="text-gray-500">confidence {Math.round((a.confidence || 0) * 100)}%</span>
                  {a.lesson_id && <Pill tone="blue">lesson {a.lesson_id} proposed</Pill>}
                  <button className="text-brand-600 hover:underline ml-auto" onClick={() => setOpen(o => ({ ...o, [a.n]: !o[a.n] }))}>{open[a.n] ? 'less' : 'evidence'}</button>
                </div>
                <p>{a.summary}</p>
                {a.change && <p className="text-blue-700 dark:text-blue-300"><b>Changed in the script:</b> {a.change}</p>}
                {open[a.n] && <>
                  {a.root_cause && <p><span className="text-gray-500">Cause:</span> {a.root_cause}</p>}
                  <ul className="list-disc ml-5">{(a.evidence || []).map((e, k) => <li key={k}>{e}</li>)}</ul>
                </>}
              </div>)
          })}
        </div>)}
    </div>)
}

function RunGallery({ runId }) {
  const q = useQuery({ queryKey: ['ng-lab-run', runId], queryFn: () => get(`/lab/runs/${runId}`), enabled: !!runId, staleTime: 30000 })
  const [big, setBig] = useState(null)       // step index shown large
  const d = q.data
  if (!d) return <p className="text-gray-500 flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />loading the screens…</p>
  const steps = d.result?.steps || []
  const shotUrl = (n) => `${BASE_URL}/nextgen/lab/runs/${d.id}/shot/${n}`
  if (!steps.length) return <p className="text-gray-500">Run #{d.id} recorded no steps{d.result?.error ? ` — ${d.result.error}` : ''}.</p>
  const b = big != null ? steps[big] : null
  // 'api' = the harness pictured the step's API calls; 'stale' = an older run whose step only called api(),
  // so its screenshot is just the page left open in the browser, not evidence of the step
  const calls = d.result?.apiCalls || []
  const kindOf = (s, k) => s.kind === 'api' ? 'api' : s.kind ? 'ui'
    : (k > 0 && steps[k - 1].url === s.url && calls.some(c => c.step === s.name)) ? 'stale' : 'ui'
  const BADGE = { api: ['API calls', 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200'],
                  stale: ['not evidence', 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'] }
  return (
    <section className="space-y-1.5">
      <p className="font-semibold">Playwright screens — run #{d.id} <span className="font-normal text-gray-500">· {steps.filter(s => s.ok).length}/{steps.length} steps ok · Chromium on {d.env_url} · click a screen to enlarge</span></p>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {steps.map((s, k) => (
          <button key={k} onClick={() => setBig(k)} title={`${s.name}${s.error ? `\n${s.error}` : ''}`}
                  className={`shrink-0 w-44 text-left rounded border-2 ${big === k ? 'border-brand-500' : s.ok ? 'border-green-300 dark:border-green-800' : 'border-red-400'} bg-white dark:bg-slate-900`}>
            {s.shot ? <img src={shotUrl(s.shot)} alt={s.name} loading="lazy" className="w-full h-24 object-cover object-top rounded-t" />
                    : <div className="h-24 flex items-center justify-center text-gray-400">no screenshot</div>}
            <p className={`px-1 py-0.5 text-[10px] leading-tight line-clamp-2 ${s.ok ? '' : 'text-red-700 dark:text-red-300 font-medium'}`}>
              {BADGE[kindOf(s, k)] && <span className={`mr-1 px-1 rounded ${BADGE[kindOf(s, k)][1]}`}>{BADGE[kindOf(s, k)][0]}</span>}
              {s.ok ? '✓' : '✗'} {k + 1}. {s.name}</p>
          </button>))}
      </div>
      {b && (
        <div className="border rounded border-gray-200 dark:border-slate-700 p-2 space-y-1">
          <div className="flex items-center gap-2">
            <button className="btn-secondary text-[11px] px-2 py-0.5" disabled={big === 0} onClick={() => setBig(big - 1)}>‹ prev</button>
            <b className={`flex-1 ${b.ok ? '' : 'text-red-700 dark:text-red-300'}`}>{b.ok ? '✓' : '✗'} Step {big + 1}/{steps.length}: {b.name}</b>
            <span className="text-gray-400">{b.ms} ms</span>
            <button className="btn-secondary text-[11px] px-2 py-0.5" disabled={big === steps.length - 1} onClick={() => setBig(big + 1)}>next ›</button>
            <button onClick={() => setBig(null)}><X className="h-4 w-4" /></button>
          </div>
          {b.url && <p className="font-mono text-[11px] text-gray-500 break-all">{b.url}</p>}
          {b.error && <p className="text-red-700 dark:text-red-300">{b.error}</p>}
          {kindOf(b, big) === 'api' && <p className="text-blue-700 dark:text-blue-300">API-only step: the browser was not used, so this picture shows the API calls the step made and what the server answered.</p>}
          {kindOf(b, big) === 'stale' && <p className="text-amber-700 dark:text-amber-300">This step only called the API and never used the browser. The screenshot shows the page left open from an earlier step, so it is not evidence. The proof is in the API calls under "Show what it did &amp; the proof". New runs picture the calls instead.</p>}
          {b.shot ? <a href={shotUrl(b.shot)} target="_blank" rel="noreferrer"><img src={shotUrl(b.shot)} alt={b.name} className="w-full max-w-5xl rounded border border-gray-300 dark:border-slate-600" /></a>
                  : <p className="text-gray-500">No screenshot for this step.</p>}
        </div>)}
    </section>)
}

function ApiCallRow({ c, hot }) {
  const [o, setO] = useState(false)
  return (
    <div className={`border-b last:border-0 border-gray-100 dark:border-slate-800 ${hot ? 'bg-red-50/60 dark:bg-red-900/10' : ''}`}>
      <button className="w-full text-left flex items-center gap-2 px-2 py-1 font-mono text-[11px]" onClick={() => setO(!o)}>
        <ChevronRight className={`h-3 w-3 shrink-0 transition-transform ${o ? 'rotate-90' : ''}`} />
        <span className="w-12 shrink-0">{c.m}</span><span className="flex-1 truncate" title={c.p}>{c.p}</span>
        <span className={sCls(c.s)}>{c.blocked ? 'blocked' : c.s}</span><span className="text-gray-400 w-14 text-right">{c.ms}ms</span>
      </button>
      {o && <div className="px-6 pb-2 space-y-1 text-[11px]">
        {c.step && <p className="text-gray-500">in step “{c.step}”</p>}
        {c.req && <div><span className="text-gray-500">request body</span><pre className="bg-slate-950 text-slate-200 rounded p-1.5 overflow-auto max-h-32 whitespace-pre-wrap break-all">{c.req}</pre></div>}
        <div><span className="text-gray-500">response</span><pre className="bg-slate-950 text-slate-200 rounded p-1.5 overflow-auto max-h-48 whitespace-pre-wrap break-all">{c.res || '(empty)'}</pre></div>
      </div>}
    </div>)
}

function FailureEvidence({ runId, item, defaultOpen = false, toLab, onRunWithWrites }) {
  const q = useQuery({ queryKey: ['ng-lab-run', runId], queryFn: () => get(`/lab/runs/${runId}`), enabled: !!runId, staleTime: 30000 })
  const [open, setOpen] = useState(defaultOpen)
  const d = q.data
  if (!d) return <div className="px-8 pb-2 text-gray-500 flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />loading the failure evidence…</div>
  const ev = failureEvidence(d)
  const m = ev.mode
  const [kLabel, kTone, kHelp] = ev.kind
  const shot = ev.first?.shot
  const newRun = 'apiCalls' in ev.res
  return (
    <div className="mx-3 mb-2 border border-red-200 dark:border-red-900 rounded bg-white dark:bg-slate-900 text-xs">
      {/* summary: always visible */}
      <div className="p-2 space-y-1.5">
        {item?.repro && (() => { const v = reproVerdict(item.repro, item.run_state, ev); return v && (
          <div className={`rounded px-2 py-1 ${v[0] === 'red' ? 'bg-red-100 dark:bg-red-900/30' : v[0] === 'green' ? 'bg-green-100 dark:bg-green-900/30' : 'bg-amber-100 dark:bg-amber-900/30'}`}>
            <b>Verdict: {v[1]}</b> — {v[2]}</div>) })()}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-semibold">Why it failed:</span><Pill tone={kTone}>{kLabel}</Pill>
          <span className="text-gray-400">|</span>
          <span title="Every Lab run drives a real Chromium browser through Playwright">Playwright <b className="text-green-700">yes</b></span>
          <span>· browser UI <b>{m.uiLabel}</b>{m.opens.length ? ` (${m.opens.length} page${m.opens.length > 1 ? 's' : ''}, ${m.actions} click/type)` : ''}</span>
          <span>· API <b>{m.apiAny ? `yes${newRun ? ` (${ev.calls.length} call${ev.calls.length === 1 ? '' : 's'}, ${ev.calls.filter(c => c.s >= 400 && !c.blocked).length} ≥400)` : ''}` : 'no'}</b></span>
          {m.mocks && <span>· <b>mocked responses</b></span>}
          <span>· {ev.steps.filter(s => s.ok).length}/{ev.steps.length} steps ok{ev.tests.length ? `, ${ev.tests.filter(t => t.ok).length}/${ev.tests.length} checks ok` : ''}</span>
        </div>
        {ev.first
          ? <p className="text-red-700 dark:text-red-300">✗ Failed at <b>“{ev.first.name}”</b>{ev.first.test ? ` (check ${ev.first.test})` : ''}: {ev.first.error}</p>
          : <p className="text-red-700 dark:text-red-300">✗ {ev.res.error || 'The run failed outside a step'}</p>}
        <p className="text-gray-500">{kHelp}</p>
        {kLabel === 'Blocked write' && onRunWithWrites && (
          <div className="flex flex-wrap items-center gap-2">
            <button className="text-[11px] px-2 py-0.5 rounded text-white bg-amber-600 hover:bg-amber-700 flex items-center gap-1"
                    onClick={() => window.confirm(`Run "${item?.title || 'this test'}" again WITH writes on k1-ng-dev?\n\n`
                      + `Writes it will send (blocked last time):\n${(ev.res.blockedWrites || []).slice(0, 6).map(w => '• ' + w.slice(0, 140)).join('\n') || '• (see the proof)'}\n\n`
                      + `Data it creates is named QA-HUB … and deleted in its Cleanup step. Only this test runs with writes; the rest of the plan stays read-only.`) && onRunWithWrites()}>
              <Play className="h-3 w-3" />Run again with writes allowed</button>
            <span className="text-gray-500">only this test · the plan stays read-only</span>
          </div>)}
        <button className="text-brand-600 hover:underline flex items-center gap-1" onClick={() => setOpen(!open)}>
          <ChevronRight className={`h-3 w-3 transition-transform ${open ? 'rotate-90' : ''}`} />{open ? 'Hide' : 'Show'} what it did & the proof</button>
      </div>
      {open && <div className="border-t border-red-100 dark:border-red-900/50 p-2 space-y-3">
        <ReproPanel repro={item?.repro} />
        {/* 1. what the test tried */}
        <section>
          <p className="font-semibold mb-0.5">1 · What the test tried</p>
          {item?.explanation && <p className="text-gray-600 dark:text-slate-300 mb-1">{item.explanation}</p>}
          <ul className="space-y-0.5 ml-1">
            {m.login && <li>• Signed in through the real sign-in page (Playwright, Chromium)</li>}
            {m.opens.length > 0 && <li>• Opened in the browser: {m.opens.map(o => <code key={o} className="mr-1">{o}</code>)}</li>}
            {m.actions > 0 && <li>• {m.actions} UI action{m.actions > 1 ? 's' : ''} in the script (click / fill / press)</li>}
            {m.uiChecks > 0 && <li>• {m.uiChecks} on-screen check{m.uiChecks > 1 ? 's' : ''} (element visible / text shown)</li>}
            {m.apiUses.length > 0 && <li>• Called the API directly: {m.apiUses.slice(0, 10).map(o => <code key={o} className="mr-1">{o}</code>)}{m.apiUses.length > 10 ? '…' : ''}</li>}
            {!m.opens.length && !m.actions && m.apiAny && <li className="text-amber-700 dark:text-amber-300">• No UI was exercised beyond sign-in: this is an API-level test, so the screenshots only show the page it was left on.</li>}
          </ul>
        </section>
        {/* 2. the checks */}
        {ev.tests.length > 0 && <section>
          <p className="font-semibold mb-0.5">2 · Checks</p>
          <ul className="space-y-0.5">{ev.tests.map(t => <li key={t.id} className={t.ok ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-300'}>
            {t.ok ? '✓' : '✗'} <b>{t.id}</b> {t.title} <span className="text-gray-400">{Math.round((t.ms || 0) / 100) / 10}s</span>{t.error ? <span> — {t.error}</span> : ''}</li>)}</ul>
        </section>}
        {/* 3. proof */}
        <section>
          <p className="font-semibold mb-1">{ev.tests.length ? 3 : 2} · Proof</p>
          <div className="flex flex-wrap gap-3">
            {shot && <a href={`${BASE_URL}/nextgen/lab/runs/${d.id}/shot/${shot}`} target="_blank" rel="noreferrer" className="shrink-0">
              <img src={`${BASE_URL}/nextgen/lab/runs/${d.id}/shot/${shot}`} alt="screen at failure" className="w-72 rounded border border-red-300" />
              <span className="text-[10px] text-gray-500">screen at the moment it failed{ev.first?.url ? ` · ${ev.first.url.replace(/^https?:\/\/[^/]+/, '')}` : ''}</span></a>}
            <div className="flex-1 min-w-[18rem] space-y-2">
              {ev.first?.detail && ev.first.detail !== ev.first.error &&
                <div><span className="text-gray-500">full error</span><pre className="bg-slate-950 text-red-200 rounded p-1.5 overflow-auto max-h-40 whitespace-pre-wrap text-[11px]">{ev.first.detail}</pre></div>}
              {newRun
                ? ev.proof.length > 0 && <div><span className="text-gray-500">API calls {ev.first && ev.proof.some(c => c.step === ev.first.name) ? `in the failing step` : 'around the failure'} (click for request / response)</span>
                    <div className="border rounded border-gray-200 dark:border-slate-700 mt-0.5">{ev.proof.map((c, k) => <ApiCallRow key={k} c={c} hot={c.s >= 400 && !c.blocked} />)}</div></div>
                : <p className="text-gray-500 italic">This run is older than API-call recording; run it again to capture request/response proof.</p>}
              {!!(ev.res.sessionEvents || []).length && <div className="border border-amber-300 rounded p-1.5 bg-amber-50 dark:bg-amber-900/20">
                <span className="font-medium text-amber-800 dark:text-amber-300">The QA account was signed out {ev.res.sessionEvents.length}× during this run (another sign-in as the same account); the test signed in again and went on</span>
                <ul className="font-mono text-[11px]">{ev.res.sessionEvents.map((x, k) => <li key={k}>{x.at.slice(11, 19)} · {x.reason} · {x.where}{x.step ? ` · step “${x.step}”` : ''}</li>)}</ul></div>}
              {!!(ev.res.failedRequests || []).length && <div><span className="text-gray-500">failed API calls seen in the browser</span>
                <ul className="font-mono text-[11px] text-orange-700">{[...new Set(ev.res.failedRequests)].slice(0, 8).map(r => <li key={r}>{r}</li>)}</ul></div>}
              {!!(ev.res.blockedWrites || []).length && <div><span className="text-gray-500">writes blocked by read-only mode</span>
                <ul className="font-mono text-[11px] text-amber-700">{ev.res.blockedWrites.slice(0, 6).map((r, k) => <li key={k}>{r}</li>)}</ul></div>}
              {!!(ev.res.console || []).length && <div><span className="text-gray-500">browser console errors</span>
                <ul className="font-mono text-[11px] text-red-700">{[...new Set(ev.res.console)].slice(0, 5).map(r => <li key={r} className="truncate" title={r}>{r}</li>)}</ul></div>}
            </div>
          </div>
          {ev.calls.length > ev.proof.length && <details className="mt-2"><summary className="cursor-pointer text-gray-500">all {ev.calls.length} API calls of the run</summary>
            <div className="border rounded border-gray-200 dark:border-slate-700 mt-1 max-h-80 overflow-auto">{ev.calls.map((c, k) => <ApiCallRow key={k} c={c} hot={c.s >= 400 && !c.blocked} />)}</div></details>}
          {ev.pages.length > 0 && <details className="mt-1"><summary className="cursor-pointer text-gray-500">pages the browser visited ({ev.pages.length})</summary>
            <ol className="list-decimal ml-5 font-mono text-[11px]">{ev.pages.map((p, k) => <li key={k}>{p.url}{p.step ? <span className="font-sans text-gray-400"> — {p.step}</span> : ''}</li>)}</ol></details>}
          {ev.first?.outline && <details className="mt-1"><summary className="cursor-pointer text-gray-500">what was on the screen at failure (accessibility outline)</summary>
            <pre className="bg-gray-100 dark:bg-slate-800 rounded p-1.5 overflow-auto max-h-60 text-[11px] whitespace-pre-wrap">{ev.first.outline}</pre></details>}
          {ev.logTail && <details className="mt-1"><summary className="cursor-pointer text-gray-500">run log around the failure</summary>
            <pre className="bg-slate-950 text-slate-200 rounded p-1.5 overflow-auto max-h-60 text-[11px]">{ev.logTail}</pre></details>}
          {ev.steps.length > 1 && <details className="mt-1"><summary className="cursor-pointer text-gray-500">step timeline ({ev.steps.length})</summary>
            <ol className="ml-1 space-y-0.5">{ev.steps.map((s, k) => <li key={k} className={s.ok ? '' : 'text-red-700 dark:text-red-300 font-medium'}>
              {s.ok ? '✓' : '✗'} {s.name} <span className="text-gray-400">{s.ms}ms</span>
              {s.shot && <a className="text-brand-600 ml-1" href={`${BASE_URL}/nextgen/lab/runs/${d.id}/shot/${s.shot}`} target="_blank" rel="noreferrer">screenshot</a>}</li>)}</ol></details>}
        </section>
        <RunGallery runId={d.id} />
        {toLab !== undefined && <FailureExplanation run={d} onApplyScript={(s) => toLab?.({ name: d.name, script: s, issue_key: d.issue_key || '' })} />}
      </div>}
    </div>)
}

function MoveTicketModal({ runId, jiraBase, onMoved, onClose, approve }) {
  const q = useQuery({ queryKey: ['ng-lab-run', runId], queryFn: () => get(`/lab/runs/${runId}`) })
  const d = q.data
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-2xl h-full overflow-auto bg-gray-50 dark:bg-slate-900 p-4 space-y-3 shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-green-600" />
          <h2 className="font-semibold flex-1">{approve ? `Approve ${d?.issue_key || 'the ticket'} despite the failure` : `Passed — move ${d?.issue_key || 'the ticket'} in Jira`}</h2>
          <button onClick={onClose}><X className="h-5 w-5" /></button></div>
        {!d ? <Loader2 className="h-5 w-5 animate-spin" /> : <>
          <p className="text-xs text-gray-600 dark:text-slate-300">Run #{d.id} · {d.name} — <b>{d.status}</b>, {(d.result?.steps || []).filter(s => s.ok).length}/{(d.result?.steps || []).length} steps passed.</p>
          {approve && (d.result?.steps || []).filter(s => !s.ok).map((s, k) => <p key={k} className="text-xs text-red-700 dark:text-red-300">✗ <b>{s.name}</b> — {s.error}</p>)}
          <TicketStatusPanel run={d} jiraBase={jiraBase} onMoved={onMoved} approve={approve} />
        </>}
      </div>
    </div>
  )
}

function BugModal({ runId, item, jiraBase, toLab, onClose }) {
  const q = useQuery({ queryKey: ['ng-lab-run', runId], queryFn: () => get(`/lab/runs/${runId}`) })
  const d = q.data
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-3xl h-full overflow-auto bg-gray-50 dark:bg-slate-900 p-4 space-y-3 shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2"><Bug className="h-5 w-5 text-red-500" /><h2 className="font-semibold flex-1">Open a bug — run #{runId}{d ? ` · ${d.name}` : ''}</h2>
          <button onClick={onClose}><X className="h-5 w-5" /></button></div>
        {!d ? <Loader2 className="h-5 w-5 animate-spin" /> : <>
          <div className="-mx-3"><FailureEvidence runId={runId} item={item} defaultOpen /></div>
          <FailureExplanation run={d} onApplyScript={(s) => toLab?.({ name: d.name, script: s, issue_key: d.issue_key || '' })} />
          <FileBugPanel run={d} jiraBase={jiraBase} repro={item?.repro} />
        </>}
      </div>
    </div>
  )
}

function EpicQaSlack({ p, epic, passed, failed, runnable, notReady, jiraBase }) {
  const chans = useQuery({ queryKey: ['ng-slack-channels'], queryFn: () => get('/slack/channels'), staleTime: 600000 })
  const [channel, setChannel] = useState(() => localStorage.getItem('ng-epicqa-slack') || localStorage.getItem('ng-lab-slack-channel') || '')
  useEffect(() => { if (channel) localStorage.setItem('ng-epicqa-slack', channel) }, [channel])
  const send = useMutation({ mutationFn: (text) => post('/slack/send', { channel_id: channel, text }) })
  const bugs = p.items.filter(i => i.bug).map(i => i.bug)
  const text = [
    `${failed.length ? ':x:' : passed === runnable.length && runnable.length ? ':white_check_mark:' : ':hourglass:'} *Epic QA — ${epic.key}* ${epic.summary}`,
    `Tested on k1-ng-dev (${p.provider}, plan #${p.id}): *${passed}/${runnable.length} passed*${failed.length ? `, ${failed.length} failed` : ''}.`,
    `Generated: ${p.items.filter(i => i.kind === 'generated').length} · From code: ${p.items.filter(i => i.kind === 'from_code').length}`,
    ...failed.slice(0, 6).map(i => `• ✗ ${i.title}${i.bug ? ` → ${i.bug.key}` : ''}`),
    ...(bugs.length ? [`New bugs: ${bugs.map(b => b.key).join(', ')}`] : []),
    ...(notReady.length ? [`Not ready yet (still with dev): ${notReady.map(b => b.key).join(', ')}`] : []),
    `${jiraBase}/browse/${epic.key}`,
  ].join('\n')
  return (
    <Card>
      <StepHead n={5} title="Bugs & Slack" done={send.isSuccess} active={!!failed.length}>
        {bugs.length > 0 && <Pill tone="red">{bugs.length} bug{bugs.length > 1 ? 's' : ''} filed</Pill>}
      </StepHead>
      <p className="text-xs text-gray-600 dark:text-slate-300 mb-2">
        {failed.length ? <>Each failed test has an <b>Open bug</b> button: it shows the failure and screenshot, can ask the AI why it failed, files a K1NG bug linked to the ticket and announces it in Slack.</>
          : 'No failures to file.'}</p>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span>Post the epic result to</span>
        <select className={sel2} value={channel} onChange={e => setChannel(e.target.value)}>
          <option value="">— Slack channel —</option>
          {(chans.data?.channels || []).map(c => <option key={c.id} value={c.id}>#{c.name}</option>)}
        </select>
        <button className="btn-secondary text-xs flex items-center gap-1" disabled={!channel || send.isPending}
                onClick={() => window.confirm(`Post the Epic QA result of ${epic.key} to Slack?`) && send.mutate(text)}>
          {send.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Post to Slack</button>
        {send.isSuccess && <Pill tone="green">posted</Pill>}
      </div>
      <pre className="bg-gray-50 dark:bg-slate-900 rounded p-2 mt-2 whitespace-pre-wrap text-[11px] text-gray-700 dark:text-slate-300">{text}</pre>
      <ErrorBox error={send.error} />
    </Card>
  )
}

function EpicClosePanel({ epic, allPassed, busy, failed, notRun, notReady, plan, jiraBase, onMoved }) {
  const qc = useQueryClient()
  const st = useQuery({ queryKey: ['ng-jira-status', epic.key], queryFn: () => get(`/jira/issue/${epic.key}/status`) })
  const chans = useQuery({ queryKey: ['ng-slack-channels'], queryFn: () => get('/slack/channels'), staleTime: 600000 })
  const opts = useMemo(() => statusOptions(st.data?.transitions || []), [st.data])
  const suggested = opts.find(o => /^done$/i.test(o.label)) || null
  const [val, setVal] = useState('')
  useEffect(() => { if (!val && suggested) setVal(suggested.value) }, [suggested?.value]) // eslint-disable-line react-hooks/exhaustive-deps
  const [comment, setComment] = useState(true)
  const [toSlack, setToSlack] = useState(true)
  const [channel, setChannel] = useState(() => localStorage.getItem('ng-epicqa-slack') || '')
  const [reason, setReason] = useState('')
  const chosen = opts.find(o => o.value === val)
  const ready = allPassed && !notReady.length
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`
  const blockers = [
    ...(busy ? ['tests are still running'] : []),
    ...(failed ? [`${plural(failed, 'test')} failed`] : []),
    ...(notRun ? [`${plural(notRun, 'test')} not run`] : []),
    ...(notReady.length ? [`${plural(notReady.length, 'item')} still with dev (${notReady.map(b => b.key).join(', ')})`] : []),
  ]
  // closing the epic although something is not green: QA's decision, with a reason (Jira comment + Slack)
  const override = !ready && !!chosen && FORWARD.includes(chosen.label.toLowerCase())
  const needReason = override && !reason.trim()
  const before = st.data?.status || epic.status
  const passedN = plan.items.filter(i => i.run_state === 'passed').length
  const runN = plan.items.filter(i => i.kind !== 'repo_only').length
  const move = useMutation({
    mutationFn: async () => {
      const cm = `QA Hub — Epic QA plan #${plan.id} (${plan.provider}) on k1-ng-dev: ${passedN}/${runN} tests passed.`
        + (blockers.length ? `\nOpen points: ${blockers.join('; ')}.` : '')
        + (override ? `\nApproved by QA despite the open points. Reason: ${reason.trim()}` : reason.trim() ? `\n${reason.trim()}` : '')
        + `\nStatus: ${before} → ${chosen.label}.`
      const r = await applyStatus(epic.key, chosen, comment ? cm : '')
      if (!(toSlack && channel)) return r
      return { ...r, ...(await trySlack(channel, [
        `${ready ? ':white_check_mark:' : ':large_yellow_circle:'} *Epic ${epic.key}* ${epic.summary}`,
        `Jira status: ${before} → *${r.status}* after Epic QA plan #${plan.id} (${passedN}/${runN} tests passed)`,
        ...(blockers.length ? [`Open points: ${blockers.join('; ')}`] : ['All tests passed.']),
        ...(override ? [`*Approved by QA despite the open points.* Reason: ${reason.trim()}`] : reason.trim() ? [reason.trim()] : []),
        `${jiraBase}/browse/${epic.key}`].join('\n'))) }
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ng-jira-status', epic.key] }); onMoved?.() },
  })
  const confirm = () => chosen && !needReason && window.confirm(`${override ? `APPROVE the epic ${epic.key} with open points:\n${blockers.join('\n')}\n\n` : ''}`
    + `Change the EPIC ${epic.key} in Jira: ${before} → ${chosen.label}${chosen.multi ? ` (step by step: ${chosen.via})` : ''}?`
    + (comment ? '\nA comment with the result is added.' : '') + (toSlack && channel ? '\nThen posted to Slack.' : '')) && move.mutate()
  return (
    <div className={`card p-4 border-2 ${ready ? 'border-green-400 dark:border-green-700' : 'border-gray-200 dark:border-slate-700'}`}>
      <StepHead n={6} title={<>Move the epic in Jira — <JiraLink k={epic.key} base={jiraBase} /></>} done={move.isSuccess} active={ready}>
        {st.data && <Pill tone={catTone(st.data.status_cat)}>{st.data.status}</Pill>}
      </StepHead>
      {ready ? <p className="text-sm text-green-700 dark:text-green-400 flex items-center gap-1 mb-2"><CheckCircle2 className="h-4 w-4" />Everything passed, including the epic’s bugs — the epic can be closed.</p>
        : <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1 mb-2"><AlertTriangle className="h-3.5 w-3.5" />Open points: {blockers.join(' · ') || 'run the tests first'}. You can still close it as QA's decision — with a reason.</p>}
      <ErrorBox error={st.error || move.error} />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span>Move to</span>
        <select className={sel2} value={val} onChange={e => setVal(e.target.value)}>
          <option value="">— choose a status —</option>
          {opts.map(o => <option key={o.value} value={o.value}>{o.label}{o.multi ? ` (via ${o.via})` : ''}{suggested && suggested.value === o.value ? '  (suggested)' : ''}</option>)}
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={comment} onChange={e => setComment(e.target.checked)} />add the result as a Jira comment</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={toSlack} onChange={e => setToSlack(e.target.checked)} />post to</label>
        <select className={sel2} value={channel} onChange={e => setChannel(e.target.value)}>
          <option value="">— Slack channel —</option>
          {(chans.data?.channels || []).map(c => <option key={c.id} value={c.id}>#{c.name}</option>)}
        </select>
      </div>
      <input className={`${sel2} w-full mt-2 ${needReason ? '!border-amber-500' : ''}`} value={reason} onChange={e => setReason(e.target.value)}
             placeholder={override ? 'Reason for closing despite the open points (required — e.g. "failures are known script issues, approved by QA")' : 'Optional note for the Jira comment and Slack'} />
      <div className="flex flex-wrap items-center gap-2 mt-2">
        <button className={`text-xs flex items-center gap-1 px-3 py-1.5 rounded text-white ${override ? 'bg-amber-600 hover:bg-amber-700' : 'bg-green-600 hover:bg-green-700'} disabled:opacity-50`}
                disabled={!chosen || needReason || move.isPending || (toSlack && !channel)} onClick={confirm}>
          {move.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}{override ? 'Approve & move the epic' : 'Change epic status'}</button>
        {move.isSuccess && <Pill tone="green">moved to {move.data?.status}{move.data?.path?.length > 1 ? ` (${move.data.path.join(' → ')})` : ''}{move.data?.slack ? ' · posted to Slack' : ''}</Pill>}
        {needReason && <span className="text-amber-700">write the reason to enable the button</span>}
      </div>
      {move.isSuccess && <div className="text-xs mt-1"><SlackWarn err={move.data?.slackErr} /></div>}
      {!opts.length && st.data && <p className="text-xs text-gray-500 mt-1">Jira offers no transitions for you on this epic.</p>}
    </div>
  )
}

// ---------------------------------------------------------------- Debugger skill: the method + lessons learned
const LESSON_TONE = { session: 'red', build: 'purple', contract: 'blue', data: 'amber', permissions: 'amber', harness: 'gray',
                      'repro-logic': 'green', evidence: 'blue', repo: 'purple' }

function LessonCard({ l, onStatus, onDelete, busy }) {
  return (
    <div className={`border rounded p-2 space-y-0.5 ${l.status === 'proposed' ? 'border-blue-300 dark:border-blue-700 bg-blue-50/50 dark:bg-blue-900/10' : l.status === 'rejected' ? 'opacity-60 border-gray-200 dark:border-slate-700' : 'border-gray-200 dark:border-slate-700'}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-[11px] text-gray-500">{l.id}</span>
        <Pill tone={LESSON_TONE[l.category] || 'gray'}>{l.category}</Pill>
        <b className="flex-1">{l.title}</b>
        {l.origin !== 'repo' && <Pill tone={l.status === 'accepted' ? 'green' : l.status === 'proposed' ? 'blue' : 'gray'}>{l.status}{l.origin === 'explain' ? ' · from Explain failure' : ' · added by hand'}</Pill>}
        {l.origin !== 'repo' && l.status !== 'accepted' && <button className="btn-primary text-[11px] px-2 py-0.5" disabled={busy} onClick={() => onStatus(l.id, 'accepted')}>Accept</button>}
        {l.origin !== 'repo' && l.status === 'proposed' && <button className="btn-secondary text-[11px] px-2 py-0.5" disabled={busy} onClick={() => onStatus(l.id, 'rejected')}>Reject</button>}
        {l.origin !== 'repo' && l.status === 'accepted' && <button className="btn-secondary text-[11px] px-2 py-0.5" disabled={busy} onClick={() => onStatus(l.id, 'proposed')}>Un-accept</button>}
        {l.origin !== 'repo' && <button title="Delete" disabled={busy} onClick={() => window.confirm(`Delete lesson ${l.id}?`) && onDelete(l.id)}><Trash2 className="h-3.5 w-3.5 text-gray-400 hover:text-red-500" /></button>}
      </div>
      {l.symptom && <p><span className="text-gray-500">Symptom:</span> {l.symptom}</p>}
      {l.cause && <p><span className="text-gray-500">Cause:</span> {l.cause}</p>}
      <p><span className="text-gray-500">Rule:</span> <b className="font-medium">{l.rule}</b></p>
      {l.source && <p className="text-gray-500">Source: {l.source}</p>}
    </div>)
}

function DebuggerSkill() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['ng-skill'], queryFn: () => get('/debugger-skill') })
  const [cat, setCat] = useState('')
  const [text, setText] = useState('')
  const [showBody, setShowBody] = useState(false)
  const [form, setForm] = useState(null)
  const [exported, setExported] = useState(null)
  const done = () => qc.invalidateQueries({ queryKey: ['ng-skill'] })
  const status = useMutation({ mutationFn: ({ id, s }) => api.patch(`/debugger-skill/lessons/${id}`, { status: s }).then(r => r.data), onSuccess: done })
  const del = useMutation({ mutationFn: (id) => api.delete(`/debugger-skill/lessons/${id}`).then(r => r.data), onSuccess: done })
  const add = useMutation({ mutationFn: (b) => post('/debugger-skill/lessons', b), onSuccess: () => { setForm(null); done() } })
  const exp = useMutation({ mutationFn: () => get('/debugger-skill/export'), onSuccess: setExported })
  const d = q.data
  if (q.isLoading) return <p className="text-gray-500 flex items-center gap-1"><Loader2 className="h-4 w-4 animate-spin" />loading the skill…</p>
  if (!d) return <ErrorBox error={q.error} />
  const busy = status.isPending || del.isPending
  const proposed = d.runtime_lessons.filter(l => l.status === 'proposed')
  const all = [...d.repo_lessons, ...d.runtime_lessons.filter(l => l.status !== 'proposed')]
  const t = text.trim().toLowerCase()
  const shown = all.filter(l => (!cat || l.category === cat) && (!t || JSON.stringify(l).toLowerCase().includes(t)))
  const onStatus = (id, s) => status.mutate({ id, s })
  return (
    <div className="space-y-4 text-xs">
      <Card title={`Skill: nextgen-debugger v${d.version}`} icon={Bug}
            right={<div className="flex gap-2">
              <a className="btn-secondary text-xs" href={`${BASE_URL}/nextgen/debugger-skill/prompt`} target="_blank" rel="noreferrer">What the AI gets</a>
              <button className="btn-secondary text-xs" disabled={exp.isPending} onClick={() => exp.mutate()}>Export accepted lessons</button>
            </div>}>
        <p className="text-sm">{d.description}</p>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 mt-3">
          <Stat label="Lessons in the repo" value={d.counts.repo} sub="LESSONS.md" />
          <Stat label="Learned here, accepted" value={d.counts.accepted} sub="in every prompt" />
          <Stat label="Waiting for you" value={d.counts.proposed} tone={d.counts.proposed ? 'warn' : undefined} sub="from Explain failure" />
          <Stat label="Rejected" value={d.counts.rejected} />
          <Stat label="Prompt size" value={`${Math.round(d.prompt_chars / 1000)}k`} sub="characters" />
        </div>
        <p className="text-gray-500 mt-2">Used by: Epic QA bug reproduction and ported tests, Playwright Lab scripts, Explain failure, and Version Validation (NextGen).
          Explain failure proposes a lesson whenever a failure was the test's, the data's or the environment's fault. Accepted lessons go into every prompt at once.
          Export them to fold them into the repo's LESSONS.md.</p>
        <button className="text-brand-600 hover:underline mt-1 flex items-center gap-1" onClick={() => setShowBody(!showBody)}>
          {showBody ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}The method (SKILL.md)</button>
        {showBody && <pre className="whitespace-pre-wrap bg-gray-50 dark:bg-slate-900 rounded p-3 mt-1 border border-gray-200 dark:border-slate-700 max-h-[32rem] overflow-auto">{d.body}</pre>}
        {exported != null && (
          <div className="mt-2 space-y-1">
            <div className="flex items-center gap-2"><b className="flex-1">Accepted runtime lessons in LESSONS.md format</b>
              <button className="btn-secondary text-[11px] px-2 py-0.5" onClick={() => navigator.clipboard.writeText(exported)}><Copy className="inline h-3 w-3 mr-1" />Copy</button>
              <button onClick={() => setExported(null)}><X className="h-4 w-4" /></button></div>
            <pre className="whitespace-pre-wrap bg-gray-50 dark:bg-slate-900 rounded p-2 border border-gray-200 dark:border-slate-700 max-h-80 overflow-auto">{exported}</pre>
          </div>)}
      </Card>

      {!!proposed.length && (
        <Card title={`Proposed lessons (${proposed.length})`} icon={Sparkles}>
          <p className="text-gray-500 mb-2">Explain failure found these. Accept a lesson to teach it to every future generation and diagnosis; reject it if it is wrong or too specific.</p>
          <div className="space-y-2">{proposed.map(l => <LessonCard key={l.id} l={l} busy={busy} onStatus={onStatus} onDelete={id => del.mutate(id)} />)}</div>
        </Card>)}
      <ErrorBox error={status.error || del.error} />

      <Card title={`Lessons (${shown.length}/${all.length})`} icon={BookOpen}
            right={<button className="btn-primary text-xs flex items-center gap-1" onClick={() => setForm(form ? null : { category: 'repro-logic', title: '', symptom: '', cause: '', rule: '', source: '' })}><Plus className="h-3 w-3" />Add a lesson</button>}>
        {form && (
          <div className="border rounded p-2 mb-3 space-y-1.5 border-brand-300 dark:border-brand-700">
            <div className="flex gap-2">
              <select className="input text-xs w-40" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                {d.categories.map(c => <option key={c}>{c}</option>)}</select>
              <input className="input text-xs flex-1" placeholder="Title: the failure in one line" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
            </div>
            {['symptom', 'cause', 'rule', 'source'].map(k => (
              <textarea key={k} rows={k === 'source' ? 1 : 2} className="input text-xs w-full" placeholder={{ symptom: 'Symptom: what the run showed', cause: 'Cause: why it really happened', rule: 'Rule: what the debugger must do next time (required)', source: 'Source: ticket / run' }[k]}
                        value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} />))}
            <div className="flex gap-2">
              <button className="btn-primary text-xs" disabled={add.isPending || !form.title.trim() || !form.rule.trim()} onClick={() => add.mutate(form)}>Save (accepted)</button>
              <button className="btn-secondary text-xs" onClick={() => setForm(null)}>Cancel</button>
            </div>
            <ErrorBox error={add.error} />
          </div>)}
        <div className="flex flex-wrap gap-2 mb-2">
          <input className="input text-xs w-64" placeholder="Search lessons…" value={text} onChange={e => setText(e.target.value)} />
          <button className={`text-[11px] px-2 py-0.5 rounded ${!cat ? 'bg-brand-600 text-white' : 'btn-secondary'}`} onClick={() => setCat('')}>all</button>
          {d.categories.map(c => <button key={c} className={`text-[11px] px-2 py-0.5 rounded ${cat === c ? 'bg-brand-600 text-white' : 'btn-secondary'}`} onClick={() => setCat(c)}>{c}</button>)}
        </div>
        <div className="space-y-2">{shown.map(l => <LessonCard key={l.id} l={l} busy={busy} onStatus={onStatus} onDelete={id => del.mutate(id)} />)}</div>
      </Card>
    </div>)
}

function GeneratedTests({ jiraBase, toLab, batchId }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: ['ng-gen-batches'], queryFn: () => get('/ai/advisor-batches'),
    refetchInterval: (q) => ((q.state.data?.batches || []).some(b => b.pending) ? 4000 : 20000) })
  const batches = list.data?.batches || []
  const [sel, setSel] = useState(batchId || null)
  useEffect(() => { if (batchId) setSel(batchId) }, [batchId])
  useEffect(() => { if (!sel && batches.length) setSel(batches[0].id) }, [batches, sel])
  const det = useQuery({ queryKey: ['ng-gen-batch', sel], enabled: !!sel, queryFn: () => get(`/ai/advisor-batches/${sel}`),
    refetchInterval: (q) => ((q.state.data?.items || []).some(i => ['queued', 'generating'].includes(i.state) || ['queued', 'running'].includes(i.run_state)) ? 3000 : false) })
  const b = det.data
  const [writes, setWrites] = useState(true)
  useEffect(() => { if (b) setWrites(b.allow_writes !== false) }, [b?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState({})
  const refresh = () => { qc.invalidateQueries({ queryKey: ['ng-gen-batch', sel] }); qc.invalidateQueries({ queryKey: ['ng-gen-batches'] }) }
  const runM = useMutation({ mutationFn: (only) => post(`/ai/advisor-batches/${sel}/run`, { allow_writes: writes, only }), onSuccess: refresh })
  const delM = useMutation({ mutationFn: (id) => api.delete(`/ai/advisor-batches/${id}`).then(r => r.data),
    onSuccess: () => { setSel(null); qc.invalidateQueries({ queryKey: ['ng-gen-batches'] }) } })
  const busy = (b?.items || []).some(i => ['queued', 'running'].includes(i.run_state))
  const openInLab = (g, runId) => toLab?.({ name: `${g.issue_key ? g.issue_key + ' — ' : ''}${g.title}`, script: g.lab_script, issue_key: g.issue_key || '', runId,
    notes: { explanation: `Lab version of the Advisor test "${g.title}" (${g.level}). The repo file is ${g.path}.`, manual_checks: g.notes ? [g.notes] : [], provider: g.provider } })
  const downloadAll = () => {
    const parts = (b?.items || []).filter(i => i.code).map(i => `// ===== ${i.code.path}  (${i.code.level}, ${i.code.provider})\n// run: ${i.code.run}\n\n${i.code.code}\n`)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([parts.join('\n\n')], { type: 'text/plain;charset=utf-8' }))
    a.download = `generated-tests-${b.subject || b.id}.txt`; a.click(); URL.revokeObjectURL(a.href)
  }

  return (
    <div className="grid xl:grid-cols-[22rem_1fr] gap-4">
      <Card title={`Batches (${batches.length})`} icon={FlaskConical}>
        {!batches.length && <p className="text-xs text-gray-500">No generated tests yet. In the AI Test Advisor, suggest tests for a ticket or domain, then click “Generate all” or “Generate &amp; run all”.</p>}
        <div className="space-y-1.5">
          {batches.map(x => (
            <button key={x.id} onClick={() => setSel(x.id)}
                    className={`w-full text-left border rounded p-2 text-xs ${sel === x.id ? 'border-brand-500 bg-brand-50 dark:bg-slate-800' : 'border-gray-200 dark:border-slate-700 hover:bg-gray-50 dark:hover:bg-slate-800'}`}>
              <div className="flex items-center gap-1.5"><b>#{x.id} {x.subject}</b>{x.pending > 0 && <Loader2 className="h-3 w-3 animate-spin text-brand-600" />}
                <span className="ml-auto text-gray-400">{ago(x.created_at)}</span></div>
              <div className="flex flex-wrap gap-1 mt-1">
                <Pill tone="purple">{x.provider}</Pill>
                <Pill tone={x.generated === x.total ? 'green' : 'gray'}>{x.generated}/{x.total} generated</Pill>
                {x.gen_errors > 0 && <Pill tone="red">{x.gen_errors} errors</Pill>}
                {(x.passed + x.failed) > 0 && <Pill tone={x.failed ? 'red' : 'green'}>{x.passed} passed · {x.failed} failed</Pill>}
              </div>
            </button>
          ))}
        </div>
      </Card>

      <Card title={b ? `Batch #${b.id} — ${b.subject}` : 'Generated tests'} icon={Wand2}
            right={b && <span className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1" title="Off: the harness blocks every API write (read-only run)"><input type="checkbox" checked={writes} onChange={e => setWrites(e.target.checked)} />allow writes on k1-ng-dev</label>
              <button className="btn-primary text-xs flex items-center gap-1" disabled={busy || runM.isPending || !b.items.some(i => i.code?.lab_script)} onClick={() => runM.mutate(null)}>
                {busy || runM.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}Run all on k1-ng-dev</button>
              <button className="btn-secondary text-xs" disabled={!b.items.some(i => i.code)} onClick={downloadAll}>Download all</button>
              <button className="text-gray-400 hover:text-red-500" title="Delete this batch" onClick={() => window.confirm(`Delete batch #${b.id}? (The Lab runs stay in the Lab history.)`) && delM.mutate(b.id)}><Trash2 className="h-3.5 w-3.5" /></button>
            </span>}>
        {!b && <p className="text-sm text-gray-500">{det.isLoading ? 'Loading…' : 'Choose a batch.'}</p>}
        <ErrorBox error={runM.error || det.error} />
        {b && (
          <div className="space-y-2">
            {b.analysis && <p className="text-xs text-gray-600 dark:text-slate-400 line-clamp-3">{b.analysis}</p>}
            <p className="text-xs text-gray-500">
              {b.items.filter(i => i.state === 'done').length}/{b.items.length} generated · {b.items.filter(i => i.code?.lab_script).length} can run in the Lab (ui / api) ·
              {' '}{b.items.filter(i => i.run_state === 'passed').length} passed · {b.items.filter(i => ['failed', 'error'].includes(i.run_state)).length} failed
              {b.issue_key && <> · <JiraLink k={b.issue_key} base={jiraBase} /></>}
            </p>
            {b.items.map(it => {
              const t = it.test, g = it.code
              return (
                <div key={it.i} className="border border-gray-200 dark:border-slate-700 rounded text-xs">
                  <div className="flex flex-wrap items-center gap-2 p-2">
                    <button onClick={() => setOpen(o => ({ ...o, [it.i]: !o[it.i] }))} disabled={!g}>
                      <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open[it.i] ? 'rotate-90' : ''} ${g ? '' : 'opacity-30'}`} /></button>
                    <Pill tone={t.priority === 'P0' ? 'red' : t.priority === 'P1' ? 'amber' : 'gray'}>{t.priority}</Pill>
                    <b className="flex-1 min-w-[14rem]">{t.title}</b>
                    <Pill tone="blue">{t.level}</Pill>
                    <span className="flex items-center gap-1">code {it.state === 'generating' && <Loader2 className="h-3 w-3 animate-spin" />}<Pill tone={genTone(it.state)}>{it.state === 'done' ? 'ready' : it.state}</Pill></span>
                    {g?.lab_script
                      ? <span className="flex items-center gap-1">run {it.run_state === 'running' && <Loader2 className="h-3 w-3 animate-spin" />}
                          {it.run_state ? <Pill tone={genTone(it.run_state)}>{it.run_state}</Pill> : <span className="text-gray-400">not run</span>}</span>
                      : g && <span className="text-gray-400" title="Unit, contract, load and chaos tests run in the repo, not in the Lab">repo only</span>}
                    {it.run_id && <button className="text-brand-600 hover:underline" onClick={() => openInLab(g, it.run_id)}>run #{it.run_id}</button>}
                    {g?.lab_script && !['queued', 'running'].includes(it.run_state) &&
                      <button className="btn-secondary text-[11px] px-2 py-0.5 flex items-center gap-1" disabled={runM.isPending} onClick={() => runM.mutate([it.i])}><Play className="h-3 w-3" />{it.run_state ? 'Run again' : 'Run'}</button>}
                  </div>
                  {it.error && <p className="px-2 pb-2 text-red-600 dark:text-red-400">{it.error}</p>}
                  {open[it.i] && g && <div className="p-2 pt-0"><GeneratedTestCode g={g} onLab={(x) => openInLab(x)} /></div>}
                </div>
              )
            })}
            <p className="text-xs text-gray-400">Code is written 3 tests at a time and follows the closest existing tests in the NextGen repo; ui / api tests also get a Lab version that runs on k1-ng-dev (one run at a time, one QA account). Review the code before committing it to the repo.</p>
          </div>
        )}
      </Card>
    </div>
  )
}

function Advisor({ snap, target, jiraBase, toLab, toGenerated }) {
  const cfgQ = useQuery({ queryKey: ['ng-settings'], queryFn: () => get('/settings') })
  const hasGrok = cfgQ.data?.grok?.api_key
  const [mode, setMode] = useState(target?.domain ? 'domain' : 'ticket')
  const [key, setKey] = useState(target?.issue_key || '')
  const [domain, setDomain] = useState(target?.domain || snap?.domains?.[0]?.domain || '')
  const [provider, setProvider] = useState('grok')
  const [extra, setExtra] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (target?.issue_key) { setMode('ticket'); setKey(target.issue_key) }
    if (target?.domain) { setMode('domain'); setDomain(target.domain) }
  }, [target])
  const ask = useMutation({ mutationFn: () => post('/ai/alt-tests', mode === 'ticket' ? { issue_key: key.trim(), provider, extra } : { domain, provider, extra }) })
  const r = ask.data
  const [code, setCode] = useState({})   // index → {pending, data, error}
  useEffect(() => { setCode({}) }, [r])
  const genCode = async (i) => {
    const t = r.automation_tests[i]
    setCode(c => ({ ...c, [i]: { pending: true } }))
    try {
      const data = await post('/ai/advisor-test-code', { test: t, provider,
        ...(mode === 'ticket' ? { issue_key: (r.subject || key).trim() } : { domain: r.subject || domain }) })
      setCode(c => ({ ...c, [i]: { data } }))
    } catch (e) { setCode(c => ({ ...c, [i]: { error: e } })) }
  }
  const [batchWrites, setBatchWrites] = useState(true)
  const batch = useMutation({
    mutationFn: (run) => post('/ai/advisor-batches', { tests: r.automation_tests, provider, run, allow_writes: batchWrites, analysis: r.analysis,
      ...(mode === 'ticket' ? { issue_key: (r.subject || key).trim() } : { domain: r.subject || domain }) }),
    onSuccess: (b) => toGenerated?.(b.id),
  })
  const openInLab = (g) => toLab?.({ name: `${g.issue_key ? g.issue_key + ' — ' : ''}${g.title}`, script: g.lab_script, issue_key: g.issue_key || '',
    notes: { explanation: `Lab version of the Advisor test "${g.title}" (${g.level}). The repo file is ${g.path}.`, manual_checks: g.notes ? [g.notes] : [], provider: g.provider } })
  const sel = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'
  return (
    <div className="space-y-4">
      <Card title="Independent test advisor" icon={Sparkles}>
        <p className="text-xs text-gray-500 mb-3">
          The code and its tests were written by the same AI agents, so they share the same blind spots. A second model reads the ticket or domain plus
          the automated tests that already exist, and proposes the manual and automation tests that are missing.
        </p>
        <div className="flex flex-wrap gap-2 items-center">
          <select className={sel} value={mode} onChange={e => setMode(e.target.value)}><option value="ticket">A ticket</option><option value="domain">A domain</option></select>
          {mode === 'ticket'
            ? <input className={`${sel} w-36 font-mono`} value={key} onChange={e => setKey(e.target.value)} placeholder="K1NG-1234" />
            : <select className={sel} value={domain} onChange={e => setDomain(e.target.value)}>{(snap?.domains || []).map(d => <option key={d.domain}>{d.domain}</option>)}</select>}
          <select className={sel} value={provider} onChange={e => setProvider(e.target.value)}>
            <option value="grok">Grok (xAI){hasGrok ? '' : ' — no key, falls back to Claude'}</option><option value="claude">Claude</option></select>
          <input className={`${sel} flex-1 min-w-[16rem]`} value={extra} onChange={e => setExtra(e.target.value)} placeholder="Extra context (optional): customer scenario, known issue, focus…" />
          <button className="btn-primary text-sm flex items-center gap-1" disabled={ask.isPending || (mode === 'ticket' && !key.trim())} onClick={() => ask.mutate()}>
            {ask.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}Suggest tests</button>
        </div>
        <ErrorBox error={ask.error} />
      </Card>
      {ask.isPending && <Card><p className="text-sm flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Reading the {mode} and the existing tests…</p></Card>}
      {r && (
        <>
          <Card title={`Analysis — ${r.subject}`} icon={Info} right={
            <span className="flex items-center gap-2"><Pill tone="purple">{r.provider}</Pill>
              <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => { navigator.clipboard.writeText(toMarkdown(r)); setCopied(true); setTimeout(() => setCopied(false), 1500) }}>
                <Copy className="h-3 w-3" />{copied ? 'Copied' : 'Copy as Markdown'}</button></span>}>
            <p className="text-sm whitespace-pre-wrap">{r.analysis}</p>
            <p className="text-xs text-gray-500 mt-2">{r.existing_tests_considered} existing automated tests were given to the model.</p>
            <ul className="mt-2 space-y-1">{r.gaps.map((g, i) => <li key={i} className="text-sm flex gap-2"><AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />{g}</li>)}</ul>
          </Card>
          <div className="grid xl:grid-cols-2 gap-4">
            <Card title={`Manual tests (${r.manual_tests.length})`} icon={ListChecks}>
              <div className="space-y-3">
                {r.manual_tests.map((t, i) => (
                  <div key={i} className="border border-gray-200 dark:border-slate-700 rounded p-2 text-xs">
                    <p className="font-medium"><Pill tone={t.priority === 'P0' ? 'red' : t.priority === 'P1' ? 'amber' : 'gray'}>{t.priority}</Pill> {t.title} <span className="text-gray-500">({t.type})</span></p>
                    <p className="text-gray-500 mt-1">Preconditions: {t.preconditions}</p>
                    <ol className="list-decimal ml-4 mt-1 space-y-0.5">{t.steps.map((s, j) => <li key={j}>{s}</li>)}</ol>
                    <p className="mt-1"><b>Expected:</b> {t.expected}</p>
                  </div>
                ))}
              </div>
            </Card>
            <Card title={`Automation tests (${r.automation_tests.length})`} icon={FlaskConical}
                  right={<span className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="flex items-center gap-1" title="Off: the Lab blocks every API write (read-only run)"><input type="checkbox" checked={batchWrites} onChange={e => setBatchWrites(e.target.checked)} />allow writes</label>
                    <button className="btn-secondary text-xs flex items-center gap-1" disabled={batch.isPending} onClick={() => batch.mutate(false)}
                            title={`Write the code for every test with ${provider === 'grok' ? 'Grok' : 'Claude'} (3 at a time) — opens the Generated tests tab`}>
                      <Wand2 className="h-3.5 w-3.5" />Generate all</button>
                    <button className="btn-primary text-xs flex items-center gap-1" disabled={batch.isPending} onClick={() => batch.mutate(true)}
                            title="Write the code for every test, then run the ui / api ones on k1-ng-dev in the Playwright Lab — opens the Generated tests tab">
                      {batch.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}Generate &amp; run all</button></span>}>
              <ErrorBox error={batch.error} />
              <Table max={900} columns={['P', 'Test', 'Level', 'Where', 'Sketch', 'Code']}
                     rows={r.automation_tests.map((t, i) => [<Pill tone={t.priority === 'P0' ? 'red' : t.priority === 'P1' ? 'amber' : 'gray'}>{t.priority}</Pill>,
                       <b>{t.title}</b>, <Pill tone="blue">{t.level}</Pill>, <span className="font-mono">{t.where}</span>, t.sketch,
                       code[i]?.pending ? <span className="flex items-center gap-1 text-gray-500 whitespace-nowrap"><Loader2 className="h-3.5 w-3.5 animate-spin" />Writing…</span>
                         : code[i]?.data ? <a href={`#adv-code-${i}`} className="text-green-700 dark:text-green-400 whitespace-nowrap hover:underline">✓ see below</a>
                         : <button className="btn-secondary text-[11px] px-2 py-0.5 whitespace-nowrap flex items-center gap-1" onClick={() => genCode(i)}>
                             <Wand2 className="h-3 w-3" />{code[i]?.error ? 'Retry' : 'Generate code'}</button>])} />
              {Object.entries(code).some(([, c]) => c.error) && Object.entries(code).filter(([, c]) => c.error).map(([i, c]) =>
                <div key={i} className="mt-2"><p className="text-xs font-medium">{r.automation_tests[i]?.title}</p><ErrorBox error={c.error} /></div>)}
              {Object.entries(code).some(([, c]) => c.data) && (
                <div className="mt-3 space-y-3">
                  <p className="text-xs text-gray-500">Generated code follows the closest existing tests in the NextGen repo. Review it before committing; ui/api tests also come with a Lab version you can run on k1-ng-dev now.</p>
                  {r.automation_tests.map((_, i) => code[i]?.data && <div key={i} id={`adv-code-${i}`}><GeneratedTestCode g={code[i].data} onLab={openInLab} /></div>)}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- slack

function SourceLinks({ sources }) {
  if (!sources?.length) return null
  return (
    <span className="inline-flex flex-wrap gap-1 ml-1">
      {sources.slice(0, 4).map(s => s.link
        ? <a key={s.ref} href={s.link} target="_blank" rel="noreferrer" title={`${s.user} · ${when(s.at)}`}
             className="text-[10px] text-brand-600 dark:text-brand-300 hover:underline">#{s.channel}</a>
        : <span key={s.ref} className="text-[10px] text-gray-400">#{s.channel}</span>)}
    </span>
  )
}

const KIND_TONE = { bug: 'red', risk: 'amber', environment: 'blue', release: 'green', test: 'purple', other: 'gray' }

function SlackDigest({ days, openIssue }) {
  const qc = useQueryClient()
  const last = useQuery({ queryKey: ['ng-slack-summary'], queryFn: () => get('/slack/summary') })
  const run = useMutation({ mutationFn: () => post('/slack/summary', { days }),
                            onSuccess: (d) => { qc.setQueryData(['ng-slack-summary'], { summary: d }); qc.invalidateQueries({ queryKey: ['ng-notif'] }); setHebrewData(null) } })
  const tick = useMutation({ mutationFn: (b) => post('/slack/summary/action', b),
                             onSuccess: (d) => qc.setQueryData(['ng-slack-summary'], { summary: d }) })
  const [qaOnly, setQaOnly] = useState(true)
  const [hebrewData, setHebrewData] = useState(null)
  const translate = useMutation({ mutationFn: () => post('/slack/summary/translate', { lang: 'he' }),
                                   onSuccess: (d) => setHebrewData(d) })
  const s = last.data?.summary
  const display = hebrewData || s
  const isHebrew = !!hebrewData
  const done = new Set(s?.done || [])
  const actions = (display?.action_items || []).filter(a => !qaOnly || a.qa_related)
  const order = { high: 0, medium: 1, low: 2 }
  return (
    <Card title="NextGen Slack digest" icon={Sparkles} right={
      <span className="flex items-center gap-2">
        {s && <span className="text-xs text-gray-500">{s.messages} messages · {s.days} days · {ago(s.generated_at)}</span>}
        {s && <SendToSlack context={`K1-NG NextGen Slack digest:\n${s.headline}\n\n${s.overview}`} title="Share digest to Slack" />}
        {s && (
          <button
            className={`text-xs flex items-center gap-1 px-2 py-1 rounded border transition-colors ${isHebrew ? 'bg-blue-100 border-blue-300 text-blue-700 dark:bg-blue-900/40 dark:border-blue-600 dark:text-blue-300' : 'border-gray-300 dark:border-slate-600 hover:bg-gray-100 dark:hover:bg-slate-700'}`}
            disabled={translate.isPending}
            onClick={() => isHebrew ? setHebrewData(null) : translate.mutate()}
            title={isHebrew ? 'Switch back to English' : 'Translate digest to Hebrew'}
          >
            {translate.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <span>🇮🇱</span>}
            {translate.isPending ? 'Translating…' : isHebrew ? 'English' : 'עברית'}
          </button>
        )}
        <button className="btn-primary text-xs flex items-center gap-1" disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wand2 className="h-3 w-3" />}
          {run.isPending ? 'Reading the channels…' : `Summarize last ${days} day${days > 1 ? 's' : ''}`}
        </button>
      </span>}>
      <ErrorBox error={run.error} />
      <ErrorBox error={translate.error} />
      {!s && !run.isPending && <p className="text-sm text-gray-500">Compiles every next-gen channel, threads included, into one digest: decisions, action items (QA ones flagged and sent to Notifications), QA insights and open questions — each linked back to the Slack message. Also refreshed automatically every 6 hours.</p>}
      {display && (
        <div className="space-y-4 text-sm" dir={isHebrew ? 'rtl' : 'ltr'}>
          <div>
            <p className="font-semibold">{display.headline}</p>
            <p className="text-gray-700 dark:text-slate-300 mt-1 whitespace-pre-wrap">{display.overview}</p>
            <p className="text-xs text-gray-400 mt-1">Read: {(s.channels_read || []).map(c => '#' + c).join(', ')}</p>
          </div>

          <div>
            <div className="flex items-center gap-3 mb-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Action items ({actions.length})</p>
              <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={qaOnly} onChange={e => setQaOnly(e.target.checked)} />QA-related only</label>
            </div>
            <Table max={360} columns={['', 'Priority', 'Task', 'Owner', 'Due', 'Source', '']}
                   rows={[...actions].sort((a, b) => order[a.priority] - order[b.priority]).map(a => {
                     const src0 = (a.sources || [])[0]
                     const thread = src0?.link ? { ...parseSlackLink(src0.link), channelName: src0.channel } : null
                     return [
                       <input type="checkbox" checked={done.has(a.task)} onChange={e => tick.mutate({ task: a.task, done: e.target.checked })} />,
                       <Pill tone={levelTone(a.priority)}>{a.priority}</Pill>,
                       <span className={done.has(a.task) ? 'line-through text-gray-400' : ''}>{a.task}{a.qa_related && !qaOnly && <> <Pill tone="purple">QA</Pill></>}</span>,
                       a.owner || '—', a.due || '—', <SourceLinks sources={a.sources} />,
                       thread?.channelId
                         ? <SendToSlack context={`Reply to Slack action item: ${a.task}. Owner: ${a.owner || '—'}. Due: ${a.due || '—'}. Priority: ${a.priority}.`} title={`Reply: ${a.task.slice(0, 60)}`} threadInfo={thread} />
                         : <SendToSlack context={`K1-NG action item: ${a.task}. Owner: ${a.owner || '—'}. Due: ${a.due || '—'}. Priority: ${a.priority}.`} title={`Action item: ${a.task.slice(0, 60)}`} />,
                     ]
                   })} />
          </div>

          <div className="grid xl:grid-cols-2 gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">QA insights ({display.qa_insights.length})</p>
              <ul className="space-y-1.5">{display.qa_insights.map((q, i) => (
                <li key={i}><Pill tone={KIND_TONE[q.kind]}>{q.kind}</Pill> <b>{q.title}</b> — <span className="text-gray-600 dark:text-slate-400">{q.detail}</span>
                  {q.tickets.map(k => <button key={k} className="ml-1" onClick={() => openIssue(k)}><Pill tone="blue">{k}</Pill></button>)}
                  <SourceLinks sources={q.sources} /></li>))}</ul>
            </div>
            <div className="space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Decisions ({display.decisions.length})</p>
                <ul className="list-disc ml-4 space-y-1">{display.decisions.map((d, i) => <li key={i}>{d.text}<SourceLinks sources={d.sources} /></li>)}</ul>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Open questions ({display.open_questions.length})</p>
                <ul className="list-disc ml-4 space-y-1">{display.open_questions.map((q, i) => <li key={i}>{q.question}<SourceLinks sources={q.sources} /></li>)}</ul>
              </div>
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">By channel</p>
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-2">{display.channels.map(c => (
              <div key={c.channel} className="border border-gray-200 dark:border-slate-700 rounded p-2 text-xs"><p className="font-medium">#{c.channel.replace(/^#/, '')}</p><p className="text-gray-600 dark:text-slate-400 mt-1">{c.summary}</p></div>))}</div>
          </div>
        </div>
      )}
    </Card>
  )
}

function SlackMessage({ m, openIssue }) {
  return (
    <div className={`text-xs border rounded p-2 ${m.alerts.length ? 'border-amber-300 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-900/10' : 'border-gray-200 dark:border-slate-700'}`}>
      <p className="text-gray-500"><b className="text-gray-800 dark:text-slate-200">{m.user}</b> · {when(m.at)}{m.replies ? ` · ${m.replies} replies` : ''}
        {m.link && <a href={m.link} target="_blank" rel="noreferrer" className="ml-2 text-brand-600 hover:underline">open</a>}</p>
      <p className="whitespace-pre-wrap mt-1">{m.text}</p>
      {(m.alerts.length > 0 || m.keys.length > 0) && (
        <div className="flex flex-wrap gap-1 mt-1">
          {m.alerts.map(a => <Pill key={a} tone="amber">{a}</Pill>)}
          {m.keys.map(k => <button key={k} onClick={() => openIssue(k)}><Pill tone="blue">{k}</Pill></button>)}
        </div>
      )}
    </div>
  )
}

function Slack({ openIssue }) {
  const [days, setDays] = useState(7)
  const [alertsOnly, setAlertsOnly] = useState(false)
  const q = useQuery({ queryKey: ['ng-slack', days], queryFn: () => get('/slack', { days }), refetchInterval: 120000 })
  const d = q.data
  if (q.isLoading) return <Card><Loader2 className="h-5 w-5 animate-spin" /></Card>
  if (q.error) return <Card><ErrorBox error={q.error} /></Card>
  if (!d?.configured) {
    return (
      <Card title="Slack is not connected" icon={MessageSquare}>
        <ol className="list-decimal ml-5 text-sm space-y-1">
          <li>Create a Slack app (api.slack.com/apps) in the KabatOne workspace and add the bot scopes <code>channels:read</code>, <code>groups:read</code>, <code>channels:history</code>, <code>groups:history</code>, <code>users:read</code>.</li>
          <li>Install it and copy the <b>Bot User OAuth Token</b> (xoxb-…) into Settings → Slack.</li>
          <li>In each NextGen channel run <code>/invite @your-bot</code> — private channels are invisible to the bot until then.</li>
        </ol>
      </Card>
    )
  }
  const sel = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-xs'
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center text-sm">
        <span>Last</span>
        <select className={sel} value={days} onChange={e => setDays(Number(e.target.value))}>
          {[1, 3, 7, 14, 30].map(n => <option key={n} value={n}>{n} day{n > 1 ? 's' : ''}</option>)}</select>
        <span className="text-xs text-gray-500">Channels matching <code>{(d.patterns || []).join(', ')}</code> · {d.as_user ? <>reading as <b>{d.bot}</b> (your user token)</> : <>bot @{d.bot}</>} · {d.channels.length} channel{d.channels.length === 1 ? '' : 's'}</span>
        {q.isFetching && <Loader2 className="h-4 w-4 animate-spin" />}
      </div>
      {!!d.hints?.length && (
        <div className="card px-4 py-2 text-xs space-y-1 border-amber-300 dark:border-amber-700">
          {d.hints.map((h, i) => <p key={i} className="flex gap-2"><Info className="h-4 w-4 shrink-0 text-amber-500" />{h}</p>)}
        </div>
      )}
      <SlackDigest days={days} openIssue={openIssue} />
      <div className="flex items-center gap-2">
        <h3 className="font-semibold text-sm">Messages</h3>
        <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={alertsOnly} onChange={e => setAlertsOnly(e.target.checked)} />only messages with alerts or tickets</label>
      </div>
      {!d.channels.length && <Card><p className="text-sm text-gray-500">No next-gen channel is visible yet — add your Slack user token in Settings, or /invite the bot to the next-gen channels.</p></Card>}
      <div className="grid xl:grid-cols-2 gap-4">
        {d.channels.map(ch => (
          <Card key={ch.id || ch.name} title={`#${ch.name}${ch.private ? " (private)" : ""}`} icon={MessageSquare} right={<span className="text-xs text-gray-500">{ch.messages.length} messages</span>}>
            {ch.error && <ErrorBox error={ch.error} />}
            <div className="space-y-2 max-h-[38rem] overflow-auto">
              {ch.messages.filter(m => !alertsOnly || m.alerts.length || m.keys.length).map(m => <SlackMessage key={m.ts} m={m} openIssue={openIssue} />)}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- notifications

function Alerts() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['ng-notif'], queryFn: () => get('/notifications', { limit: 150 }), refetchInterval: 30000 })
  const readAll = useMutation({ mutationFn: () => post('/notifications/read'), onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-notif'] }) })
  const readOne = useMutation({ mutationFn: (id) => post(`/notifications/read/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-notif'] }) })
  const icon = (l) => l === 'critical' ? <XCircle className="h-4 w-4" style={{ color: STATUS.critical }} /> : l === 'warning'
    ? <AlertTriangle className="h-4 w-4" style={{ color: STATUS.warning }} /> : <Info className="h-4 w-4 text-brand-600" />
  return (
    <Card title={`Notifications (${q.data?.unread || 0} unread)`} icon={Bell}
          right={<button className="btn-secondary text-xs" onClick={() => readAll.mutate()}>Mark all read</button>}>
      <p className="text-xs text-gray-500 mb-3">Raised in the background: new deployments and outages (every 5 min), new bugs, domains turning high-risk and new merges (every refresh), failed lab runs, and Slack messages with alerts or ticket keys.</p>
      <div className="space-y-1.5">
        {(q.data?.items || []).map(n => (
          <div key={n.id} className={`flex gap-2 items-start text-sm border rounded p-2 ${n.read ? 'border-gray-100 dark:border-slate-800 opacity-70' : 'border-gray-200 dark:border-slate-700'}`}>
            {icon(n.level)}
            <div className="flex-1 min-w-0">
              <p className={n.read ? '' : 'font-medium'}>{n.title}</p>
              {n.detail && <p className="text-xs text-gray-500 break-words">{n.detail}</p>}
              <p className="text-[11px] text-gray-400">{n.category} · {when(n.created_at)}{n.link && <> · <a href={n.link} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">open</a></>}</p>
            </div>
            {!n.read && <button className="text-xs text-brand-600 hover:underline" onClick={() => readOne.mutate(n.id)}>read</button>}
          </div>
        ))}
        {!q.data?.items?.length && <p className="text-sm text-gray-500">No notifications yet.</p>}
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------- settings

const FIELDS = [
  ['env', 'NextGen environment', [['url', 'URL'], ['user', 'QA account email'], ['password', 'Password', 'password']]],
  ['repo', 'GitLab repository', [['path', 'Local clone path'], ['url', 'Clone URL'], ['token', 'GitLab token (read_repository) — only to clone', 'password'],
    ['main_branch', 'Main branch'], ['deploy_branch', 'Branch deployed to dev']]],
  ['jira', 'Jira', [['project', 'Project key']]],
  ['slack', 'Slack', [['token', 'Bot token (xoxb-…)', 'password'],
    ['user_token', 'User token (xoxp-…) — optional: reads every private next-gen channel you are in, no invite needed', 'password'],
    ['channels', 'Channels (comma separated, * wildcards, case-insensitive)'], ['days', 'Days to show']]],
  ['grok', 'Grok (xAI) test advisor', [['api_key', 'API key', 'password'], ['model', 'Model'], ['base_url', 'API base URL']]],
  ['ux', 'UX reference', [['url', 'Prototype URL (epic-by-epic UX spec)'], ['figma_file_key', 'Figma file key of the epic pages']]],
]

function SettingsTab() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['ng-settings'], queryFn: () => get('/settings') })
  const [form, setForm] = useState(null)
  useEffect(() => { if (q.data) setForm(JSON.parse(JSON.stringify(q.data))) }, [q.data])
  const save = useMutation({ mutationFn: () => api.put('/settings', form).then(r => r.data),
                             onSuccess: (d) => { qc.setQueryData(['ng-settings'], d); setForm(JSON.parse(JSON.stringify(d))) } })
  const test = useMutation({ mutationFn: () => post('/settings/test') })
  if (!form) return <Card><Loader2 className="h-5 w-5 animate-spin" /></Card>
  const set = (section, key, value) => setForm(f => ({ ...f, [section]: { ...f[section], [key]: value } }))
  const inp = 'w-full border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-sm'
  return (
    <div className="space-y-4">
      <div className="grid xl:grid-cols-2 gap-4">
        {FIELDS.map(([section, title, fields]) => (
          <Card key={section} title={title} icon={Settings}>
            <div className="space-y-2">
              {fields.map(([k, label, type]) => (
                <label key={k} className="block text-xs">
                  <span className="text-gray-600 dark:text-slate-400">{label}</span>
                  <input type={type || 'text'} className={inp} value={form[section]?.[k] ?? ''} onChange={e => set(section, k, e.target.value)} autoComplete="off" />
                </label>
              ))}
            </div>
          </Card>
        ))}
        <Card title="Other connectors" icon={Info}>
          <ul className="text-xs space-y-1">
            <li>Jira: {form.derived?.jira_base_url} (the dashboard's Jira account)</li>
            <li>Claude: {form.derived?.claude_configured ? 'configured' : 'ANTHROPIC_API_KEY missing'} — briefing, lab scripts, advisor fallback</li>
            <li>Figma: {form.derived?.figma_configured ? 'token set' : 'FIGMA_API_TOKEN missing'} (Automation tab reads Figma frames linked from tickets)</li>
          </ul>
          <label className="block text-xs mt-3">
            <span className="text-gray-600 dark:text-slate-400">Background refresh (minutes; takes effect after a restart)</span>
            <input className={inp} value={form.poll_minutes ?? 15} onChange={e => setForm(f => ({ ...f, poll_minutes: Number(e.target.value) || 15 }))} />
          </label>
        </Card>
      </div>
      <div className="flex gap-2">
        <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</button>
        <button className="btn-secondary flex items-center gap-1" disabled={test.isPending} onClick={() => test.mutate()}>
          {test.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Test connectors (saved values)</button>
        {save.isSuccess && <span className="text-sm text-green-600 self-center">Saved</span>}
      </div>
      <ErrorBox error={save.error || test.error} />
      {test.data && (
        <Card title={`Connector test (${test.data.took_ms} ms)`} icon={CheckCircle2}>
          <Table columns={['Connector', 'Result', 'Detail']}
                 rows={Object.entries(test.data).filter(([k]) => k !== 'took_ms').map(([k, v]) => [k,
                   v.ok === true ? <Pill tone="green">ok</Pill> : v.ok === false ? <Pill tone="red">failed</Pill> : <Pill>not set</Pill>, v.detail])} />
        </Card>
      )}
    </div>
  )
}
