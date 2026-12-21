import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { Header } from '../components/layout/Header'
import { BASE_URL } from '../services/api'
import {
  ShieldCheck, Loader2, Play, RefreshCw, X, CheckCircle2, XCircle, ExternalLink, Bug, BookOpen, Layers, Users,
  ListChecks, ChevronDown, ChevronRight, AlertTriangle, Plus, Trash2, Send, Code2, Server, Cpu, Image as ImageIcon,
  ArrowRightLeft, MessageSquare, RotateCcw, Gavel, PlayCircle,
} from 'lucide-react'

// Version Validation — classic K1 (TMT0) and K1-NG NextGen (K1NG): version → epics / stories / bugs → AI validation with
// the K1 AI-Dev framework skills (debugger, refiner, test-planner, tester, gap-analyzer) on a chosen environment →
// Jira status / new bugs. The product switch picks the Jira project, the environments and the lab harness.
const api = axios.create({ baseURL: `${BASE_URL}/version-validation`, timeout: 600000 })
const get = (u, p) => api.get(u, { params: p }).then(r => r.data)
const post = (u, b) => api.post(u, b).then(r => r.data)
const put = (u, b) => api.put(u, b).then(r => r.data)
const errText = (e) => e?.response?.data?.detail || e?.message || String(e)
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—')
const shotUrl = (s) => (s ? `${BASE_URL}/${s.lab === 'nextgen' ? 'nextgen' : 'classic'}/lab/runs/${s.run_id}/shot/${s.n}` : null)
const PRODUCTS = {
  classic: { label: 'Classic K1', sub: 'TMT0', title: 'classic K1' },
  nextgen: { label: 'NextGen', sub: 'K1NG · k1-ng-dev', title: 'K1-NG NextGen' },
}
// status filter: Jira status category, or the K1NG stage (Inspection = ready for test; before it = still with dev)
const catMatch = (it, cat) => cat === 'all' || (cat === 'rft' ? it.stage === 'ready_for_test'
  : cat === 'dev' ? it.stage === 'dev' : it.status_cat === cat)
const inp = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-sm'
const ACTIVE = ['queued', 'analysing', 'running', 'judging']
const LS = 'vv-prefs'

const VERDICT = {
  fixed: ['Fixed', 'green'], not_fixed: ['Not fixed', 'red'], partially_fixed: ['Partially fixed', 'amber'],
  cannot_reproduce: ['Cannot reproduce', 'gray'], passed: ['Passed', 'green'], partial: ['Partial', 'amber'],
  failed: ['Failed', 'red'], blocked: ['Blocked', 'gray'], inconclusive: ['Inconclusive', 'gray'],
}
const STATUS_TONE = { queued: 'gray', analysing: 'blue', awaiting_approval: 'purple', running: 'blue', judging: 'blue', done: 'green', error: 'red' }
const STATUS_LABEL = { awaiting_approval: 'needs approval' }
const CAT_TONE = { new: 'gray', indeterminate: 'blue', done: 'green' }
const CHECK_TONE = { passed: 'green', failed: 'red', blocked: 'amber', not_run: 'gray', manual: 'purple' }
const COV_TONE = { verified: 'green', failed: 'red', not_verified: 'amber', manual: 'purple', not_testable: 'gray' }

