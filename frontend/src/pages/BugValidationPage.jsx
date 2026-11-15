import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { Header } from '../components/layout/Header'
import { BASE_URL } from '../services/api'
import {
  BugPlay, Plus, Loader2, Upload, Trash2, Sparkles, Send, Paperclip, Play, Settings, GitBranch, RefreshCw, X,
  CheckCircle2, XCircle, ExternalLink, Copy, Wand2, FileText, Server, MessageSquare, Code2, ListChecks,
} from 'lucide-react'

// Classic K1 (web client + BFF): bug validation against the release branch and a predefined environment
const api = axios.create({ baseURL: `${BASE_URL}/bug-validation`, timeout: 600000 })
const get = (u, p) => api.get(u, { params: p }).then(r => r.data)
const post = (u, b) => api.post(u, b).then(r => r.data)
const errText = (e) => e?.response?.data?.detail || e?.message || String(e)
const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '—')
const STATUS = { good: '#0ca30c', critical: '#d03b3b' }
const inp = 'border border-gray-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-sm'

const FIX_VERDICT = {
  fixed_in_branch: ['Fixed in this branch', 'green'], fixed_not_in_branch: ['Fixed — but not in this branch', 'amber'],
  partially_fixed: ['Partially fixed', 'amber'], not_fixed: ['Not fixed', 'red'], cannot_tell: ['Cannot tell from the code', 'gray'],
}
const RUN_VERDICT = {
  fixed: ['Validated — fixed', 'green'], still_reproduces: ['Still reproduces', 'red'], script_problem: ['Script problem', 'amber'],
  environment: ['Environment issue', 'blue'], inconclusive: ['Inconclusive', 'gray'],
}
const OPT_TONE = { ui_playwright: 'purple', manual: 'gray', api: 'blue', db: 'blue', logs: 'amber', code_review: 'green', unit_test: 'green' }

function Pill({ children, tone = 'gray' }) {
  const t = {
    gray: 'bg-gray-100 text-gray-700 dark:bg-slate-700 dark:text-slate-200', green: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
    blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300', amber: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    red: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300', purple: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300',
  }
  return <span className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap ${t[tone]}`}>{children}</span>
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
const statusTone = (s) => ({ done: 'green', analysing: 'blue', error: 'red', passed: 'green', failed: 'red', running: 'blue', pending: 'gray' }[s] || 'gray')

// Small, safe Markdown → React (headings, lists, code, bold, inline code) for the chat answers
function inline(text) {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((p, i) =>
    p.startsWith('`') && p.endsWith('`') ? <code key={i} className="px-1 rounded bg-gray-100 dark:bg-slate-800 text-[0.85em]">{p.slice(1, -1)}</code>
      : p.startsWith('**') && p.endsWith('**') ? <b key={i}>{p.slice(2, -2)}</b> : p)
}
function Markdown({ text }) {
  const out = []
  const lines = (text || '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l.startsWith('```')) {
      const buf = []
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) buf.push(lines[i])
      out.push(<pre key={i} className="bg-slate-950 text-slate-200 text-[11px] rounded p-2 overflow-auto my-1">{buf.join('\n')}</pre>)
    } else if (/^#{1,4} /.test(l)) out.push(<p key={i} className="font-semibold mt-2">{inline(l.replace(/^#+ /, ''))}</p>)
    else if (/^\s*([-*]|\d+\.) /.test(l)) out.push(<p key={i} className="ml-4" style={{ textIndent: '-0.8em' }}>• {inline(l.replace(/^\s*([-*]|\d+\.) /, ''))}</p>)
    else if (l.trim()) out.push(<p key={i}>{inline(l)}</p>)
    else out.push(<div key={i} className="h-1.5" />)
  }
  return <div className="text-sm space-y-0.5 leading-relaxed">{out}</div>
}

function gitlabUrl(settings, repo, branch, path, line) {
  const base = (settings?.repos?.[repo]?.url || '').replace(/\.git$/, '')
  return base ? `${base}/-/blob/${branch}/${path}${line ? `#L${line}` : ''}` : null
}
function CodeRef({ settings, branch, repo, path, line }) {
  const url = gitlabUrl(settings, repo, branch, path, line)
  const label = `${repo}:${path}${line ? `:${line}` : ''}`
  return url ? <a href={url} target="_blank" rel="noreferrer" className="font-mono text-xs text-brand-600 dark:text-brand-300 hover:underline break-all">{label}</a>
    : <span className="font-mono text-xs break-all">{label}</span>
}

// ---------------------------------------------------------------- settings