function Pill({ children, tone = 'gray', title }) {
  const t = {
    gray: 'bg-gray-100 text-gray-700 dark:bg-slate-700 dark:text-slate-200', green: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
    blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300', amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    red: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300', purple: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300',
  }
  return <span title={title} className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap ${t[tone]}`}>{children}</span>
}
function Card({ title, icon: Icon, right, children, className = '' }) {
  return (
    <div className={`card p-4 ${className}`}>
      {title && <div className="flex items-center gap-2 mb-3">{Icon && <Icon className="h-4 w-4 text-brand-600 dark:text-brand-300" />}
        <h3 className="font-semibold text-sm flex-1">{title}</h3>{right}</div>}
      {children}
    </div>
  )
}
function ErrorBox({ error }) {
  if (!error) return null
  return <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded px-3 py-2 my-2">{typeof error === 'string' ? error : errText(error)}</div>
}
function ValidationBadge({ v }) {
  if (!v) return <span className="text-[11px] text-gray-400">not validated</span>
  if (v.status !== 'done') return <Pill tone={STATUS_TONE[v.status]}>{ACTIVE.includes(v.status) && <Loader2 className="inline h-3 w-3 animate-spin mr-1" />}{STATUS_LABEL[v.status] || v.status}</Pill>
  const [label, tone] = VERDICT[v.verdict] || [v.verdict || 'done', 'gray']
  return <Pill tone={tone} title={`confidence ${(v.confidence ?? 0).toFixed(2)}`}>{label}{v.confidence != null && v.confidence < 0.7 ? ' ⚠' : ''}</Pill>
}
const isBug = (t) => /bug|defect/i.test(t || '')
function TypeIcon({ type }) {
  return isBug(type) ? <Bug className="h-3.5 w-3.5 text-red-500 shrink-0" /> : <BookOpen className="h-3.5 w-3.5 text-green-600 shrink-0" />
}
function KeyLink({ k, base }) {
  return <a href={`${base}/browse/${k}`} target="_blank" rel="noreferrer" className="font-mono text-xs text-brand-600 dark:text-brand-300 hover:underline whitespace-nowrap">{k}</a>
}

// ---------------------------------------------------------------- manual Jira status change (no validation needed)

function StatusControl({ it }) {
  const qc = useQueryClient()
  const [pos, setPos] = useState(null)
  const [pick, setPick] = useState(null)
  const [comment, setComment] = useState('')
  const open = !!pos
  const trQ = useQuery({ queryKey: ['vv-tr', it.key], queryFn: () => get(`/issues/${it.key}/transitions`), enabled: open, staleTime: 0 })
  const close = () => { setPos(null); setPick(null); setComment('') }
  const move = useMutation({
    mutationFn: () => post(`/issues/${it.key}/transition`, { transition_id: pick.id, comment }),
    onSuccess: (d) => {
      qc.setQueriesData({ queryKey: ['vv-board'] }, (b) => b && ({
        ...b,
        items: b.items.map(i => (i.key === d.key ? { ...i, status: d.status, status_cat: d.status_cat || i.status_cat } : i)),
        epics: b.epics.map(e => (e.key === d.key ? { ...e, status: d.status, status_cat: d.status_cat || e.status_cat } : e)),
      }))
      qc.removeQueries({ queryKey: ['vv-tr', it.key] })
      close()
    },
  })
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  const toggle = (e) => {
    e.stopPropagation()
    if (open) return close()
    const r = e.currentTarget.getBoundingClientRect()
    setPos({ top: Math.min(r.bottom + 4, window.innerHeight - 330), left: Math.max(8, Math.min(r.left, window.innerWidth - 300)) })
  }
  return (
    <>
      <button onClick={toggle} title="Change the Jira status" className="inline-flex items-center gap-0.5 hover:opacity-80">
        <Pill tone={CAT_TONE[it.status_cat] || 'gray'}>{it.status}</Pill><ChevronDown className="h-3 w-3 text-gray-400" />
      </button>
      {open && <>
        <div className="fixed inset-0 z-40" onClick={close} />
        <div className="fixed z-50 w-72 card p-3 shadow-xl text-xs space-y-2" style={{ top: pos.top, left: pos.left }}>
          <p className="font-semibold flex items-center gap-1"><ArrowRightLeft className="h-3.5 w-3.5" />Move <span className="font-mono">{it.key}</span></p>
          <p className="text-gray-500">Now: {it.status}</p>
          {trQ.isLoading && <Loader2 className="h-4 w-4 animate-spin" />}
          <ErrorBox error={trQ.error || move.error} />
          {!pick ? (
            <div className="max-h-48 overflow-auto space-y-1">
              {(trQ.data || []).map(t => (
                <button key={t.id} onClick={() => setPick(t)} className="w-full text-left px-2 py-1 rounded hover:bg-gray-100 dark:hover:bg-slate-700 flex items-center gap-1">
                  <Pill tone={CAT_TONE[t.to_cat] || 'gray'}>{t.to_status || t.name}</Pill>
                  {t.name !== t.to_status && <span className="text-gray-500 truncate">via “{t.name}”</span>}
                </button>))}
              {trQ.data && !trQ.data.length && <p className="text-gray-500">No transitions available for you on this issue.</p>}
            </div>
          ) : (
            <div className="space-y-2">
              <p>Change <b>{it.status}</b> → <b>{pick.to_status || pick.name}</b> in Jira?</p>
              <textarea className={`${inp} w-full text-xs`} rows={2} placeholder="Comment (optional) — posted on the issue" value={comment} onChange={e => setComment(e.target.value)} />
              <div className="flex gap-2 justify-end">
                <button className="btn-secondary text-xs px-2 py-1" onClick={() => setPick(null)}>Back</button>
                <button className="btn-primary text-xs px-2 py-1 flex items-center gap-1" disabled={move.isPending} onClick={() => move.mutate()}>
                  {move.isPending && <Loader2 className="h-3 w-3 animate-spin" />}Confirm</button>
              </div>
            </div>
          )}
        </div>
      </>}
    </>
  )
}

// ---------------------------------------------------------------- board

function ItemRow({ it, base, selected, onSelect, onOpen, onValidate, busy }) {
  return (
    <div className="flex items-center gap-2 px-2 py-1.5 text-xs border-b border-gray-100 dark:border-slate-800 hover:bg-gray-50 dark:hover:bg-slate-800/60">
      <input type="checkbox" checked={selected} onChange={e => onSelect(it.key, e.target.checked)} />
      <TypeIcon type={it.type} />
      <KeyLink k={it.key} base={base} />
      <span className="flex-1 truncate" title={it.summary}>{it.summary}</span>
      <StatusControl it={it} />
      <span className="w-32 truncate text-gray-500" title={it.assignee}>{it.assignee}</span>
      <span className="w-32 text-right"><ValidationBadge v={it.validation} /></span>
      {it.validation
        ? <button className="btn-secondary text-[11px] px-2 py-0.5" onClick={() => onOpen(it.validation.id)}>Open</button>
        : <button disabled={busy} className="btn-primary text-[11px] px-2 py-0.5 flex items-center gap-1" onClick={() => onValidate(it.key)}><Play className="h-3 w-3" />Validate</button>}
    </div>
  )
}

// Board "Show" options. The epic modes group by epic, start collapsed, and keep only work under an epic
// (epics_bugs also keeps bugs that have no epic). An epic is never validated itself: its stories/bugs are.
const TYPE_OPTS = [['all', 'Stories + bugs'], ['epics', 'Epics (their stories)'], ['epics_bugs', 'Epics + bugs'],
  ['story', 'Stories'], ['bug', 'Bugs'], ['task', 'Tasks'], ['everything', 'Everything']]
const EPIC_MODES = ['epics', 'epics_bugs']
const typeMatch = (it, t) => (t === 'all' ? it.kind !== 'task'
  : t === 'epics' ? !!it.epic && it.kind === 'story'
  : t === 'epics_bugs' ? (it.kind === 'bug' || (!!it.epic && it.kind === 'story'))
  : t === 'everything' || t === it.kind)
const valMatch = (it, v) => v === 'all' || (v === 'none' ? !it.validation : v === 'failed'
  ? ['not_fixed', 'failed', 'partial', 'partially_fixed'].includes(it.validation?.verdict) : !!it.validation)
const boardVisible = (it, filters) => typeMatch(it, filters.type) && catMatch(it, filters.cat)
  && (!filters.text || `${it.key} ${it.summary} ${it.assignee}`.toLowerCase().includes(filters.text.toLowerCase()))
  && valMatch(it, filters.val)
const runnable = (it) => !it.validation || !ACTIVE.includes(it.validation.status)

function Board({ data, filters, selected, setSelected, onOpen, onValidate, onValidateMany, busy }) {
  const [open, setOpen] = useState({})
  const base = data.jira_base
  const epicMode = EPIC_MODES.includes(filters.type)
  const visible = (it) => boardVisible(it, filters)
  const groups = useMemo(() => {
    const byEpic = {}
    for (const it of data.items) if (visible(it)) (byEpic[it.epic || '__none'] ||= []).push(it)
    const g = data.epics.filter(e => byEpic[e.key]).map(e => ({ epic: e, items: byEpic[e.key] }))
    if (byEpic.__none) g.push({ epic: null, items: byEpic.__none })
    return g
  }, [data, filters])
  const sel = (k, v) => setSelected(s => { const n = new Set(s); v ? n.add(k) : n.delete(k); return n })
  if (!groups.length) return <p className="text-sm text-gray-500 p-4">Nothing matches the filters.</p>
  return (
    <div className="space-y-3">
      {groups.map(({ epic, items }) => {
        const id = epic?.key || '__none'
        const isOpen = open[id] ?? !epicMode
        const done = items.filter(i => i.validation?.status === 'done').length
        const todo = items.filter(runnable)
        return (
          <div key={id} className="card overflow-hidden">
            <div className="flex items-center gap-2 px-3 py-2 bg-gray-50 dark:bg-slate-800/70 text-sm">
              <button onClick={() => setOpen(o => ({ ...o, [id]: !isOpen }))}>{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>
              <input type="checkbox" checked={items.every(i => selected.has(i.key))} onChange={e => items.forEach(i => sel(i.key, e.target.checked))} />
              <Layers className="h-4 w-4 text-purple-500" />
              {epic ? <><KeyLink k={epic.key} base={base} /><span className="font-semibold truncate flex-1">{epic.summary}</span>
                <StatusControl it={epic} />{!epic.in_version && <Pill title="The epic itself has another fix version">other version</Pill>}</>
                : <span className="font-semibold flex-1">No epic</span>}
              <span className="text-xs text-gray-500">{items.filter(i => i.kind === 'story').length} stories · {items.filter(i => i.kind === 'bug').length} bugs{items.some(i => i.kind === 'task') ? ` · ${items.filter(i => i.kind === 'task').length} tasks` : ''} · {done} validated</span>
              {todo.length > 0 && <button disabled={busy} className="btn-primary text-[11px] px-2 py-0.5 flex items-center gap-1"
                title={`Validate every ${epic ? 'item of this epic' : 'item here'} shown by the filters (${todo.length}); items already running are skipped`}
                onClick={() => window.confirm(`Validate ${todo.length} item(s) of ${epic ? epic.key : 'No epic'}?\n${todo.filter(i => i.validation).length} already have a validation and will run again.`) && onValidateMany(todo.map(i => i.key))}>
                <Play className="h-3 w-3" />{epic ? 'Validate epic' : 'Validate all'} ({todo.length})</button>}
            </div>
            {isOpen && items.map(it => <ItemRow key={it.key} it={it} base={base} selected={selected.has(it.key)} onSelect={sel} onOpen={onOpen} onValidate={onValidate} busy={busy} />)}
          </div>
        )
      })}
    </div>
  )
}

// Flat list of every bug in the version — tick the ones to validate, they run in parallel.
const PRIO = { Highest: 0, Critical: 0, Blocker: 0, High: 1, Major: 1, Medium: 2, Low: 3, Minor: 3, Lowest: 4, Trivial: 4 }
const VAL_ORDER = (v) => (!v ? 0 : ACTIVE.includes(v.status) ? 1 : v.status === 'awaiting_approval' ? 2 : v.status === 'error' ? 3 : 4)

function bugsVisible(data, filters) {
  const epicName = Object.fromEntries(data.epics.map(e => [e.key, e.summary]))
  const q = filters.text.toLowerCase()
  return data.items.filter(it => it.kind === 'bug' && catMatch(it, filters.cat)
    && (!q || `${it.key} ${it.summary} ${it.assignee} ${epicName[it.epic] || ''}`.toLowerCase().includes(q))
    && valMatch(it, filters.val))
}

function AllBugs({ data, filters, selected, setSelected, onOpen, onValidate, busy }) {
  const [sort, setSort] = useState({ col: 'priority', dir: 1 })
  const epicName = useMemo(() => Object.fromEntries(data.epics.map(e => [e.key, e.summary])), [data])
  const rows = useMemo(() => {
    const r = bugsVisible(data, filters)
    const key = {
      key: (i) => +i.key.split('-')[1], summary: (i) => i.summary.toLowerCase(), status: (i) => i.status,
      priority: (i) => PRIO[i.priority] ?? 5, assignee: (i) => i.assignee, epic: (i) => epicName[i.epic] || '~',
      updated: (i) => i.updated || '', validation: (i) => VAL_ORDER(i.validation),
    }[sort.col]
    return [...r].sort((a, b) => (key(a) > key(b) ? 1 : key(a) < key(b) ? -1 : 0) * sort.dir)
  }, [data, filters, sort, epicName])
  const pickable = rows.filter(r => !r.validation || !ACTIVE.includes(r.validation.status))
  const allOn = pickable.length > 0 && pickable.every(r => selected.has(r.key))
  const toggle = (k, v) => setSelected(s => { const n = new Set(s); v ? n.add(k) : n.delete(k); return n })
  const toggleAll = (v) => setSelected(s => { const n = new Set(s); pickable.forEach(r => (v ? n.add(r.key) : n.delete(r.key))); return n })
  const Th = ({ col, children, className = '' }) => (
    <th className={`px-2 py-2 font-medium cursor-pointer select-none whitespace-nowrap ${className}`} onClick={() => setSort(s => ({ col, dir: s.col === col ? -s.dir : 1 }))}>
      {children}{sort.col === col ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>)
  if (!rows.length) return <p className="text-sm text-gray-500 p-4">No bugs match the filters.</p>
  return (
    <div className="card overflow-auto">
      <table className="w-full text-xs">
        <thead className="bg-gray-50 dark:bg-slate-800/70 text-left text-gray-600 dark:text-gray-300 sticky top-0">
          <tr>
            <th className="px-2 py-2 w-8"><input type="checkbox" title="Select all shown" checked={allOn} onChange={e => toggleAll(e.target.checked)} /></th>
            <Th col="key">Key</Th><Th col="summary">Summary</Th><Th col="priority">Priority</Th><Th col="status">Status</Th>
            <Th col="assignee">Assignee</Th><Th col="epic">Epic</Th><Th col="updated">Updated</Th><Th col="validation" className="text-right">AI validation</Th><th />
          </tr>
        </thead>
        <tbody>
          {rows.map(it => {
            const running = it.validation && ACTIVE.includes(it.validation.status)
            return (
              <tr key={it.key} className={`border-t border-gray-100 dark:border-slate-800 hover:bg-gray-50 dark:hover:bg-slate-800/60 ${selected.has(it.key) ? 'bg-brand-50 dark:bg-brand-900/20' : ''}`}>
                <td className="px-2 py-1.5"><input type="checkbox" disabled={running} checked={selected.has(it.key)} onChange={e => toggle(it.key, e.target.checked)} /></td>
                <td className="px-2 py-1.5"><KeyLink k={it.key} base={data.jira_base} /></td>
                <td className="px-2 py-1.5 max-w-[28rem] truncate" title={it.summary}>{it.summary}</td>
                <td className="px-2 py-1.5 whitespace-nowrap">{it.priority}</td>
                <td className="px-2 py-1.5"><StatusControl it={it} /></td>
                <td className="px-2 py-1.5 whitespace-nowrap max-w-[10rem] truncate" title={it.assignee}>{it.assignee}</td>
                <td className="px-2 py-1.5 max-w-[14rem] truncate text-gray-500" title={epicName[it.epic] || ''}>{epicName[it.epic] || '—'}</td>
                <td className="px-2 py-1.5 whitespace-nowrap text-gray-500">{when(it.updated)}</td>
                <td className="px-2 py-1.5 text-right"><ValidationBadge v={it.validation} /></td>
                <td className="px-2 py-1.5 text-right whitespace-nowrap">
                  {it.validation && <button className="btn-secondary text-[11px] px-2 py-0.5" onClick={() => onOpen(it.validation.id)}>Open</button>}
                  {!it.validation && <button disabled={busy} className="btn-primary text-[11px] px-2 py-0.5 inline-flex items-center gap-1" onClick={() => onValidate(it.key)}><Play className="h-3 w-3" />Validate</button>}
                </td>
              </tr>)
          })}
        </tbody>
      </table>
    </div>
  )
}

function Daily({ data, onOpen, onValidate, busy }) {
  const people = useMemo(() => {
    const m = {}
    for (const it of data.items) (m[it.assignee] ||= []).push(it)
    return Object.entries(m).sort((a, b) => b[1].length - a[1].length)
  }, [data])
  return (
    <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
      {people.map(([name, items]) => {
        const c = (k) => items.filter(i => i.status_cat === k).length
        const failed = items.filter(i => ['not_fixed', 'failed', 'partial', 'partially_fixed'].includes(i.validation?.verdict)).length
        return (
          <Card key={name} title={name} icon={Users} right={<span className="text-xs text-gray-500">{items.length}</span>}>
            <div className="flex gap-1 mb-2 flex-wrap">
              <Pill>{c('new')} to do</Pill><Pill tone="blue">{c('indeterminate')} in progress</Pill><Pill tone="green">{c('done')} done</Pill>
              {failed > 0 && <Pill tone="red">{failed} failed validation</Pill>}
              <Pill tone="purple">{items.filter(i => !i.validation).length} not validated</Pill>
            </div>
            <div className="space-y-1 max-h-72 overflow-auto">
              {items.sort((a, b) => (a.status_cat === 'indeterminate' ? -1 : 1) - (b.status_cat === 'indeterminate' ? -1 : 1)).map(it => (
                <div key={it.key} className="flex items-center gap-1.5 text-xs">
                  <TypeIcon type={it.type} /><KeyLink k={it.key} base={data.jira_base} />
                  <span className="truncate flex-1" title={it.summary}>{it.summary}</span>
                  <StatusControl it={it} />
                  {it.validation ? <button onClick={() => onOpen(it.validation.id)}><ValidationBadge v={it.validation} /></button>
                    : <button disabled={busy} title="Validate" onClick={() => onValidate(it.key)}><Play className="h-3.5 w-3.5 text-brand-600" /></button>}
                </div>
              ))}
            </div>
          </Card>
        )
      })}
    </div>
  )
}

function Backlog({ list, onOpen }) {
  if (!list.length) return <p className="text-sm text-gray-500 p-4">No validations yet for this version — select items on the board and press “Validate”.</p>
  const order = (v) => (v.status === 'awaiting_approval' ? 0 : ACTIVE.includes(v.status) ? 1 : v.status === 'error' ? 2 : 3)
  return (
    <div className="card divide-y divide-gray-100 dark:divide-slate-800">
      {[...list].sort((a, b) => order(a) - order(b) || b.id - a.id).map(v => (
        <button key={v.id} onClick={() => onOpen(v.id)} className="w-full text-left flex items-center gap-2 px-3 py-2 text-xs hover:bg-gray-50 dark:hover:bg-slate-800/60">
          <span className="text-gray-400 w-10">#{v.id}</span><TypeIcon type={v.issue_type} />
          <span className="font-mono">{v.issue_key}</span><span className="flex-1 truncate">{v.summary}</span>
          <span className="text-gray-500">{v.env_id}</span>
          <ValidationBadge v={v} /><span className="text-gray-400 w-28 text-right">{when(v.updated_at)}</span>
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- validation detail

function CheckEditor({ checks, setChecks, criteria }) {
  const set = (i, k, v) => setChecks(cs => cs.map((c, j) => (j === i ? { ...c, [k]: v } : c)))
  return (
    <div className="space-y-2">
      {checks.map((c, i) => (
        <div key={i} className={`border rounded p-2 text-xs ${c.approved ? 'border-brand-300 dark:border-brand-700' : 'border-gray-200 dark:border-slate-700 opacity-60'}`}>
          <div className="flex items-center gap-2">
            <input type="checkbox" checked={!!c.approved} onChange={e => set(i, 'approved', e.target.checked)} title="Approve this check" />
            <span className="font-mono text-gray-500">{c.id}</span>
            <input className={`${inp} flex-1 text-xs`} value={c.title} onChange={e => set(i, 'title', e.target.value)} />
            <select className={`${inp} text-xs`} value={c.kind} onChange={e => set(i, 'kind', e.target.value)}>
              <option value="ui_auto">UI auto</option><option value="api_auto">API auto</option><option value="manual">Manual</option></select>
            <select className={`${inp} text-xs`} value={c.priority} onChange={e => set(i, 'priority', e.target.value)}>
              {['P0', 'P1', 'P2'].map(p => <option key={p}>{p}</option>)}</select>
            <Pill tone="gray">{c.category}</Pill>
            {c.needs_writes && <Pill tone="amber" title="Creates or edits data (QA-AUTO)">writes</Pill>}
            <button onClick={() => setChecks(cs => cs.filter((_, j) => j !== i))} title="Remove"><Trash2 className="h-3.5 w-3.5 text-gray-400 hover:text-red-500" /></button>
          </div>
          <div className="grid md:grid-cols-2 gap-2 mt-1.5">
            <label className="text-gray-500">Steps (one per line)
              <textarea rows={3} className={`${inp} w-full text-xs mt-0.5`} value={(c.steps || []).join('\n')} onChange={e => set(i, 'steps', e.target.value.split('\n'))} /></label>
            <label className="text-gray-500">Expected
              <textarea rows={3} className={`${inp} w-full text-xs mt-0.5`} value={c.expected} onChange={e => set(i, 'expected', e.target.value)} /></label>
          </div>
          <div className="flex gap-1 mt-1 flex-wrap items-center">
            <span className="text-gray-500">Covers:</span>
            {(criteria || []).map(cr => {
              const on = (c.criterion_ids || []).includes(cr.id)
              return <button key={cr.id} title={cr.text} onClick={() => set(i, 'criterion_ids', on ? c.criterion_ids.filter(x => x !== cr.id) : [...(c.criterion_ids || []), cr.id])}>
                <Pill tone={on ? 'blue' : 'gray'}>{cr.id}</Pill></button>
            })}
          </div>
        </div>
      ))}
      <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => setChecks(cs => [...cs, {
        id: `C${cs.length + 1}`, title: '', criterion_ids: [], kind: 'manual', priority: 'P1', category: 'happy', needs_writes: false, steps: [], expected: '', approved: true,
      }])}><Plus className="h-3 w-3" />Add check</button>
    </div>
  )
}

function ApprovalPanel({ v, onDone }) {
  const [checks, setChecks] = useState(() => JSON.parse(JSON.stringify(v.plan?.checks || [])))
  const [writes, setWrites] = useState(v.allow_writes)
  const approve = useMutation({ mutationFn: () => post(`/validations/${v.id}/approve`, { checks, allow_writes: writes }), onSuccess: onDone })
  const plan = v.plan || {}
  const uncovered = (plan.criteria || []).filter(cr => cr.testable && !checks.some(c => c.approved && (c.criterion_ids || []).includes(cr.id)))
  return (
    <Card title="Approve what will be validated (refiner → test-planner)" icon={Gavel}
      right={<Pill tone={plan.confidence >= 0.7 ? 'green' : 'amber'}>coverage confidence {(plan.confidence ?? 0).toFixed(2)}</Pill>}>
      <p className="text-sm mb-2">{plan.summary}</p>
      <p className="text-xs font-semibold mb-1">Acceptance criteria</p>
      <div className="space-y-1 mb-3">
        {(plan.criteria || []).map(cr => (
          <div key={cr.id} className="text-xs flex gap-2"><Pill tone={cr.testable ? 'blue' : 'gray'}>{cr.id}</Pill>
            <span className="flex-1">{cr.text}<span className="text-gray-400"> — {cr.source}{cr.note ? ` · ${cr.note}` : ''}</span></span></div>
        ))}
      </div>
      {uncovered.length > 0 && <ErrorBox error={`No approved check covers: ${uncovered.map(c => c.id).join(', ')}`} />}
      <p className="text-xs font-semibold mb-1">Proposed checks — edit, untick or add, then approve</p>
      <CheckEditor checks={checks} setChecks={setChecks} criteria={plan.criteria} />
      {(plan.regression_scope || []).length > 0 && <div className="mt-3 text-xs"><b>Regression scope:</b> {plan.regression_scope.join(' · ')}</div>}
      {(plan.questions || []).length > 0 && <div className="mt-1 text-xs text-amber-700 dark:text-amber-300"><b>Open questions:</b> {plan.questions.join(' · ')}</div>}
      <div className="flex items-center gap-3 mt-3">
        <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={writes} onChange={e => setWrites(e.target.checked)} />Allow writes on the environment (QA-AUTO data)</label>
        <div className="flex-1" />
        <button className="btn-primary text-sm flex items-center gap-1" disabled={approve.isPending} onClick={() => approve.mutate()}>
          {approve.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
          Approve {checks.filter(c => c.approved).length} checks &amp; run</button>
      </div>
      <ErrorBox error={approve.error} />
    </Card>
  )
}

function BugDialog({ v, bug, index, onClose, onFiled }) {
  const desc = bug ? [
    `Found by AI validation #${v.id} of ${v.issue_key} on ${v.result?.env?.name || v.env_id} (${v.result?.env?.url || ''}).`, '',
    'Steps to reproduce:', ...(bug.steps || []).map((s, i) => `${i + 1}. ${s}`), '',
    `Expected: ${bug.expected}`, `Actual: ${bug.actual}`, '',
    'Evidence:', ...(bug.evidence || []).map(e => `- ${e}`),
  ].join('\n') : ''
  const [form, setForm] = useState({ summary: bug?.title || '', description: desc, priority: { critical: 'Highest', high: 'High', medium: 'Medium', low: 'Low' }[bug?.severity] || '', fix_version: v.version || '', attach_screenshot: true })
  const file = useMutation({ mutationFn: () => post(`/validations/${v.id}/bugs`, { ...form, bug_index: index }), onSuccess: onFiled })
  const set = (k, val) => setForm(f => ({ ...f, [k]: val }))
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="card p-4 w-full max-w-2xl space-y-2" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2"><Bug className="h-4 w-4 text-red-500" /><h3 className="font-semibold flex-1">New TMT0 bug — review before creating</h3><button onClick={onClose}><X className="h-4 w-4" /></button></div>
        <label className="text-xs block">Summary<input className={`${inp} w-full mt-0.5`} value={form.summary} onChange={e => set('summary', e.target.value)} /></label>
        <label className="text-xs block">Description<textarea rows={12} className={`${inp} w-full mt-0.5 font-mono text-xs`} value={form.description} onChange={e => set('description', e.target.value)} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs">Priority<select className={`${inp} w-full mt-0.5`} value={form.priority} onChange={e => set('priority', e.target.value)}>
            <option value="">(default)</option>{['Highest', 'High', 'Medium', 'Low', 'Lowest'].map(p => <option key={p}>{p}</option>)}</select></label>
          <label className="text-xs">Fix version<input className={`${inp} w-full mt-0.5`} value={form.fix_version} onChange={e => set('fix_version', e.target.value)} /></label>
        </div>
        {bug?.shot && <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={form.attach_screenshot} onChange={e => set('attach_screenshot', e.target.checked)} />Attach the screenshot of the failing step
          <a href={shotUrl(bug.shot)} target="_blank" rel="noreferrer" className="text-brand-600 underline">view</a></label>}
        <p className="text-[11px] text-gray-500">Creates a Bug in TMT0 linked (Relates) to {v.issue_key}. Nothing is sent until you press Create.</p>
        <ErrorBox error={file.error} />
        <div className="flex justify-end gap-2"><button className="btn-secondary text-sm" onClick={onClose}>Cancel</button>
          <button className="btn-primary text-sm flex items-center gap-1" disabled={file.isPending || !form.summary.trim()} onClick={() => file.mutate()}>
            {file.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Create in Jira</button></div>
      </div>
    </div>
  )
}

function JiraPanel({ v, refetch }) {
  const tq = useQuery({ queryKey: ['vv-transitions', v.issue_key, v.jira?.length], queryFn: () => get(`/issues/${v.issue_key}/transitions`) })
  const res = v.result || {}
  const [tid, setTid] = useState('')
  const [comment, setComment] = useState(res.jira_comment || '')
  const [withComment, setWithComment] = useState(true)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    if (!tq.data || tid) return
    const want = (res.suggested_status?.status || '').toLowerCase()
    const m = tq.data.find(t => (t.to_status || '').toLowerCase() === want) || tq.data.find(t => want && (t.to_status || t.name).toLowerCase().includes(want))
    if (m) setTid(m.id)
  }, [tq.data])
  useEffect(() => { setComment(res.jira_comment || '') }, [res.jira_comment])
  const move = useMutation({ mutationFn: () => post(`/validations/${v.id}/transition`, { transition_id: tid, comment: withComment ? comment : '' }), onSuccess: () => { setConfirm(false); refetch() } })
  const onlyComment = useMutation({ mutationFn: () => post(`/validations/${v.id}/comment`, { text: comment }), onSuccess: refetch })
  const target = tq.data?.find(t => t.id === tid)
  return (
    <Card title={`Jira — ${v.issue_key}`} icon={ArrowRightLeft} right={v.issue?.status && <Pill tone="blue">now: {v.issue.status}</Pill>}>
      {res.suggested_status && <p className="text-xs mb-2">AI suggests <b>{res.suggested_status.status}</b> — {res.suggested_status.reason}</p>}
      <div className="flex gap-2 items-center flex-wrap">
        <select className={`${inp} text-sm`} value={tid} onChange={e => { setTid(e.target.value); setConfirm(false) }}>
          <option value="">Choose a transition…</option>
          {(tq.data || []).map(t => <option key={t.id} value={t.id}>{t.name} → {t.to_status}</option>)}
        </select>
        <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={withComment} onChange={e => setWithComment(e.target.checked)} />add the validation comment</label>
        {!confirm
          ? <button className="btn-primary text-sm" disabled={!tid} onClick={() => setConfirm(true)}>Change status…</button>
          : <span className="flex items-center gap-2 text-xs bg-amber-50 dark:bg-amber-900/20 border border-amber-300 rounded px-2 py-1">
              Move {v.issue_key} to <b>{target?.to_status}</b> in Jira?
              <button className="btn-primary text-xs" disabled={move.isPending} onClick={() => move.mutate()}>{move.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Yes, move it'}</button>
              <button className="btn-secondary text-xs" onClick={() => setConfirm(false)}>Cancel</button></span>}
      </div>
      <textarea rows={4} className={`${inp} w-full text-xs mt-2 font-mono`} value={comment} onChange={e => setComment(e.target.value)} placeholder="Validation comment for the ticket" />
      <button className="btn-secondary text-xs mt-1 flex items-center gap-1" disabled={!comment.trim() || onlyComment.isPending} onClick={() => onlyComment.mutate()}>
        <MessageSquare className="h-3 w-3" />Post only the comment</button>
      <ErrorBox error={tq.error || move.error || onlyComment.error} />
      {(v.jira || []).length > 0 && <div className="mt-2 text-xs text-gray-500 space-y-0.5">
        {v.jira.map((j, i) => <p key={i}>✔ {when(j.at)} — {j.action === 'transition' ? `moved to ${j.to}${j.comment ? ' (+comment)' : ''}` : j.action === 'bug' ? `bug ${j.key} created` : 'comment posted'}</p>)}</div>}
    </Card>
  )
}