function SettingsPanel({ onClose }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['bv-settings'], queryFn: () => get('/settings') })
  const [cfg, setCfg] = useState(null)
  useEffect(() => { if (q.data && !cfg) setCfg(JSON.parse(JSON.stringify(q.data))) }, [q.data, cfg])
  const save = useMutation({ mutationFn: () => api.put('/settings', cfg).then(r => r.data), onSuccess: (d) => { setCfg(d); qc.invalidateQueries({ queryKey: ['bv-settings'] }); qc.invalidateQueries({ queryKey: ['bv-repos'] }) } })
  if (!cfg) return <Card><Loader2 className="h-5 w-5 animate-spin" /></Card>
  const setEnv = (i, k, v) => setCfg(c => ({ ...c, environments: c.environments.map((e, j) => (j === i ? { ...e, [k]: v } : e)) }))
  return (
    <Card title="Bug Validation settings" icon={Settings} right={<button onClick={onClose}><X className="h-4 w-4" /></button>}>
      <div className="grid md:grid-cols-3 gap-3 text-xs">
        <label>Default release branch<input className={`${inp} w-full mt-1 font-mono`} value={cfg.branch} onChange={e => setCfg({ ...cfg, branch: e.target.value })} /></label>
        <label>GitLab token (read_repository) — lets the tool fetch on its own<input type="password" className={`${inp} w-full mt-1`} value={cfg.gitlab_token || ''} onChange={e => setCfg({ ...cfg, gitlab_token: e.target.value })} placeholder="glpat-…" /></label>
        <label>Jira project<input className={`${inp} w-full mt-1`} value={cfg.jira_project} onChange={e => setCfg({ ...cfg, jira_project: e.target.value })} /></label>
        {Object.entries(cfg.repos).map(([id, r]) => (
          <label key={id} className="md:col-span-3">{r.name} — local clone path
            <input className={`${inp} w-full mt-1 font-mono text-xs`} value={r.path || ''} onChange={e => setCfg({ ...cfg, repos: { ...cfg.repos, [id]: { ...r, path: e.target.value } } })} /></label>
        ))}
      </div>
      <div className="mt-4">
        <div className="flex items-center gap-2 mb-2"><Server className="h-4 w-4 text-brand-600" /><p className="font-semibold text-sm flex-1">Predefined environments</p>
          <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => setCfg(c => ({ ...c, environments: [...c.environments, { id: '', name: 'New environment', url: 'https://', user: '', password: '', login_path: '/auth/login', version: '', notes: '' }] }))}>
            <Plus className="h-3 w-3" />Add environment</button></div>
        <div className="space-y-2">
          {cfg.environments.map((e, i) => (
            <div key={i} className="border border-gray-200 dark:border-slate-700 rounded p-2 grid md:grid-cols-6 gap-2 text-xs items-end">
              <label className="md:col-span-1">Name<input className={`${inp} w-full mt-1`} value={e.name} onChange={x => setEnv(i, 'name', x.target.value)} /></label>
              <label className="md:col-span-2">URL<input className={`${inp} w-full mt-1 font-mono`} value={e.url} onChange={x => setEnv(i, 'url', x.target.value)} /></label>
              <label>User<input className={`${inp} w-full mt-1`} value={e.user} onChange={x => setEnv(i, 'user', x.target.value)} /></label>
              <label>Password<input type="password" className={`${inp} w-full mt-1`} value={e.password} onChange={x => setEnv(i, 'password', x.target.value)} /></label>
              <label>Login path<input className={`${inp} w-full mt-1 font-mono`} value={e.login_path} onChange={x => setEnv(i, 'login_path', x.target.value)} /></label>
              <label className="md:col-span-1">Version on env<input className={`${inp} w-full mt-1`} value={e.version || ''} onChange={x => setEnv(i, 'version', x.target.value)} placeholder="K1-3.1.1 …" /></label>
              <label className="md:col-span-4">Notes for the AI (language, menu labels, quirks)<input className={`${inp} w-full mt-1`} value={e.notes || ''} onChange={x => setEnv(i, 'notes', x.target.value)} /></label>
              <div className="flex gap-2 items-center">
                <label className="flex items-center gap-1"><input type="radio" checked={cfg.default_env === e.id} onChange={() => setCfg({ ...cfg, default_env: e.id })} />default</label>
                <button className="text-red-600" title="Remove" onClick={() => setCfg(c => ({ ...c, environments: c.environments.filter((_, j) => j !== i) }))}><Trash2 className="h-4 w-4" /></button>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="flex gap-2 mt-3 items-center">
        <button className="btn-primary text-sm" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save settings'}</button>
        {save.isSuccess && <span className="text-xs text-green-700">Saved</span>}
        <span className="text-xs text-gray-500">Passwords and the token are stored in the dashboard database and shown masked.</span>
      </div>
      <ErrorBox error={save.error} />
    </Card>
  )
}

// ---------------------------------------------------------------- repos bar

function ReposBar({ onSettings }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['bv-repos'], queryFn: () => get('/repos') })
  const fetchM = useMutation({ mutationFn: () => post('/repos/fetch'), onSuccess: (d) => qc.setQueryData(['bv-repos'], d) })
  const d = fetchM.data || q.data
  return (
    <div className="card px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
      <span className="flex items-center gap-1 font-medium"><GitBranch className="h-4 w-4 text-brand-600" />Classic K1 · <span className="font-mono">{d?.branch || '…'}</span></span>
      {(d?.repos || []).map(r => (
        <span key={r.id} title={r.path || ''}>
          <b>{r.name}</b>{' '}
          {r.error ? <span className="text-red-600">{r.error}</span>
            : <span className="text-gray-500">{r.head?.sha} · {r.head?.date?.slice(0, 10)} · fetched {r.last_fetch ? when(r.last_fetch) : 'never'}</span>}
        </span>
      ))}
      <span className="flex-1" />
      <button className="btn-secondary text-xs flex items-center gap-1" disabled={fetchM.isPending} onClick={() => fetchM.mutate()}>
        <RefreshCw className={`h-3 w-3 ${fetchM.isPending ? 'animate-spin' : ''}`} />Fetch latest</button>
      <button className="btn-secondary text-xs flex items-center gap-1" onClick={onSettings}><Settings className="h-3 w-3" />Settings & environments</button>
      {fetchM.data?.fetch && Object.entries(fetchM.data.fetch).filter(([, v]) => !v.ok).map(([k, v]) =>
        <p key={k} className="w-full text-amber-700 dark:text-amber-300">{k}: {v.detail}</p>)}
      <ErrorBox error={fetchM.error || q.error} />
    </div>
  )
}