// Why a check ended the way it did, in plain words — and who has to act.
const CAUSE = {
  product_bug: { label: 'Product bug', tone: 'red', means: 'The product really behaves wrong. This is a finding for Dev.', who: 'Dev' },
  ok: { label: 'Works', tone: 'green', means: 'The product does what the story says.', who: null },
  environment: { label: 'Environment problem', tone: 'blue', means: 'The environment had server errors or logged the test out, so the product could not be checked.', who: 'Environment owner / DevOps, then re-run' },
  script_issue: { label: 'Test problem', tone: 'amber', means: 'Our automated test broke (it could not find or click something). The product was NOT really tested, so this says nothing about the product.', who: 'QA: fix the test and re-run' },
  test_data: { label: 'Missing info or data', tone: 'purple', means: 'We do not know where or with what data to test this.', who: 'Product / Dev: say where it is or what data to use' },
  blocked_by_guard: { label: 'Needs writes', tone: 'gray', means: 'The check has to save data, but writes were turned off.', who: 'Re-run with "Allow writes"' },
  manual: { label: 'Manual check', tone: 'purple', means: 'A person has to check this by hand.', who: 'QA' },
}
const CAUSE_ORDER = ['product_bug', 'ok', 'environment', 'script_issue', 'test_data', 'blocked_by_guard', 'manual']
const causeOf = (c) => (c.status === 'passed' ? 'ok' : c.status === 'manual' || c.classification === 'manual' ? 'manual'
  : CAUSE[c.classification] ? c.classification : 'script_issue')
const firstSentence = (t) => ((t || '').replace(/\[(Certain|Likely|Guessing)\]\s*/g, '').match(/^.*?[.!?](\s|$)/) || [t || ''])[0].trim()
const BAR = { red: 'bg-red-500', green: 'bg-green-500', blue: 'bg-blue-500', amber: 'bg-amber-400', purple: 'bg-purple-400', gray: 'bg-gray-400' }

function CheckRow({ c, check, v, manual }) {
  const [open, setOpen] = useState(false)
  const isManual = check?.kind === 'manual' || c.status === 'manual'
  return (
    <div className="text-xs py-1.5 border-t border-gray-100 dark:border-slate-800">
      <div className="flex items-start gap-2">
        <span className="font-mono text-gray-500 w-8 shrink-0">{c.id}</span>
        <div className="flex-1 min-w-0">
          <p className="font-medium">{check?.title || c.id}</p>
          <p className="text-gray-700 dark:text-slate-200">{c.plain || firstSentence(c.evidence)}</p>
          {open && <p className="mt-1 text-gray-500 whitespace-pre-wrap">{c.evidence}</p>}
        </div>
        {c.shot && <a href={shotUrl(c.shot)} target="_blank" rel="noreferrer" title="Screenshot of the moment it stopped"><ImageIcon className="h-4 w-4 text-brand-600" /></a>}
        <button className="text-[11px] text-brand-600 whitespace-nowrap" onClick={() => setOpen(o => !o)}>{open ? 'less' : 'details'}</button>
      </div>
      {isManual && (
        <div className="ml-10 mt-1 flex gap-1 items-center">
          <span className="text-gray-500">Your result:</span>
          {['passed', 'failed', 'blocked'].map(s => <button key={s} onClick={() => manual.mutate({ check_id: c.id, status: s, note: v.manual?.[c.id]?.note || '' })}>
            <Pill tone={v.manual?.[c.id]?.status === s ? CHECK_TONE[s] : 'gray'}>{s}</Pill></button>)}
          <input className={`${inp} text-xs flex-1`} placeholder="note" defaultValue={v.manual?.[c.id]?.note || ''}
            onBlur={e => v.manual?.[c.id] && manual.mutate({ check_id: c.id, status: v.manual[c.id].status, note: e.target.value })} />
        </div>)}
    </div>
  )
}