// ---------------------------------------------------------------- new case

function NewCase({ settings, branches, onCreated }) {
  const [key, setKey] = useState('')
  const [title, setTitle] = useState('')
  const [notes, setNotes] = useState('')
  const [env, setEnv] = useState('')
  const [branch, setBranch] = useState('')
  const [files, setFiles] = useState([])
  const create = useMutation({
    mutationFn: async () => {
      const c = await post('/cases', { issue_key: key, title, notes, env_id: env || settings?.default_env, branch: branch || settings?.branch })
      if (files.length) {
        const fd = new FormData(); files.forEach(f => fd.append('files', f))
        await api.post(`/cases/${c.id}/files`, fd)
      }
      await post(`/cases/${c.id}/analyse`)
      return c
    },
    onSuccess: (c) => { setKey(''); setTitle(''); setNotes(''); setFiles([]); onCreated(c.id) },
  })
  return (
    <Card title="New bug validation" icon={Plus}>
      <div className="space-y-2 text-xs">
        <input className={`${inp} w-full font-mono`} value={key} onChange={e => setKey(e.target.value)} placeholder="Jira bug, e.g. TMT0-42299 (optional)" />
        <input className={`${inp} w-full`} value={title} onChange={e => setTitle(e.target.value)} placeholder="Title (optional — taken from Jira)" />
        <textarea className={`${inp} w-full h-20`} value={notes} onChange={e => setNotes(e.target.value)} placeholder="What do you see? Steps, expected vs actual, where…" />
        <div className="flex gap-2">
          <select className={`${inp} flex-1`} value={env || settings?.default_env || ''} onChange={e => setEnv(e.target.value)}>
            {(settings?.environments || []).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <select className={`${inp} flex-1 font-mono`} value={branch || settings?.branch || ''} onChange={e => setBranch(e.target.value)}>
            {[...new Set([settings?.branch, ...branches].filter(Boolean))].map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-2 border border-dashed border-gray-300 dark:border-slate-600 rounded p-2 cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-800">
          <Upload className="h-4 w-4 text-gray-400" /><span className="flex-1">{files.length ? files.map(f => f.name).join(', ') : 'Add logs / screenshots (Jira attachments are read automatically)'}</span>
          <input type="file" multiple className="hidden" onChange={e => setFiles([...e.target.files])} />
        </label>
        <button className="btn-primary text-sm w-full flex items-center justify-center gap-1" disabled={create.isPending || (!key.trim() && !notes.trim() && !files.length)} onClick={() => create.mutate()}>
          {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Validate</button>
        <ErrorBox error={create.error} />
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------- case parts

function FilesBox({ c }) {
  const qc = useQueryClient()
  const up = useMutation({
    mutationFn: (list) => { const fd = new FormData(); [...list].forEach(f => fd.append('files', f)); return api.post(`/cases/${c.id}/files`, fd) },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bv-case', c.id] }),
  })
  const del = useMutation({ mutationFn: (n) => api.delete(`/cases/${c.id}/files/${encodeURIComponent(n)}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['bv-case', c.id] }) })
  const url = (n) => `${BASE_URL}/bug-validation/cases/${c.id}/files/${encodeURIComponent(n)}`
  return (
    <div onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (e.dataTransfer.files.length) up.mutate(e.dataTransfer.files) }}>
      <div className="flex flex-wrap gap-2">
        {c.files.map(f => (
          <div key={f.name} className="border border-gray-200 dark:border-slate-700 rounded p-1.5 text-[11px] flex items-center gap-1.5 max-w-[16rem]">
            {f.kind === 'image' ? <a href={url(f.name)} target="_blank" rel="noreferrer"><img src={url(f.name)} alt={f.name} className="h-10 w-14 object-cover rounded" /></a>
              : <FileText className="h-4 w-4 text-gray-400 shrink-0" />}
            <a href={url(f.name)} target="_blank" rel="noreferrer" className="truncate hover:underline" title={f.name}>{f.name}</a>
            {f.source === 'jira' && <Pill tone="blue">Jira</Pill>}
            <button className="text-gray-400 hover:text-red-600" onClick={() => del.mutate(f.name)}><X className="h-3 w-3" /></button>
          </div>
        ))}
        <label className="border border-dashed border-gray-300 dark:border-slate-600 rounded px-3 py-2 text-[11px] flex items-center gap-1 cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-800">
          {up.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}Add logs / screenshots (or drop here)
          <input type="file" multiple className="hidden" onChange={e => e.target.files.length && up.mutate(e.target.files)} /></label>
      </div>
      <ErrorBox error={up.error || del.error} />
    </div>
  )
}

function Analysis({ c, settings }) {
  const a = c.analysis
  const ai = a?.ai
  if (!ai) return null
  const branch = a.branch
  const [vl, vt] = FIX_VERDICT[ai.fix_status.verdict] || FIX_VERDICT.cannot_tell
  const hist = a.history || {}
  const repoBase = (r) => (settings?.repos?.[r]?.url || '').replace(/\.git$/, '')
  return (
    <div className="space-y-4">
      <Card title="Verdict" icon={ListChecks} right={<span className="text-xs text-gray-400">{when(a.generated_at)} · {branch}</span>}>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <Pill tone={vt}>{vl}</Pill>
          <Pill>root cause: {ai.root_cause.layer} · {ai.root_cause.confidence} confidence</Pill>
          {a.issue && <a className="text-xs text-brand-600 hover:underline flex items-center gap-1" href={a.issue.url} target="_blank" rel="noreferrer">
            <ExternalLink className="h-3 w-3" />{a.issue.key} · {a.issue.status} · fix version {a.issue.fix_versions?.join(', ') || '—'}</a>}
        </div>
        <p className="text-sm">{ai.understanding}</p>
        <p className="text-sm mt-2"><b>Fix status:</b> {ai.fix_status.explanation}</p>
      </Card>

      <div className="grid xl:grid-cols-2 gap-4">
        <Card title="Root cause" icon={Code2}>
          <p className="text-sm">{ai.root_cause.explanation}</p>
          {!!ai.root_cause.locations.length && <ul className="mt-2 space-y-1">{ai.root_cause.locations.map((l, i) => (
            <li key={i} className="text-xs"><CodeRef settings={settings} branch={branch} {...l} /> — {l.why}</li>))}</ul>}
        </Card>
        <Card title="Proposed solution" icon={Wand2}>
          <p className="text-sm">{ai.proposed_solution.summary}</p>
          <ul className="mt-2 space-y-1">{ai.proposed_solution.changes.map((ch, i) => (
            <li key={i} className="text-xs"><CodeRef settings={settings} branch={branch} repo={ch.repo} path={ch.path} /> — {ch.change}</li>))}</ul>
        </Card>
      </div>

      {!!ai.reproduction.length && (
        <Card title="How to reproduce" icon={BugPlay}><ol className="list-decimal ml-5 text-sm space-y-0.5">{ai.reproduction.map((s, i) => <li key={i}>{s}</li>)}</ol></Card>
      )}

      <Card title={`Validation options (${ai.validation_options.length})`} icon={CheckCircle2}>
        <div className="grid md:grid-cols-2 gap-2">
          {ai.validation_options.map((o, i) => (
            <div key={i} className="border border-gray-200 dark:border-slate-700 rounded p-2 text-xs">
              <div className="flex items-center gap-2 mb-1"><Pill tone={o.priority === 'P0' ? 'red' : o.priority === 'P1' ? 'amber' : 'gray'}>{o.priority}</Pill>
                <Pill tone={OPT_TONE[o.type] || 'gray'}>{o.type.replace('_', ' ')}</Pill><span className="font-medium">{o.title}</span></div>
              <ol className="list-decimal ml-4 space-y-0.5">{o.steps.map((s, j) => <li key={j}>{s}</li>)}</ol>
              <p className="mt-1"><b>Expected:</b> {o.expected}</p>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid xl:grid-cols-2 gap-4">
        {!!ai.questions.length && <Card title="Open questions (ask the reporter / dev)" icon={MessageSquare}><ul className="list-disc ml-5 text-sm space-y-0.5">{ai.questions.map((q, i) => <li key={i}>{q}</li>)}</ul></Card>}
        {!!ai.regression_risks.length && <Card title="Regression risks" icon={XCircle}><ul className="list-disc ml-5 text-sm space-y-0.5">{ai.regression_risks.map((q, i) => <li key={i}>{q}</li>)}</ul></Card>}
      </div>

      <Card title={`Fix history${a.issue ? ` for ${a.issue.key}` : ''}`} icon={GitBranch}>
        {!hist.key_commits?.length ? <p className="text-xs text-gray-500">{a.issue ? 'No commit names the bug key.' : 'No Jira key — history search skipped.'}</p> : (
          <div className="overflow-auto max-h-72"><table className="w-full text-xs"><thead><tr className="text-left text-gray-500"><th className="py-1">Repo</th><th>Commit</th><th>Date</th><th>Author</th><th>Subject</th><th>In {branch}</th><th>Branches</th></tr></thead>
            <tbody>{hist.key_commits.map((k, i) => (
              <tr key={i} className="border-t border-gray-100 dark:border-slate-700 align-top">
                <td className="py-1">{k.repo}</td>
                <td><a className="font-mono text-brand-600 hover:underline" href={`${repoBase(k.repo)}/-/commit/${k.full}`} target="_blank" rel="noreferrer">{k.sha}</a>{k.merge && <span className="text-gray-400"> merge</span>}</td>
                <td className="whitespace-nowrap">{k.date?.slice(0, 10)}</td><td>{k.author}</td><td>{k.subject}</td>
                <td>{k.in_branch ? <CheckCircle2 className="h-4 w-4" style={{ color: STATUS.good }} /> : <XCircle className="h-4 w-4" style={{ color: STATUS.critical }} />}</td>
                <td className="text-gray-500">{(k.release_branches || []).join(', ')}</td>
              </tr>))}</tbody></table></div>
        )}
        {!!hist.recent?.length && (
          <details className="mt-2 text-xs"><summary className="cursor-pointer text-gray-600">Recent commits on the suspected files ({hist.recent.length})</summary>
            <ul className="mt-1 space-y-0.5">{hist.recent.map((r, i) => <li key={i}><span className="font-mono">{r.sha}</span> {r.date?.slice(0, 10)} {r.author} — {r.subject} <span className="text-gray-400">({r.repo}:{r.path})</span></li>)}</ul></details>
        )}
      </Card>

      <Card title={`Code read (${a.code.files.length} files · ${a.code.hit_count} matches)`} icon={Code2}>
        <p className="text-xs text-gray-500 mb-2">Searched: {a.terms.join(' · ')}</p>
        <div className="space-y-1">{a.code.files.map((f, i) => (
          <details key={i} className="text-xs border border-gray-100 dark:border-slate-700 rounded">
            <summary className="cursor-pointer px-2 py-1"><CodeRef settings={settings} branch={branch} repo={f.repo} path={f.path} /> <span className="text-gray-400">matched {f.terms.join(', ')}</span></summary>
            <pre className="bg-slate-950 text-slate-200 text-[11px] p-2 overflow-auto max-h-80">{f.snippet}</pre>
          </details>))}</div>
      </Card>
    </div>
  )
}

function Chat({ c }) {
  const qc = useQueryClient()
  const [msg, setMsg] = useState('')
  const [attach, setAttach] = useState([])
  const boxRef = useRef(null)
  const ask = useMutation({
    mutationFn: async () => {
      let names = []
      if (attach.length) {
        const fd = new FormData(); attach.forEach(f => fd.append('files', f))
        names = (await api.post(`/cases/${c.id}/files`, fd)).data.added.map(a => a.name)
      }
      return post(`/cases/${c.id}/ask`, { message: msg, files: names })
    },
    onSuccess: (d) => { setMsg(''); setAttach([]); qc.setQueryData(['bv-case', c.id], old => (old ? { ...old, chat: d.chat } : old)); qc.invalidateQueries({ queryKey: ['bv-case', c.id] }) },
  })
  // scroll the chat box only — scrollIntoView would scroll the whole page
  useEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight }, [c.chat?.length, ask.isPending])
  const suggestions = (c.analysis?.ai?.questions?.length ? ['Why do you think this is the root cause?', 'What is the fastest way to confirm it is fixed on the environment?', 'Which other screens use the same code and could regress?'] : ['Where in the code could this happen?'])
  return (
    <Card title="Ask about this bug" icon={MessageSquare} right={<span className="text-xs text-gray-400">every question searches the code again</span>}>
      <div ref={boxRef} className="space-y-3 max-h-[32rem] overflow-auto pr-1">
        {!c.chat?.length && <p className="text-xs text-gray-500">Ask anything: where the logic is, why it fails, what to test, whether a log line matches the code… Attach a new log or screenshot to the question if needed.</p>}
        {c.chat?.map((m, i) => (
          <div key={i} className={m.role === 'user' ? 'flex justify-end' : ''}>
            <div className={`rounded-lg px-3 py-2 max-w-[92%] ${m.role === 'user' ? 'bg-brand-600 text-white text-sm' : 'bg-gray-50 dark:bg-slate-800'}`}>
              {m.role === 'user' ? <p className="whitespace-pre-wrap">{m.text}</p> : <Markdown text={m.text} />}
              {!!m.files?.length && <p className="text-[11px] opacity-80 mt-1">📎 {m.files.join(', ')}</p>}
              {m.role === 'assistant' && !!m.files_read?.length && <p className="text-[11px] text-gray-400 mt-1">searched {m.searched.join(', ')} · read {m.files_read.length} files</p>}
            </div>
          </div>
        ))}
        {ask.isPending && <p className="text-xs text-gray-500 flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />Searching the code and thinking…</p>}
      </div>
      <ErrorBox error={ask.error} />
      <div className="flex flex-wrap gap-1 mt-2">{suggestions.map(s => <button key={s} className="text-[11px] border border-gray-200 dark:border-slate-700 rounded-full px-2 py-0.5 hover:bg-gray-50 dark:hover:bg-slate-800" onClick={() => setMsg(s)}>{s}</button>)}</div>
      <div className="flex gap-2 mt-2 items-end">
        <label className="cursor-pointer text-gray-500 hover:text-brand-600 pb-1.5" title="Attach logs / screenshots to this question">
          <Paperclip className="h-4 w-4" /><input type="file" multiple className="hidden" onChange={e => setAttach([...e.target.files])} /></label>
        <textarea className={`${inp} flex-1 h-16`} value={msg} onChange={e => setMsg(e.target.value)} placeholder="Ask a question… (Ctrl+Enter to send)"
                  onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && msg.trim()) ask.mutate() }} />
        <button className="btn-primary flex items-center gap-1 text-sm" disabled={ask.isPending || !msg.trim()} onClick={() => ask.mutate()}><Send className="h-4 w-4" />Ask</button>
      </div>
      {!!attach.length && <p className="text-[11px] text-gray-500 mt-1">📎 {attach.map(f => f.name).join(', ')}</p>}
    </Card>
  )
}

function EnvRun({ c, settings }) {
  const qc = useQueryClient()
  const [env, setEnv] = useState(c.env_id || settings?.default_env || '')
  const [script, setScript] = useState('')
  const [runId, setRunId] = useState(null)
  const initial = c.analysis?.ai?.playwright_script || ''
  useEffect(() => { if (!script && initial) setScript(initial) }, [initial]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!runId && c.runs?.length) setRunId(c.runs[c.runs.length - 1].run_id) }, [c.runs, runId])
  const run = useMutation({ mutationFn: () => post(`/cases/${c.id}/run`, { env_id: env, script }), onSuccess: (r) => { setRunId(r.id); qc.invalidateQueries({ queryKey: ['bv-case', c.id] }) } })
  const detail = useQuery({
    queryKey: ['bv-run', runId], enabled: !!runId, queryFn: () => get(`/cases/${c.id}/runs/${runId}`),
    refetchInterval: (q) => (['pending', 'running'].includes(q.state.data?.status) ? 1500 : false),
  })
  const judge = useMutation({ mutationFn: () => post(`/cases/${c.id}/runs/${runId}/judge`), onSuccess: () => qc.invalidateQueries({ queryKey: ['bv-case', c.id] }) })
  const d = detail.data
  const res = d?.result
  const entry = c.runs?.find(x => x.run_id === runId)
  const j = judge.data || entry?.judgement
  const envObj = settings?.environments?.find(e => e.id === env)
  return (
    <Card title="Validate on an environment" icon={Server}>
      <div className="space-y-4">
        <div>
          <div className="flex gap-2 mb-2 items-center text-xs">
            <select className={`${inp} flex-1 min-w-0`} value={env} onChange={e => setEnv(e.target.value)}>
              {(settings?.environments || []).map(e => <option key={e.id} value={e.id}>{e.name} — {e.url}</option>)}
            </select>
            {envObj?.version && <Pill tone="blue">{envObj.version}</Pill>}
          </div>
          <textarea value={script} onChange={e => setScript(e.target.value)} spellCheck={false} placeholder={c.analysis ? 'The analysis did not propose a UI script — write one, or ask in the chat for one.' : 'Run the analysis first: it writes a Playwright script that reproduces the bug and asserts the fixed behaviour.'}
                    className="w-full h-72 font-mono text-xs border border-gray-300 dark:border-slate-600 dark:bg-slate-950 rounded p-2" />
          <div className="flex gap-2 mt-2 items-center">
            <button className="btn-primary flex items-center gap-1 text-sm" disabled={run.isPending || !script.trim() || !env} onClick={() => run.mutate()}>
              {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}Run on {envObj?.name || 'environment'}</button>
            {initial && script !== initial && <button className="text-xs text-brand-600 hover:underline" onClick={() => setScript(initial)}>reset to the AI script</button>}
          </div>
          <p className="text-[11px] text-gray-500 mt-1">The script can use <code>login()</code>, <code>open(route)</code>, <code>step(name, fn)</code>, <code>expect.*</code>, <code>page</code>, <code>CFG.url</code>; every step is screenshotted.</p>
          <ErrorBox error={run.error} />
          {!!c.runs?.length && (
            <div className="mt-3 text-xs"><p className="font-medium mb-1">Runs</p>
              <div className="flex flex-wrap gap-1">{c.runs.slice().reverse().map(x => (
                <button key={x.run_id} onClick={() => setRunId(x.run_id)} className={`border rounded px-2 py-0.5 ${x.run_id === runId ? 'border-brand-600' : 'border-gray-200 dark:border-slate-700'}`}>
                  #{x.run_id} {x.env_name} {x.judgement && <Pill tone={(RUN_VERDICT[x.judgement.verdict] || RUN_VERDICT.inconclusive)[1]}>{(RUN_VERDICT[x.judgement.verdict] || RUN_VERDICT.inconclusive)[0]}</Pill>}
                </button>))}</div></div>
          )}
        </div>
        <div className="space-y-2">
          {!d && <p className="text-sm text-gray-500">No run yet.</p>}
          {d && (<>
            <div className="flex items-center gap-2 text-xs"><b>Run #{d.id}</b><Pill tone={statusTone(d.status)}>{d.status}</Pill><span className="text-gray-500 truncate">{d.env_url}</span></div>
            <pre className="bg-slate-950 text-slate-200 text-[11px] rounded p-2 h-32 overflow-auto whitespace-pre-wrap">{d.log || 'Starting…'}</pre>
            {res?.error && <ErrorBox error={res.error} />}
            {(res?.steps || []).map((s, i) => (
              <div key={i} className="flex gap-2 items-start border border-gray-200 dark:border-slate-700 rounded p-1.5 text-xs">
                {s.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: STATUS.good }} /> : <XCircle className="h-4 w-4 shrink-0" style={{ color: STATUS.critical }} />}
                <div className="flex-1 min-w-0"><p className="font-medium">{s.name} <span className="text-gray-400 font-normal">{s.ms} ms</span></p>
                  {s.error && <p className="text-red-600">{s.error}</p>}</div>
                {s.shot && <a href={`${BASE_URL}/bug-validation/cases/${c.id}/runs/${d.id}/shot/${s.shot}`} target="_blank" rel="noreferrer">
                  <img src={`${BASE_URL}/bug-validation/cases/${c.id}/runs/${d.id}/shot/${s.shot}`} alt="" className="w-28 rounded border border-gray-200 dark:border-slate-700" /></a>}
              </div>
            ))}
            {!!res?.failedRequests?.length && <details className="text-xs"><summary className="cursor-pointer">Failed API calls ({res.failedRequests.length})</summary><pre className="text-[11px] bg-gray-50 dark:bg-slate-800 rounded p-2 max-h-32 overflow-auto">{[...new Set(res.failedRequests)].join('\n')}</pre></details>}
            {!['pending', 'running'].includes(d.status) && (
              <div className="border-2 border-amber-300 dark:border-amber-600/60 bg-amber-50/60 dark:bg-amber-900/10 rounded p-3 text-xs space-y-1.5">
                <div className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-amber-600" /><span className="font-semibold text-sm flex-1">Is the bug fixed?</span>
                  <button className="btn-primary text-xs flex items-center gap-1" disabled={judge.isPending} onClick={() => judge.mutate()}>
                    {judge.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}{j ? 'Judge again' : 'Judge this run'}</button></div>
                <ErrorBox error={judge.error} />
                {j && (<>
                  <div className="flex gap-2"><Pill tone={(RUN_VERDICT[j.verdict] || RUN_VERDICT.inconclusive)[1]}>{(RUN_VERDICT[j.verdict] || RUN_VERDICT.inconclusive)[0]}</Pill><Pill>{j.confidence} confidence</Pill></div>
                  <p className="text-sm">{j.explanation}</p>
                  {!!j.evidence?.length && <ul className="list-disc ml-4">{j.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>}
                  {!!j.next_steps?.length && <><p className="font-medium">Next steps</p><ol className="list-decimal ml-4">{j.next_steps.map((e, i) => <li key={i}>{e}</li>)}</ol></>}
                  {j.fixed_script && <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => setScript(j.fixed_script)}><Wand2 className="h-3 w-3" />Load the corrected script</button>}
                </>)}
              </div>
            )}
          </>)}
        </div>
      </div>
    </Card>
  )
}

function CaseView({ caseId, settings, branches, onDeleted }) {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['bv-case', caseId], queryFn: () => get(`/cases/${caseId}`),
    refetchInterval: (qq) => (qq.state.data?.status === 'analysing' ? 2000 : false),
  })
  const c = q.data
  const [notes, setNotes] = useState(null)
  useEffect(() => { setNotes(null) }, [caseId])
  const patch = useMutation({ mutationFn: (b) => api.patch(`/cases/${caseId}`, b).then(r => r.data), onSuccess: (d) => qc.setQueryData(['bv-case', caseId], d) })
  const analyse = useMutation({ mutationFn: () => post(`/cases/${caseId}/analyse`), onSuccess: (d) => { qc.setQueryData(['bv-case', caseId], d); qc.invalidateQueries({ queryKey: ['bv-cases'] }) } })
  const del = useMutation({ mutationFn: () => api.delete(`/cases/${caseId}`), onSuccess: () => { qc.invalidateQueries({ queryKey: ['bv-cases'] }); onDeleted() } })
  const prev = useRef(null)
  useEffect(() => { if (prev.current === 'analysing' && c?.status !== 'analysing') qc.invalidateQueries({ queryKey: ['bv-cases'] }); prev.current = c?.status }, [c?.status, qc])
  if (q.isLoading) return <Card><Loader2 className="h-5 w-5 animate-spin" /></Card>
  if (q.error) return <Card><ErrorBox error={q.error} /></Card>
  const busy = c.status === 'analysing'
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold text-base flex-1 min-w-[16rem]">#{c.id} {c.title}</h2>
          <Pill tone={statusTone(c.status)}>{c.status}</Pill>
          <input className={`${inp} w-32 font-mono text-xs`} defaultValue={c.issue_key || ''} key={`k${c.id}`} placeholder="TMT0-…" onBlur={e => e.target.value !== (c.issue_key || '') && patch.mutate({ issue_key: e.target.value })} title="Jira bug key" />
          <select className={`${inp} text-xs`} value={c.env_id || ''} onChange={e => patch.mutate({ env_id: e.target.value })} title="Environment">
            {(settings?.environments || []).map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          <select className={`${inp} text-xs font-mono`} value={c.branch || ''} onChange={e => patch.mutate({ branch: e.target.value })} title="Release branch">
            {[...new Set([c.branch, settings?.branch, ...branches].filter(Boolean))].map(b => <option key={b} value={b}>{b}</option>)}</select>
          <button className="btn-primary text-sm flex items-center gap-1" disabled={busy || analyse.isPending} onClick={() => analyse.mutate()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{busy ? 'Analysing…' : c.analysis ? 'Analyse again' : 'Analyse'}</button>
          <button className="text-gray-400 hover:text-red-600" title="Delete this case" onClick={() => window.confirm(`Delete case #${c.id}?`) && del.mutate()}><Trash2 className="h-4 w-4" /></button>
        </div>
        <textarea className={`${inp} w-full h-16 mt-3 text-xs`} value={notes ?? c.notes} onChange={e => setNotes(e.target.value)}
                  onBlur={() => notes !== null && notes !== c.notes && patch.mutate({ notes })} placeholder="Notes for the analysis: what you see, steps, expected vs actual…" />
        <div className="mt-2"><FilesBox c={c} /></div>
        <ErrorBox error={patch.error || analyse.error} />
        {(busy || c.status === 'error' || (c.progress?.length && !c.analysis)) && (
          <div className="mt-3 bg-slate-950 text-slate-200 rounded p-2 text-[11px] font-mono space-y-0.5 max-h-56 overflow-auto">
            {c.progress.map((p, i) => <p key={i}><span className="text-slate-500">{new Date(p.at).toLocaleTimeString()}</span> {p.text}</p>)}
            {busy && <p className="flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" />working…</p>}
          </div>
        )}
        {!busy && c.analysis && !!c.progress?.length && (
          <details className="mt-2 text-xs"><summary className="cursor-pointer text-gray-500">Analysis log</summary>
            <div className="mt-1 font-mono text-[11px] space-y-0.5">{c.progress.map((p, i) => <p key={i}>{p.text}</p>)}</div></details>
        )}
      </Card>
      <Analysis c={c} settings={settings} />
      <div className="grid 2xl:grid-cols-2 gap-4">
        <Chat c={c} />
        <EnvRun key={c.id} c={c} settings={settings} />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- page

export default function BugValidationPage() {
  const settingsQ = useQuery({ queryKey: ['bv-settings'], queryFn: () => get('/settings') })
  const reposQ = useQuery({ queryKey: ['bv-repos'], queryFn: () => get('/repos') })
  const casesQ = useQuery({ queryKey: ['bv-cases'], queryFn: () => get('/cases'), refetchInterval: 15000 })
  const [sel, setSel] = useState(null)
  const [showSettings, setShowSettings] = useState(false)
  const [filter, setFilter] = useState('')
  const settings = settingsQ.data
  const branches = (reposQ.data?.repos?.[0]?.branches || []).map(b => b.name).filter(b => /release|develop|main|master/i.test(b))
  const cases = (casesQ.data?.cases || []).filter(c => !filter || `${c.title} ${c.issue_key}`.toLowerCase().includes(filter.toLowerCase()))
  useEffect(() => { if (!sel && casesQ.data?.cases?.length) setSel(casesQ.data.cases[0].id) }, [casesQ.data, sel])
  return (
    <div className="flex-1 overflow-auto">
      <Header title="Bug Validation — classic K1" />
      <div className="p-6 space-y-4">
        <ReposBar onSettings={() => setShowSettings(s => !s)} />
        {showSettings && <SettingsPanel onClose={() => setShowSettings(false)} />}
        {settingsQ.error && <ErrorBox error={`The Bug Validation API is not reachable (${errText(settingsQ.error)}) — is the backend running the latest version?`} />}
        <div className="grid lg:grid-cols-[20rem_1fr] gap-4 items-start">
          <div className="space-y-4">
            <NewCase settings={settings} branches={branches} onCreated={(id) => { setSel(id); casesQ.refetch() }} />
            <Card title={`Validations (${casesQ.data?.cases?.length || 0})`} icon={ListChecks}>
              <input className={`${inp} w-full text-xs mb-2`} value={filter} onChange={e => setFilter(e.target.value)} placeholder="filter…" />
              <div className="space-y-1 max-h-[36rem] overflow-auto">
                {cases.map(c => {
                  const fv = FIX_VERDICT[c.verdict]
                  return (
                    <button key={c.id} onClick={() => setSel(c.id)} className={`w-full text-left rounded px-2 py-1.5 text-xs border ${sel === c.id ? 'border-brand-600 bg-brand-50 dark:bg-slate-800' : 'border-transparent hover:bg-gray-50 dark:hover:bg-slate-800'}`}>
                      <p className="font-medium truncate">#{c.id} {c.title}</p>
                      <p className="flex gap-1 items-center mt-0.5 text-gray-500">
                        <Pill tone={statusTone(c.status)}>{c.running ? 'analysing' : c.status}</Pill>{fv && <Pill tone={fv[1]}>{fv[0]}</Pill>}
                        <span className="ml-auto">{when(c.updated_at)}</span></p>
                    </button>
                  )
                })}
                {!cases.length && <p className="text-xs text-gray-500">No validations yet.</p>}
              </div>
            </Card>
          </div>
          <div>
            {sel ? <CaseView caseId={sel} settings={settings} branches={branches} onDeleted={() => setSel(null)} />
              : <Card><p className="text-sm text-gray-500">Start a validation: give a Jira bug key and/or describe the problem and add logs or screenshots. The tool reads the bug, searches the web client and BFF code on the release branch, checks whether a fix was merged, proposes the solution and ways to validate it, and can run a check on a predefined environment.</p></Card>}
          </div>
        </div>
      </div>
    </div>
  )
}