function ResultPanel({ v, refetch }) {
  const res = v.result
  const [bugIdx, setBugIdx] = useState(null)
  const manual = useMutation({ mutationFn: (b) => post(`/validations/${v.id}/manual`, b), onSuccess: refetch })
  const rejudge = useMutation({ mutationFn: () => post(`/validations/${v.id}/rejudge`), onSuccess: refetch })
  if (!res) return null
  const [label, tone] = VERDICT[res.verdict] || [res.verdict, 'gray']
  const checks = Object.fromEntries((v.plan?.checks || []).map(c => [c.id, c]))
  const toneBg = { green: 'bg-green-50 border-green-300 dark:bg-green-900/20', red: 'bg-red-50 border-red-300 dark:bg-red-900/20', amber: 'bg-amber-50 border-amber-300 dark:bg-amber-900/20', gray: 'bg-gray-50 border-gray-300 dark:bg-slate-800' }[tone]
  const groups = CAUSE_ORDER.map(k => ({ k, ...CAUSE[k], items: res.checks.filter(c => causeOf(c) === k) })).filter(g => g.items.length)
  const total = res.checks.length || 1
  const tested = res.checks.filter(c => ['ok', 'product_bug'].includes(causeOf(c))).length
  return (
    <>
      <div className={`rounded border p-3 ${toneBg}`}>
        <div className="flex items-center gap-2"><Pill tone={tone}>{label}</Pill>
          <span className="font-semibold text-sm flex-1">{res.headline}</span>
          <Pill tone={res.confidence >= 0.7 ? 'green' : 'amber'} title="How sure the AI is about this verdict (below 0.70 means a person must look)">AI is {res.confidence >= 0.7 ? 'sure' : 'not sure'} · {(res.confidence ?? 0).toFixed(2)}</Pill></div>

        <p className="text-xs font-semibold mt-3 text-gray-500 uppercase tracking-wide">In simple words</p>
        <p className="text-sm">{res.plain_summary || `${tested} of ${res.checks.length} checks really tested the product.`}</p>
        <div className="flex h-2.5 rounded overflow-hidden mt-2 bg-gray-200 dark:bg-slate-700">
          {groups.map(g => <div key={g.k} className={BAR[g.tone]} style={{ width: `${(g.items.length / total) * 100}%` }} title={`${g.label}: ${g.items.length}`} />)}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 mt-1.5 text-xs">
          {groups.map(g => <span key={g.k} className="flex items-center gap-1"><span className={`inline-block h-2.5 w-2.5 rounded-sm ${BAR[g.tone]}`} /><b>{g.items.length}</b> {g.label}</span>)}
        </div>
        <p className="text-xs mt-1 text-gray-600 dark:text-slate-300"><b>{tested} of {res.checks.length}</b> checks actually tested the product{tested < res.checks.length ? '; the others stopped before reaching it (see why below).' : '.'}</p>

        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-brand-600">Technical details{res.escalation ? ' and what a person needs to confirm' : ''}</summary>
          <p className="mt-1 whitespace-pre-wrap text-gray-700 dark:text-slate-300">{res.summary}</p>
          {res.escalation && <div className="mt-2 flex gap-1 text-amber-800 dark:text-amber-300"><AlertTriangle className="h-4 w-4 shrink-0" /><span><b>The AI is not sure (below 0.70). A person should confirm:</b> {res.escalation}</span></div>}
        </details>
        <p className="text-[11px] text-gray-500 mt-1">{res.env?.name} · {res.env?.url} · {when(res.generated_at)}</p>
      </div>

      <Card title="Checks — grouped by why" icon={ListChecks} right={<button className="btn-secondary text-xs flex items-center gap-1" disabled={rejudge.isPending} onClick={() => rejudge.mutate()} title="Re-write the verdict from the existing runs and your manual results">
        <Gavel className="h-3 w-3" />Re-judge</button>}>
        <div className="space-y-3">
          {groups.map(g => (
            <div key={g.k} className="rounded border border-gray-200 dark:border-slate-700">
              <div className="px-2 py-1.5 bg-gray-50 dark:bg-slate-800/70 text-xs">
                <div className="flex items-center gap-2"><Pill tone={g.tone}>{g.label}</Pill><b>{g.items.length} check{g.items.length > 1 ? 's' : ''}</b>
                  {g.who && <span className="ml-auto text-gray-600 dark:text-slate-300">Who acts: <b>{g.who}</b></span>}</div>
                <p className="text-gray-600 dark:text-slate-300 mt-0.5">{g.means}</p>
              </div>
              <div className="px-2">{g.items.map(c => <CheckRow key={c.id} c={c} check={checks[c.id]} v={v} manual={manual} />)}</div>
            </div>
          ))}
        </div>
        <ErrorBox error={manual.error || rejudge.error} />
      </Card>

      {(res.coverage || []).length > 0 && (
        <Card title={v.kind === 'story' ? 'Coverage of intent (gap-analyzer)' : 'Expected fixed behaviour'} icon={CheckCircle2}>
          <table className="w-full text-xs"><thead><tr className="text-left text-gray-500"><th className="py-1 w-16">Criterion</th><th>Text</th><th className="w-24">Status</th><th className="w-24">Checks</th><th>Evidence</th></tr></thead>
            <tbody>{res.coverage.map(r => (
              <tr key={r.criterion_id} className="border-t border-gray-100 dark:border-slate-800 align-top">
                <td className="py-1 font-mono">{r.criterion_id}</td><td className="pr-2">{r.text}</td>
                <td><Pill tone={COV_TONE[r.status]}>{r.status.replace('_', ' ')}</Pill></td>
                <td className="font-mono">{(r.checks || []).join(', ')}</td><td className="text-gray-600 dark:text-slate-300">{r.evidence}</td></tr>))}</tbody></table>
        </Card>)}

      <Card title={`Bugs found (${res.bugs.length})`} icon={Bug}>
        {!res.bugs.length && <p className="text-xs text-gray-500">No product bugs were found in this validation.</p>}
        <div className="space-y-2">
          {res.bugs.map((b, i) => (
            <div key={i} className="border border-red-200 dark:border-red-900 rounded p-2 text-xs">
              <div className="flex items-center gap-2"><Pill tone={b.severity === 'critical' || b.severity === 'high' ? 'red' : 'amber'}>{b.severity}</Pill>
                <span className="font-semibold flex-1">{b.title}</span>
                {b.shot && <a href={shotUrl(b.shot)} target="_blank" rel="noreferrer"><ImageIcon className="h-4 w-4 text-brand-600" /></a>}
                {b.bug_key ? <a className="text-brand-600 underline font-mono" target="_blank" rel="noreferrer" href={`${v.issue?.url?.split('/browse/')[0]}/browse/${b.bug_key}`}>{b.bug_key}</a>
                  : <button className="btn-primary text-[11px] px-2 py-0.5" onClick={() => setBugIdx(i)}>Open bug in Jira…</button>}
              </div>
              <p className="mt-1"><b>Expected:</b> {b.expected}</p><p><b>Actual:</b> {b.actual}</p>
            </div>
          ))}
        </div>
        <button className="btn-secondary text-xs mt-2 flex items-center gap-1" onClick={() => setBugIdx(-1)}><Plus className="h-3 w-3" />New bug manually</button>
      </Card>
      {bugIdx !== null && <BugDialog v={v} index={bugIdx >= 0 ? bugIdx : null} bug={bugIdx >= 0 ? res.bugs[bugIdx] : null}
        onClose={() => setBugIdx(null)} onFiled={() => { setBugIdx(null); refetch() }} />}

      {(res.next_steps || []).length > 0 && <Card title="Next steps" icon={ChevronRight}><ul className="text-xs list-disc ml-4 space-y-0.5">{res.next_steps.map((s, i) => <li key={i}>{s}</li>)}</ul></Card>}
      <JiraPanel v={v} refetch={refetch} />
    </>
  )
}

function Diagnosis({ v }) {
  const d = v.analysis?.diagnosis
  if (!d) return null
  const fs = { fixed_in_branch: 'green', fixed_not_in_branch: 'amber', partially_fixed: 'amber', not_fixed: 'red', cannot_tell: 'gray' }
  return (
    <Card title="Debugger diagnosis" icon={Cpu} right={<Pill tone={fs[d.fix_status.verdict]}>code: {d.fix_status.verdict.replace(/_/g, ' ')}</Pill>}>
      <p className="text-sm">{d.understanding}</p>
      <div className="grid md:grid-cols-2 gap-3 mt-2 text-xs">
        <div><p className="font-semibold">Reproduction</p><ol className="list-decimal ml-4">{d.reproduction.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <p className="mt-1"><b>Expected when fixed:</b> {d.expected_fixed_behaviour}</p></div>
        <div><p className="font-semibold">Root cause — {d.root_cause.layer} ({d.root_cause.confidence.toFixed(2)})</p><p>{d.root_cause.explanation}</p>
          {d.root_cause.locations.map((l, i) => <p key={i} className="font-mono text-[11px] text-brand-600">{l.repo}:{l.path}:{l.line} <span className="text-gray-500 font-sans">— {l.why}</span></p>)}</div>
      </div>
      <p className="text-xs mt-2"><b>Fix status:</b> {d.fix_status.explanation} {d.fix_status.commits.length > 0 && <span className="font-mono">({d.fix_status.commits.join(', ')})</span>}</p>
      {d.hypotheses.length > 0 && <div className="text-xs mt-2"><p className="font-semibold">Hypotheses</p>{d.hypotheses.map((h, i) => <p key={i}><Pill tone={h.tag === 'Certain' ? 'green' : h.tag === 'Likely' ? 'blue' : 'amber'}>{h.tag}</Pill> {h.text} <span className="text-gray-500">— {h.evidence}</span></p>)}</div>}
      {d.blast_radius.length > 0 && <p className="text-xs mt-2"><b>Blast radius:</b> {d.blast_radius.join(' · ')}</p>}
      {d.db_change && <p className="text-xs mt-1 text-amber-700"><AlertTriangle className="inline h-3 w-3" /> Cause involves DB structure/config — DBA gate applies.</p>}
    </Card>
  )
}

function ValidationDrawer({ id, onClose }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['vv', id], queryFn: () => get(`/validations/${id}`),
    refetchInterval: (query) => (ACTIVE.includes(query.state.data?.status) ? 3000 : false) })
  const rerun = useMutation({ mutationFn: () => post(`/validations/${id}/rerun`), onSuccess: () => q.refetch() })
  const del = useMutation({ mutationFn: () => api.delete(`/validations/${id}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['vv-list'] }); qc.invalidateQueries({ queryKey: ['vv-board'] }); onClose() } })
  const [showScript, setShowScript] = useState(false)
  const v = q.data
  useEffect(() => { if (v && !ACTIVE.includes(v.status)) { qc.invalidateQueries({ queryKey: ['vv-board'] }); qc.invalidateQueries({ queryKey: ['vv-list'] }) } }, [v?.status])
  const refetch = () => { q.refetch(); qc.invalidateQueries({ queryKey: ['vv-board'] }) }
  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex justify-end" onClick={onClose}>
      <div className="w-full max-w-4xl h-full overflow-auto bg-gray-50 dark:bg-slate-900 p-4 space-y-3 shadow-xl" onClick={e => e.stopPropagation()}>
        {!v ? <Loader2 className="h-6 w-6 animate-spin" /> : <>
          <div className="flex items-center gap-2">
            <TypeIcon type={v.issue_type} />
            <a className="font-mono text-brand-600 hover:underline" href={v.issue?.url || '#'} target="_blank" rel="noreferrer">{v.issue_key}</a>
            <h2 className="font-semibold flex-1 truncate">{v.summary}</h2>
            <Pill tone={STATUS_TONE[v.status]}>{ACTIVE.includes(v.status) && <Loader2 className="inline h-3 w-3 animate-spin mr-1" />}{STATUS_LABEL[v.status] || v.status}</Pill>
            <button onClick={onClose}><X className="h-5 w-5" /></button>
          </div>
          <div className="flex gap-2 flex-wrap text-xs text-gray-500 items-center">
            <span>#{v.id}</span><span>· {v.kind}</span><span>· env <b>{v.env_id}</b></span><span>· branch {v.branch || '—'}</span><span>· version {v.version || '—'}</span>
            <span>· {v.allow_writes ? 'writes allowed (QA-AUTO)' : 'read-only'}</span>
            {v.framework && <span>· k1-core v{v.framework.version} ({v.framework.source})</span>}
            <div className="flex-1" />
            {!ACTIVE.includes(v.status) && <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => rerun.mutate()} disabled={rerun.isPending}><RotateCcw className="h-3 w-3" />Run again</button>}
            {!ACTIVE.includes(v.status) && <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => window.confirm('Delete this validation record?') && del.mutate()}><Trash2 className="h-3 w-3" />Delete</button>}
          </div>
          <ErrorBox error={rerun.error || del.error} />

          <Card title="Progress" icon={Server}>
            <div className="text-xs font-mono space-y-0.5 max-h-48 overflow-auto">
              {(v.progress || []).map((p, i) => <p key={i}><span className="text-gray-400">{new Date(p.at).toLocaleTimeString()}</span> {p.text}</p>)}
              {!v.progress?.length && <p className="text-gray-400">queued…</p>}
            </div>
            {(v.runs || []).length > 0 && <div className="mt-2 flex gap-2 flex-wrap text-xs">{v.runs.map(r => (
              <Pill key={r.run_id} tone={r.status === 'passed' ? 'green' : r.status === 'failed' ? 'red' : 'blue'}>run #{r.run_id} · {r.status}{r.tests ? ` · ${r.tests.filter(t => t.ok).length}/${r.tests.length}` : ''}</Pill>))}</div>}
          </Card>

          {v.status === 'awaiting_approval' && <ApprovalPanel key={v.plan?.proposed_at} v={v} onDone={() => q.refetch()} />}
          <Diagnosis v={v} />
          {v.status === 'done' && <ResultPanel v={v} refetch={refetch} />}
          {v.plan?.script && <Card title="Playwright script" icon={Code2} right={<button className="text-xs underline" onClick={() => setShowScript(s => !s)}>{showScript ? 'hide' : 'show'}</button>}>
            {showScript && <pre className="bg-slate-950 text-slate-200 text-[11px] rounded p-2 overflow-auto max-h-96">{v.plan.script}</pre>}</Card>}
        </>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- page

export default function VersionValidationPage() {
  const qc = useQueryClient()
  const saved = JSON.parse(localStorage.getItem(LS) || '{}')
  const [product, setProduct] = useState(saved.product || 'classic')
  // version + environment are remembered per product (old prefs were classic-only)
  const [perProduct, setPerProduct] = useState(saved.perProduct || { classic: { version: saved.version || '', envId: saved.envId || '' }, nextgen: { version: '', envId: '' } })
  const version = perProduct[product]?.version || ''
  const envId = perProduct[product]?.envId || ''
  const setVersion = (v) => setPerProduct(p => ({ ...p, [product]: { ...p[product], version: v } }))
  const setEnvId = (v) => setPerProduct(p => ({ ...p, [product]: { ...p[product], envId: v } }))
  const [writes, setWrites] = useState(saved.writes ?? true)
  const [view, setView] = useState(saved.view || 'bugs')
  const [filters, setFilters] = useState({ type: 'all', cat: 'all', val: 'all', text: '' })
  const [selected, setSelected] = useState(new Set())
  const [openId, setOpenId] = useState(null)
  useEffect(() => { localStorage.setItem(LS, JSON.stringify({ product, perProduct, writes, view })) }, [product, perProduct, writes, view])
  useEffect(() => { setFilters(f => ({ ...f, cat: 'all' })) }, [product])

  const fwQ = useQuery({ queryKey: ['vv-fw'], queryFn: () => get('/framework') })
  const envQ = useQuery({ queryKey: ['vv-envs', product], queryFn: () => get('/environments', { product }) })
  const verQ = useQuery({ queryKey: ['vv-versions', product], queryFn: () => get('/versions', { product }) })
  const boardQ = useQuery({ queryKey: ['vv-board', product, version], queryFn: () => get('/board', { version, product }), enabled: !!version, refetchInterval: 20000 })
  const parQ = useQuery({ queryKey: ['vv-par'], queryFn: () => get('/parallel'), refetchInterval: 5000 })
  const setPar = useMutation({ mutationFn: (limit) => put('/parallel', { limit }), onSuccess: (d) => qc.setQueryData(['vv-par'], d) })
  const listQ = useQuery({ queryKey: ['vv-list', version], queryFn: () => get('/validations', { version }), enabled: !!version, refetchInterval: 10000 })
  useEffect(() => { if (envQ.data?.length && !envQ.data.some(e => e.id === envId)) setEnvId(envQ.data[0].id) }, [envQ.data, product])
  useEffect(() => { setSelected(new Set()) }, [version, product])

  const refresh = useMutation({ mutationFn: () => get('/board', { version, product, refresh: true }), onSuccess: (d) => qc.setQueryData(['vv-board', product, version], d) })
  const startMany = useMutation({
    mutationFn: (keys) => post('/validations/bulk', { issue_keys: keys, env_id: envId, version, allow_writes: writes, parallel: parQ.data?.limit }),
    onSuccess: (d) => {
      setSelected(new Set()); qc.invalidateQueries({ queryKey: ['vv-board'] }); qc.invalidateQueries({ queryKey: ['vv-list'] }); qc.invalidateQueries({ queryKey: ['vv-par'] })
      if (d.started.length === 1 && !d.errors.length) setOpenId(d.started[0].id)
    },
  })
  const data = boardQ.data
  const fw = fwQ.data
  const list = listQ.data || []
  const pending = list.filter(v => v.status === 'awaiting_approval').length
  const running = list.filter(v => ACTIVE.includes(v.status)).length
  const envName = envQ.data?.find(e => e.id === envId)?.name
  const runAllItems = useMemo(() => !data ? []
    : (view === 'bugs' ? bugsVisible(data, filters) : view === 'board' ? data.items.filter(it => boardVisible(it, filters)) : []).filter(runnable), [data, filters, view])
  const runAllKeys = runAllItems.map(i => i.key)
  const runAllRerun = runAllItems.filter(i => i.validation).length

  return (
    <div className="flex-1 overflow-auto">
      <Header title={`Version Validation — ${PRODUCTS[product].title}`} onRefresh={() => version && refresh.mutate()} isRefreshing={refresh.isPending} lastRefresh={data?.built_at} />
      <div className="p-6 space-y-4">
        <div className="card p-3 flex flex-wrap gap-3 items-end">
          <div className="text-xs">Product
            <div className="flex mt-0.5 rounded border border-gray-300 dark:border-slate-600 overflow-hidden">
              {Object.entries(PRODUCTS).map(([k, p]) => (
                <button key={k} onClick={() => setProduct(k)} title={p.sub}
                  className={`px-3 py-1 text-sm ${product === k ? 'bg-brand-600 text-white' : 'bg-white dark:bg-slate-800 hover:bg-gray-50 dark:hover:bg-slate-700'}`}>
                  {p.label} <span className={`text-[10px] ${product === k ? 'text-white/80' : 'text-gray-400'}`}>{p.sub}</span></button>))}
            </div></div>
          <label className="text-xs">Version
            <select className={`${inp} block mt-0.5 min-w-[14rem]`} value={version} onChange={e => setVersion(e.target.value)}>
              <option value="">Choose a version…</option>
              {(verQ.data || []).map(v => <option key={v.id} value={v.name}>{v.name}{v.released ? ' (released)' : ''}</option>)}
            </select></label>
          <label className="text-xs">Environment
            <select className={`${inp} block mt-0.5 min-w-[14rem]`} value={envId} onChange={e => setEnvId(e.target.value)}>
              {(envQ.data || []).map(e => <option key={e.id} value={e.id}>{e.name} — {e.url}</option>)}
            </select></label>
          <label className="text-xs flex items-center gap-1 mb-1.5"><input type="checkbox" checked={writes} onChange={e => setWrites(e.target.checked)} />Allow writes (QA-AUTO)</label>
          <div className="flex-1" />
          {fw && <div className="text-xs text-right" title={`${fw.root}\n${fw.skills.map(s => `• ${s.name}`).join('\n')}`}>
            <p className="flex items-center gap-1 justify-end"><Cpu className="h-3.5 w-3.5 text-brand-600" />K1 AI-Dev framework <b>k1-core v{fw.version}</b> <Pill tone={fw.source === 'installed' ? 'green' : 'amber'}>{fw.source}</Pill></p>
            <p className="text-gray-500">{fw.skills.map(s => s.name).join(' · ')} · confidence floor {fw.confidence_floor}</p>
            {fw.missing.length > 0 && <p className="text-red-600">missing: {fw.missing.join(', ')}</p>}
          </div>}
        </div>
        <ErrorBox error={verQ.error || envQ.error || (envQ.data && !envQ.data.length && (product === 'nextgen'
          ? 'No NextGen environment — set the environment URL and QA account in NextGen QA Hub → Settings'
          : 'No environments — add one in Bug Validation → Settings'))} />

        {!version ? <Card><p className="text-sm text-gray-500">Choose a version to see its epics, stories and bugs.</p></Card> : <>
          <div className="flex items-center gap-2 flex-wrap">
            {[['bugs', `All bugs (${data?.counts.bugs ?? '…'})`, Bug], ['board', 'Board', Layers], ['daily', 'Daily — by developer', Users], ['backlog', `AI validation backlog (${list.length})`, ListChecks]].map(([k, l, I]) => (
              <button key={k} onClick={() => setView(k)} className={`text-sm px-3 py-1.5 rounded flex items-center gap-1 ${view === k ? 'bg-brand-600 text-white' : 'bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700'}`}><I className="h-4 w-4" />{l}</button>))}
            {pending > 0 && <Pill tone="purple">{pending} waiting for your approval</Pill>}
            {running > 0 && <Pill tone="blue"><Loader2 className="inline h-3 w-3 animate-spin mr-1" />{running} running</Pill>}
            <div className="flex-1" />
            {data && <span className="text-xs text-gray-500">{data.counts.epics} epics · {data.counts.stories} stories · {data.counts.bugs} bugs · {data.counts.tasks} tasks
              {product === 'nextgen' && <> · <b className="text-blue-700 dark:text-blue-300">{data.counts.ready_for_test ?? 0} ready for test</b></>}</span>}
          </div>

          {(view === 'board' || view === 'bugs') && <div className="flex gap-2 flex-wrap items-center text-xs">
            {view === 'board' && <select className={inp} value={filters.type} onChange={e => setFilters(f => ({ ...f, type: e.target.value }))}>{TYPE_OPTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
            <select className={inp} value={filters.cat} onChange={e => setFilters(f => ({ ...f, cat: e.target.value }))}>
              {product === 'nextgen'
                ? <><option value="all">Any status</option><option value="dev">Still with dev (before Inspection)</option><option value="rft">Ready for test (Inspection)</option><option value="done">Done</option></>
                : <><option value="all">Any status</option><option value="new">To do</option><option value="indeterminate">In progress</option><option value="done">Done</option></>}</select>
            <select className={inp} value={filters.val} onChange={e => setFilters(f => ({ ...f, val: e.target.value }))}><option value="all">Any validation</option><option value="none">Not validated</option><option value="any">Validated</option><option value="failed">Failed validation</option></select>
            <input className={`${inp} w-56`} placeholder="search key, text, assignee…" value={filters.text} onChange={e => setFilters(f => ({ ...f, text: e.target.value }))} />
            <div className="flex-1" />
            <label className="flex items-center gap-1" title="How many validations run at the same time on the environment; the rest wait in the queue">Run in parallel
              <select className={inp} value={parQ.data?.limit || 4} onChange={e => setPar.mutate(+e.target.value)}>{Array.from({ length: parQ.data?.max || 8 }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}</select>
              {parQ.data && (parQ.data.active > 0 || parQ.data.waiting > 0) && <span className="text-gray-500">{parQ.data.active} running · {parQ.data.waiting} waiting</span>}</label>
            {runAllKeys.length > 0 && <button className="btn-primary text-sm flex items-center gap-1" disabled={startMany.isPending || !envId}
              title="Validate everything the current filters show (items already running are skipped)"
              onClick={() => window.confirm(`Run all ${runAllKeys.length} shown item(s) on ${envName}${writes ? ' (writes allowed)' : ' (read-only)'}?\n`
                + `${runAllRerun} already have a validation and will run again. They run ${parQ.data?.limit || 4} at a time; the rest wait in the queue.`) && startMany.mutate(runAllKeys)}>
              {startMany.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />}Run all ({runAllKeys.length})</button>}
            {selected.size > 0 && <button className="btn-secondary text-sm" onClick={() => setSelected(new Set())}>Clear</button>}
            {selected.size > 0 && <button className="btn-primary text-sm flex items-center gap-1" disabled={startMany.isPending || !envId} onClick={() => startMany.mutate([...selected])}>
              {startMany.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}Validate {selected.size} selected in parallel on {envQ.data?.find(e => e.id === envId)?.name}</button>}
          </div>}
          <ErrorBox error={boardQ.error || startMany.error || (startMany.data?.errors?.length ? startMany.data.errors.map(e => `${e.key}: ${e.error}`).join(' · ') : null)} />
          {boardQ.isLoading && <Loader2 className="h-6 w-6 animate-spin" />}
          {data && view === 'bugs' && <AllBugs data={data} filters={filters} selected={selected} setSelected={setSelected} onOpen={setOpenId} onValidate={(k) => startMany.mutate([k])} busy={startMany.isPending} />}
          {data && view === 'board' && <Board data={data} filters={filters} selected={selected} setSelected={setSelected} onOpen={setOpenId} onValidate={(k) => startMany.mutate([k])} onValidateMany={(ks) => startMany.mutate(ks)} busy={startMany.isPending} />}
          {data && view === 'daily' && <Daily data={data} onOpen={setOpenId} onValidate={(k) => startMany.mutate([k])} busy={startMany.isPending} />}
          {view === 'backlog' && <Backlog list={list} onOpen={setOpenId} />}
          <p className="text-[11px] text-gray-500">{product === 'nextgen' && <><b>NextGen:</b> Jira K1NG on the k1-ng-dev environment; the debugger reads the monorepo's deployed branch and checks whether the fix commits are in the running build; Inspection = ready for test. </>}
            Bugs: intake → debugger (code on the release branch + reproduction check) → run on the environment → tester triage (one auto-repair of script issues) → verdict.
            Stories: refiner + test-planner propose checks → <b>you approve</b> → run → gap-analyzer coverage matrix. Jira status changes and new bugs happen only when you confirm them.</p>
        </>}
      </div>
      {openId && <ValidationDrawer id={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}
