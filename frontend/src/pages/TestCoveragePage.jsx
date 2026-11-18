import { useState, useMemo, useRef, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { Header } from '../components/layout/Header'
import { PageLoader, ErrorState } from '../components/common/LoadingSpinner'
import {
  ExternalLink, ChevronDown, ChevronRight, Search,
  Link2, CheckCircle2, XCircle, AlertTriangle, FlaskConical,
  X, Check, Wand2, Sparkles, FileText, Figma, BookOpen, Download, Paperclip
} from 'lucide-react'
import axios from 'axios'
import { BASE_URL } from '../services/api'

const api = axios.create({ baseURL: BASE_URL, timeout: 120000 })

const getVersions        = ()    => api.get('/coverage/versions').then(r => r.data)
const getByVersion       = (v)   => api.get(`/coverage/by-version?version=${encodeURIComponent(v)}`).then(r => r.data)
const getByIssue             = (k)    => api.get(`/coverage/by-issue?key=${encodeURIComponent(k)}`).then(r => r.data)
const getUnlinked            = ()     => api.get('/coverage/unlinked-tests').then(r => r.data)
const searchStories          = (q)    => api.get(`/coverage/search-stories?q=${encodeURIComponent(q)}`).then(r => r.data)
const searchIssues           = (q)    => api.get(`/coverage/search-issues?q=${encodeURIComponent(q)}`).then(r => r.data)
const generateTestPlan       = (body) => api.post('/coverage/generate-test-plan', body, { timeout: 90000 }).then(r => r.data)
const uploadTestPlanDoc      = (formData) => api.post('/coverage/upload-test-plan', formData, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 30000 }).then(r => r.data)
const generateHandoverCrit   = (body) => api.post('/coverage/generate-handover-criteria', body, { timeout: 90000 }).then(r => r.data)
const loadAiContent          = (key)  => api.get(`/coverage/ai-content/${encodeURIComponent(key)}`).then(r => r.data)
const saveAiContent          = (body) => api.post('/coverage/ai-content', body).then(r => r.data)
const addJiraComment         = (body) => api.post('/coverage/add-jira-comment', body).then(r => r.data)
const assignTest          = (body) => api.post('/coverage/assign-test', body).then(r => r.data)
const getRegressionTests      = (v)    => api.get(`/coverage/regression-tests${v ? `?version=${encodeURIComponent(v)}` : ''}`).then(r => r.data)
const getAutomationRegression = ()     => api.get('/coverage/automation-regression').then(r => r.data)
const getCiPortalLatest       = ()     => api.get('/coverage/ci-portal-latest').then(r => r.data)
const generateStoryTests  = (body) => api.post('/coverage/generate-story-tests', body, { timeout: 120000 }).then(r => r.data)
const createStoryTests    = (body) => api.post('/coverage/create-story-tests', body).then(r => r.data)
const getTestTransitions  = (k)    => api.get(`/coverage/test-transitions/${k}`).then(r => r.data)
const postTestTransition  = (body) => api.post('/coverage/test-transition', body).then(r => r.data)

const TABS = ['By Version', 'By Epic / Story', 'Unlinked Tests']

const STATUS_COLORS = {
  'Done':                  'bg-green-100 text-green-700',
  'DONE':                  'bg-green-100 text-green-700',
  'In Progress':           'bg-blue-100 text-blue-700',
  'Ready for Testing':     'bg-purple-100 text-purple-700',
  'To Do':                 'bg-gray-100 text-gray-500',
  'ToDo':                  'bg-gray-100 text-gray-500',
  'Blocked':               'bg-red-100 text-red-700',
  'In Review':             'bg-indigo-100 text-indigo-700',
  'Validation':            'bg-violet-100 text-violet-700',
  'Ready For Deployment':  'bg-teal-100 text-teal-700',
  'Monitoring':            'bg-cyan-100 text-cyan-700',
  'Reopened':              'bg-orange-100 text-orange-700',
  'Known Issue':           'bg-yellow-100 text-yellow-700',
  'Removed':               'bg-gray-100 text-gray-400',
}

function TestStatusSummary({ statuses }) {
  if (!statuses || Object.keys(statuses).length === 0) return null
  const entries = Object.entries(statuses).sort((a, b) => b[1] - a[1])
  return (
    <div className="flex flex-wrap gap-1">
      {entries.map(([status, count]) => {
        const cls = STATUS_COLORS[status] || 'bg-gray-100 text-gray-500'
        return (
          <span key={status}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium ${cls}`}
            title={status}>
            <span className="font-bold">{count}</span>
            <span className="opacity-75 hidden sm:inline truncate max-w-[80px]">{status}</span>
          </span>
        )
      })}
    </div>
  )
}

function StatusPill({ status }) {
  const cls = STATUS_COLORS[status] || 'bg-gray-100 text-gray-600'
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${cls}`}>
      {status || '—'}
    </span>
  )
}

function CoverageBar({ covered, total }) {
  const pct = total ? Math.round(covered / total * 100) : 0
  const color = pct === 100 ? 'bg-green-500' : pct >= 50 ? 'bg-yellow-400' : 'bg-red-400'
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 bg-gray-200 rounded-full h-1.5">
        <div className={`${color} h-1.5 rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-gray-500 whitespace-nowrap">{covered}/{total}</span>
    </div>
  )
}

// ── Assign Dialog ──────────────────────────────────────────────────────────────
function AssignDialog({ testKey, versions, onClose, onSuccess }) {
  const [storyQuery, setStoryQuery] = useState('')
  const [selectedStory, setSelectedStory] = useState(null)
  const [selectedVersion, setSelectedVersion] = useState('')
  const [searchDone, setSearchDone] = useState(false)
  const queryClient = useQueryClient()

  const searchQuery = useQuery({
    queryKey: ['story-search', storyQuery],
    queryFn: () => searchStories(storyQuery),
    enabled: storyQuery.length >= 2 && searchDone,
  })

  const mutation = useMutation({
    mutationFn: assignTest,
    onSuccess: (data) => {
      queryClient.invalidateQueries(['coverage-unlinked'])
      queryClient.invalidateQueries(['coverage-version'])
      onSuccess(data)
    },
  })

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg">
        <div className="flex items-center justify-between p-4 border-b">
          <div>
            <h3 className="font-semibold text-gray-800">Assign Test Case to Story</h3>
            <p className="text-xs text-gray-500 mt-0.5 font-mono">{testKey}</p>
          </div>
          <button onClick={onClose}><X className="h-5 w-5 text-gray-400" /></button>
        </div>

        <div className="p-4 space-y-4">
          {/* Story search */}
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Search Story</label>
            <div className="flex gap-2">
              <input
                className="flex-1 text-sm border border-gray-200 rounded-lg px-3 py-2"
                placeholder="Type story key or keywords..."
                value={storyQuery}
                onChange={e => { setStoryQuery(e.target.value); setSearchDone(false) }}
                onKeyDown={e => e.key === 'Enter' && setSearchDone(true)}
              />
              <button
                className="btn-primary px-3 py-2 text-sm"
                onClick={() => setSearchDone(true)}
              >
                <Search className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Results */}
          {searchQuery.isLoading && <p className="text-sm text-gray-400">Searching...</p>}
          {searchQuery.data && (
            <div className="max-h-48 overflow-y-auto border border-gray-200 rounded-lg divide-y">
              {searchQuery.data.length === 0 && (
                <p className="text-sm text-gray-400 p-3">No stories found.</p>
              )}
              {searchQuery.data.map(s => (
                <div
                  key={s.key}
                  onClick={() => setSelectedStory(s)}
                  className={`p-3 cursor-pointer hover:bg-brand-50 transition-colors ${selectedStory?.key === s.key ? 'bg-brand-50 border-l-2 border-brand-500' : ''}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-brand-600 font-medium">{s.key}</span>
                    {s.epic_key && <span className="text-xs text-gray-400">Epic: {s.epic_key}</span>}
                  </div>
                  <p className="text-sm text-gray-700 mt-0.5 line-clamp-1">{s.summary}</p>
                  {s.versions?.length > 0 && (
                    <p className="text-xs text-gray-400 mt-0.5">{s.versions.join(', ')}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Selected story */}
          {selectedStory && (
            <div className="bg-brand-50 border border-brand-200 rounded-lg p-3">
              <div className="flex items-center gap-2">
                <Check className="h-4 w-4 text-brand-600" />
                <span className="text-sm font-medium text-brand-700">{selectedStory.key}</span>
              </div>
              <p className="text-xs text-gray-600 mt-1">{selectedStory.summary}</p>
            </div>
          )}

          {/* Fix version */}
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Set Fix Version (optional)</label>
            <select
              className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white"
              value={selectedVersion}
              onChange={e => setSelectedVersion(e.target.value)}
            >
              <option value="">— No change —</option>
              {versions.map(v => <option key={v.id} value={v.name}>{v.name}</option>)}
            </select>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between p-4 border-t bg-gray-50 rounded-b-xl">
          {mutation.isError && (
            <p className="text-xs text-red-600">{mutation.error?.response?.data?.detail || 'Error'}</p>
          )}
          {mutation.isSuccess && (
            <p className="text-xs text-green-600">Assigned successfully!</p>
          )}
          {!mutation.isError && !mutation.isSuccess && <span />}
          <div className="flex gap-2">
            <button onClick={onClose} className="btn-secondary px-4 py-2 text-sm">Cancel</button>
            <button
              className="btn-primary px-4 py-2 text-sm disabled:opacity-50"
              disabled={!selectedStory || mutation.isPending}
              onClick={() => mutation.mutate({
                test_key: testKey,
                story_key: selectedStory.key,
                fix_version: selectedVersion || undefined,
              })}
            >
              {mutation.isPending ? 'Assigning...' : 'Assign in Jira'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Status Changer ─────────────────────────────────────────────────────────────
function StatusChanger({ testKey, currentStatus, version, onChanged }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [transitions, setTransitions] = useState([])
  const [loading, setLoading] = useState(false)
  const [applying, setApplying] = useState(false)
  const [localStatus, setLocalStatus] = useState(currentStatus)
  const containerRef = useRef(null)

  useEffect(() => { setLocalStatus(currentStatus) }, [currentStatus])

  useEffect(() => {
    if (!open) return
    const close = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const openDropdown = async (e) => {
    e.stopPropagation()
    if (open) { setOpen(false); return }
    setLoading(true)
    try {
      const data = await getTestTransitions(testKey)
      setTransitions(data.transitions || [])
      setOpen(true)
    } catch (err) {
      console.error('transitions fetch failed:', err)
    } finally {
      setLoading(false)
    }
  }

  const apply = async (e, t) => {
    e.stopPropagation()
    setOpen(false)
    setApplying(true)
    const next = t.to_status || t.name
    try {
      await postTestTransition({ test_key: testKey, transition_id: t.id, version: version || null })
      setLocalStatus(next)
      queryClient.invalidateQueries(['coverage-version'])
      queryClient.invalidateQueries(['coverage-regression', version])
      onChanged?.(next)
    } catch (err) {
      console.error('transition failed:', err)
    } finally {
      setApplying(false)
    }
  }

  const cls = STATUS_COLORS[localStatus] || 'bg-gray-100 text-gray-600'

  return (
    <div className="relative inline-block" ref={containerRef}>
      <button
        onClick={openDropdown}
        disabled={applying}
        title="Change status"
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium transition-opacity cursor-pointer select-none
          ${cls} ${applying ? 'opacity-50 cursor-not-allowed' : 'hover:opacity-75'}`}
      >
        {(applying || loading) && (
          <span className="h-2.5 w-2.5 border border-current border-t-transparent rounded-full animate-spin flex-shrink-0" />
        )}
        <span>{localStatus || '—'}</span>
        {!applying && !loading && <ChevronDown className="h-2.5 w-2.5 opacity-50 flex-shrink-0" />}
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-xl shadow-2xl min-w-[180px] py-1">
          <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider px-3 py-1.5 border-b border-gray-100">
            Transition to…
          </p>
          {transitions.length === 0 && (
            <p className="text-xs text-gray-400 px-3 py-2">No transitions available</p>
          )}
          {transitions.map(t => {
            const toCls = STATUS_COLORS[t.to_status] || 'bg-gray-100 text-gray-500'
            return (
              <button key={t.id} onClick={(e) => apply(e, t)}
                className="w-full text-left px-3 py-2 text-xs hover:bg-gray-50 transition-colors flex items-center justify-between gap-3">
                <span className="text-gray-700 font-medium">{t.name}</span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${toCls}`}>{t.to_status}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Generate Test Modal ────────────────────────────────────────────────────────
function GenerateTestModal({ storyKey, storySummary, version, onClose, onCreated }) {
  const queryClient = useQueryClient()
  const [mode, setMode] = useState('basic')
  const [phase, setPhase] = useState('idle')   // idle | generating | review | creating | done
  const [testCases, setTestCases] = useState([])
  const [selected, setSelected] = useState(new Set())
  const [created, setCreated] = useState([])
  const [error, setError] = useState(null)
  const [parentKey, setParentKey] = useState('')

  const generate = async () => {
    setPhase('generating')
    setError(null)
    try {
      const result = await generateStoryTests({ story_key: storyKey, mode })
      const tcs = result.test_cases || []
      setTestCases(tcs)
      setParentKey(result.parent_key || '')
      setSelected(new Set(tcs.map((_, i) => i)))
      setPhase('review')
    } catch (e) {
      setError(e.response?.data?.detail || e.message || 'Generation failed')
      setPhase('idle')
    }
  }

  const createAll = async () => {
    const toCreate = testCases.filter((_, i) => selected.has(i))
    if (!toCreate.length) return
    setPhase('creating')
    setError(null)
    try {
      const result = await createStoryTests({ story_key: storyKey, test_cases: toCreate, fix_version: version })
      setCreated(result.created || [])
      setPhase('done')
      queryClient.invalidateQueries(['coverage-version'])
      onCreated?.()
    } catch (e) {
      setError(e.response?.data?.detail || e.message || 'Create failed')
      setPhase('review')
    }
  }

  const toggleAll = () => {
    if (selected.size === testCases.length) setSelected(new Set())
    else setSelected(new Set(testCases.map((_, i) => i)))
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">

        {/* Header */}
        <div className="flex items-start justify-between p-5 border-b">
          <div className="flex-1 min-w-0 pr-4">
            <div className="flex items-center gap-2 mb-1">
              <Wand2 className="h-5 w-5 text-purple-600 flex-shrink-0" />
              <h3 className="font-semibold text-gray-800 text-base">Generate Test Cases</h3>
            </div>
            <p className="text-xs text-gray-500 font-mono">{storyKey}</p>
            <p className="text-sm text-gray-700 mt-0.5 line-clamp-2">{storySummary}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 flex-shrink-0">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">

          {/* ── Idle: configure ── */}
          {phase === 'idle' && (
            <div className="p-5 space-y-5">
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Sources</p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { icon: FileText, label: 'Jira Story', color: 'bg-blue-50 text-blue-700 border-blue-200' },
                    { icon: FileText, label: 'Epic Context', color: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
                    { icon: BookOpen, label: 'Confluence', color: 'bg-teal-50 text-teal-700 border-teal-200' },
                    { icon: Figma,    label: 'Figma',      color: 'bg-pink-50 text-pink-700 border-pink-200' },
                  ].map(({ icon: Icon, label, color }) => (
                    <span key={label} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border ${color}`}>
                      <Icon className="h-3.5 w-3.5" /> {label}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Mode</p>
                <div className="flex gap-2">
                  {[
                    { value: 'basic',    label: 'Basic',    sub: '3–5 tests · core paths' },
                    { value: 'extended', label: 'Extended', sub: '6–10 tests · full coverage' },
                  ].map(m => (
                    <button key={m.value} onClick={() => setMode(m.value)}
                      className={`flex-1 text-left px-4 py-3 rounded-xl border-2 transition-all ${
                        mode === m.value
                          ? 'border-purple-500 bg-purple-50'
                          : 'border-gray-200 hover:border-gray-300'
                      }`}>
                      <p className={`text-sm font-semibold ${mode === m.value ? 'text-purple-700' : 'text-gray-700'}`}>{m.label}</p>
                      <p className="text-xs text-gray-400 mt-0.5">{m.sub}</p>
                    </button>
                  ))}
                </div>
              </div>
              {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{error}</p>}
            </div>
          )}

          {/* ── Generating ── */}
          {phase === 'generating' && (
            <div className="flex flex-col items-center justify-center py-16 gap-4">
              <div className="relative">
                <div className="h-12 w-12 border-4 border-purple-100 border-t-purple-600 rounded-full animate-spin" />
                <Sparkles className="h-5 w-5 text-purple-500 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
              </div>
              <div className="text-center">
                <p className="font-medium text-gray-700">Generating test cases…</p>
                <p className="text-sm text-gray-400 mt-1">Reading Jira story, epic, Confluence & Figma</p>
              </div>
            </div>
          )}

          {/* ── Review ── */}
          {phase === 'review' && (
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-700">{testCases.length} test case{testCases.length !== 1 ? 's' : ''} generated</p>
                <button onClick={toggleAll} className="text-xs text-purple-600 hover:text-purple-800 font-medium">
                  {selected.size === testCases.length ? 'Deselect all' : 'Select all'}
                </button>
              </div>
              {testCases.map((tc, i) => (
                <div key={i}
                  onClick={() => setSelected(s => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n })}
                  className={`border-2 rounded-xl p-4 cursor-pointer transition-all ${
                    selected.has(i) ? 'border-purple-400 bg-purple-50' : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}>
                  <div className="flex items-start gap-3">
                    <div className={`mt-0.5 h-4 w-4 flex-shrink-0 rounded border-2 flex items-center justify-center transition-colors ${
                      selected.has(i) ? 'bg-purple-500 border-purple-500' : 'border-gray-300'
                    }`}>
                      {selected.has(i) && <Check className="h-2.5 w-2.5 text-white" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-gray-800">{tc.summary}</p>
                      {tc.description && <p className="text-xs text-gray-500 mt-0.5">{tc.description}</p>}
                      {tc.steps?.length > 0 && (
                        <ol className="mt-2 space-y-0.5">
                          {tc.steps.slice(0, 3).map((step, si) => (
                            <li key={si} className="text-xs text-gray-600 flex gap-1.5">
                              <span className="text-gray-400 flex-shrink-0">{si + 1}.</span>
                              <span className="line-clamp-1">{step}</span>
                            </li>
                          ))}
                          {tc.steps.length > 3 && <li className="text-xs text-gray-400">+{tc.steps.length - 3} more steps…</li>}
                        </ol>
                      )}
                      {tc.expected && (
                        <p className="text-xs text-green-600 mt-1.5">
                          <span className="font-medium">Expected: </span>{tc.expected}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {error && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{error}</p>}
            </div>
          )}

          {/* ── Creating ── */}
          {phase === 'creating' && (
            <div className="flex flex-col items-center justify-center py-16 gap-4">
              <div className="h-10 w-10 border-4 border-purple-100 border-t-purple-600 rounded-full animate-spin" />
              <p className="font-medium text-gray-700">Creating test cases in Jira…</p>
            </div>
          )}

          {/* ── Done ── */}
          {phase === 'done' && (
            <div className="p-5 space-y-3">
              <div className="flex items-center gap-2 text-green-700 bg-green-50 border border-green-200 rounded-xl px-4 py-3">
                <CheckCircle2 className="h-5 w-5 flex-shrink-0" />
                <p className="text-sm font-medium">{created.filter(c => c.ok).length} test case{created.filter(c => c.ok).length !== 1 ? 's' : ''} created and linked to {storyKey}</p>
              </div>
              {created.map((c, i) => (
                <div key={i} className={`flex items-center gap-3 px-4 py-2.5 rounded-lg border ${c.ok ? 'border-green-100 bg-green-50' : 'border-red-100 bg-red-50'}`}>
                  {c.ok
                    ? <CheckCircle2 className="h-4 w-4 text-green-500 flex-shrink-0" />
                    : <XCircle className="h-4 w-4 text-red-400 flex-shrink-0" />}
                  {c.ok && c.url
                    ? <a href={c.url} target="_blank" rel="noopener noreferrer"
                        className="text-xs font-mono text-purple-600 hover:underline flex items-center gap-1">
                        {c.key} <ExternalLink className="h-3 w-3" />
                      </a>
                    : <span className="text-xs font-mono text-gray-500">{c.key || '—'}</span>}
                  <span className="text-xs text-gray-600 flex-1 line-clamp-1">{c.summary}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="border-t p-4 flex items-center justify-between gap-3 bg-gray-50 rounded-b-2xl">
          <button onClick={onClose} className="btn-secondary px-4 py-2 text-sm">
            {phase === 'done' ? 'Close' : 'Cancel'}
          </button>
          <div className="flex gap-2">
            {phase === 'idle' && (
              <button onClick={generate} className="btn-primary px-5 py-2 text-sm flex items-center gap-2">
                <Wand2 className="h-4 w-4" /> Generate
              </button>
            )}
            {phase === 'review' && (
              <>
                <button onClick={() => { setPhase('idle'); setTestCases([]) }}
                  className="btn-secondary px-4 py-2 text-sm">Regenerate</button>
                <button onClick={createAll} disabled={!selected.size}
                  className="btn-primary px-5 py-2 text-sm flex items-center gap-2 disabled:opacity-50">
                  <CheckCircle2 className="h-4 w-4" />
                  Create {selected.size > 0 ? selected.size : ''} in Jira
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ── Epic Row ───────────────────────────────────────────────────────────────────
function EpicRow({ epic, search, version, onGenerate, collapseSignal = 0 }) {
  const queryClient = useQueryClient()
  const [expanded, setExpanded] = useState(true)
  const [expandedTests, setExpandedTests] = useState(new Set())
  const [selectedTests, setSelectedTests] = useState(new Set())
  const [bulkTransitions, setBulkTransitions] = useState([])
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkLoading, setBulkLoading] = useState(false)
  const [bulkApplying, setBulkApplying] = useState(false)
  const [rowResults, setRowResults] = useState({})
  const [localStatuses, setLocalStatuses] = useState({})
  const bulkRef = useRef(null)
  // Batch generate state
  const [selectedStories, setSelectedStories] = useState(new Set())
  const [batchRunning, setBatchRunning] = useState(false)
  const [batchProgress, setBatchProgress] = useState({})

  useEffect(() => { if (collapseSignal > 0) setExpanded(false) }, [collapseSignal])

  useEffect(() => {
    if (!bulkOpen) return
    const close = (e) => { if (bulkRef.current && !bulkRef.current.contains(e.target)) setBulkOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [bulkOpen])

  const visibleStories = useMemo(() => {
    if (!search) return epic.stories
    const q = search.toLowerCase()
    return epic.stories.filter(s =>
      s.key.toLowerCase().includes(q) ||
      s.summary.toLowerCase().includes(q)
    )
  }, [epic.stories, search])

  if (visibleStories.length === 0) return null

  const toggleTest = (key) => {
    setSelectedTests(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n })
  }

  const openBulkDropdown = async () => {
    if (bulkOpen) { setBulkOpen(false); return }
    const firstKey = [...selectedTests][0]
    if (!firstKey) return
    setBulkLoading(true)
    try {
      const d = await getTestTransitions(firstKey)
      setBulkTransitions(d.transitions || [])
      setBulkOpen(true)
    } catch { } finally { setBulkLoading(false) }
  }

  const applyBulk = async (transition) => {
    setBulkOpen(false)
    setBulkApplying(true)
    const keys = [...selectedTests]
    setRowResults(Object.fromEntries(keys.map(k => [k, 'pending'])))
    const newStatus = transition.to_status || transition.name
    const results = await Promise.allSettled(
      keys.map(k =>
        postTestTransition({ test_key: k, transition_id: transition.id, version: version || null })
          .then(() => ({ key: k, ok: true })).catch(() => ({ key: k, ok: false }))
      )
    )
    const nextResults = {}
    const nextStatuses = { ...localStatuses }
    for (const r of results) {
      const val = r.value
      if (val?.ok) { nextResults[val.key] = 'ok'; nextStatuses[val.key] = newStatus }
      else if (val) { nextResults[val.key] = 'error' }
    }
    setRowResults(nextResults)
    setLocalStatuses(nextStatuses)
    setBulkApplying(false)
    queryClient.invalidateQueries(['coverage-version'])
    setTimeout(() => { setSelectedTests(new Set()); setRowResults({}) }, 2500)
  }

  const uncoveredStories = useMemo(
    () => visibleStories.filter(s => !s.test_count),
    [visibleStories]
  )
  const allUncoveredSelected = uncoveredStories.length > 0 && uncoveredStories.every(s => selectedStories.has(s.key))

  const toggleStory = (key) =>
    setSelectedStories(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n })

  const toggleAllUncovered = () =>
    setSelectedStories(allUncoveredSelected ? new Set() : new Set(uncoveredStories.map(s => s.key)))

  const runBatchGenerate = async () => {
    const stories = visibleStories.filter(s => selectedStories.has(s.key))
    if (!stories.length) return
    setBatchRunning(true)
    const init = Object.fromEntries(stories.map(s => [s.key, { status: 'pending' }]))
    setBatchProgress(init)
    for (const story of stories) {
      setBatchProgress(p => ({ ...p, [story.key]: { status: 'running' } }))
      try {
        const gen = await generateStoryTests({ story_key: story.key, mode: 'full' })
        const tcs = gen.test_cases || []
        if (tcs.length) {
          await createStoryTests({ story_key: story.key, test_cases: tcs, fix_version: version })
        }
        setBatchProgress(p => ({ ...p, [story.key]: { status: 'done', count: tcs.length } }))
      } catch (e) {
        const msg = e?.response?.data?.detail || e.message || 'Failed'
        setBatchProgress(p => ({ ...p, [story.key]: { status: 'error', error: msg } }))
      }
    }
    setBatchRunning(false)
    queryClient.invalidateQueries(['coverage-version'])
    setTimeout(() => { setSelectedStories(new Set()); setBatchProgress({}) }, 4000)
  }

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden">
      {/* Epic header */}
      <div
        className="flex items-center gap-3 bg-brand-50 px-4 py-3 cursor-pointer hover:bg-brand-100 transition-colors"
        onClick={() => setExpanded(e => !e)}
      >
        {expanded ? <ChevronDown className="h-4 w-4 text-brand-500 flex-shrink-0" /> : <ChevronRight className="h-4 w-4 text-brand-500 flex-shrink-0" />}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            {epic.epic_key !== 'No Epic' ? (
              <a href={epic.epic_url} target="_blank" rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                className="font-mono text-xs text-brand-600 font-semibold hover:underline flex items-center gap-1">
                {epic.epic_key} <ExternalLink className="h-3 w-3" />
              </a>
            ) : (
              <span className="text-xs text-gray-400 font-medium">No Epic</span>
            )}
            <span className="text-sm font-semibold text-brand-800 truncate">{epic.epic_summary}</span>
            {epic.epic_status && <StatusPill status={epic.epic_status} />}
          </div>
        </div>
        <div className="flex items-center gap-4 flex-shrink-0 ml-2">
          <div className="w-24">
            <CoverageBar covered={epic.covered_stories} total={epic.total_stories} />
          </div>
          <span className="text-xs text-gray-500 whitespace-nowrap">
            <span className="font-bold text-brand-600">{epic.total_tests}</span> tests
          </span>
        </div>
      </div>

      {/* Stories table */}
      {expanded && (
        <>
          {/* Batch generate bar */}
          {(selectedStories.size > 0 || batchRunning) && (
            <div className="flex items-center gap-3 px-4 py-2 bg-purple-700 border-b border-purple-800">
              {batchRunning ? (
                <>
                  <span className="h-3.5 w-3.5 border-2 border-white border-t-transparent rounded-full animate-spin flex-shrink-0" />
                  <span className="text-xs font-semibold text-white flex-1">
                    Generating tests…&nbsp;
                    {Object.values(batchProgress).filter(p => p.status === 'done').length} / {Object.keys(batchProgress).length} done
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(batchProgress).map(([key, p]) => (
                      <span key={key} className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${p.status === 'done' ? 'bg-green-200 text-green-800' : p.status === 'error' ? 'bg-red-200 text-red-800' : p.status === 'running' ? 'bg-yellow-200 text-yellow-800 animate-pulse' : 'bg-white/20 text-white'}`}>
                        {key}{p.status === 'done' ? ` ✓${p.count}` : p.status === 'error' ? ' ✗' : p.status === 'running' ? ' …' : ''}
                      </span>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <span className="text-xs font-semibold text-white">
                    {selectedStories.size} stor{selectedStories.size > 1 ? 'ies' : 'y'} selected
                  </span>
                  <button
                    onClick={runBatchGenerate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-purple-800 text-xs font-semibold hover:bg-purple-100 transition-colors"
                  >
                    <Wand2 className="h-3.5 w-3.5" /> Generate All — Auto Create in Jira
                  </button>
                  <button onClick={() => setSelectedStories(new Set())} className="ml-auto text-xs text-purple-200 hover:text-white transition-colors">
                    Clear
                  </button>
                </>
              )}
            </div>
          )}

          {/* Bulk action bar */}
          {selectedTests.size > 0 && (
            <div className="flex items-center gap-3 px-4 py-2 bg-purple-50 border-b border-purple-200">
              <span className="text-xs font-semibold text-purple-700">
                {selectedTests.size} test{selectedTests.size > 1 ? 's' : ''} selected
              </span>
              <div className="relative" ref={bulkRef}>
                <button
                  onClick={openBulkDropdown}
                  disabled={bulkLoading || bulkApplying}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-medium hover:bg-purple-700 disabled:opacity-50 transition-colors"
                >
                  {(bulkLoading || bulkApplying) && <span className="h-3 w-3 border border-white border-t-transparent rounded-full animate-spin" />}
                  Change Status
                  {!bulkLoading && !bulkApplying && <ChevronDown className="h-3 w-3" />}
                </button>
                {bulkOpen && (
                  <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-xl shadow-2xl min-w-[210px] py-1">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider px-3 py-1.5 border-b border-gray-100">
                      Apply to {selectedTests.size} test{selectedTests.size > 1 ? 's' : ''}…
                    </p>
                    {bulkTransitions.map(t => {
                      const toCls = STATUS_COLORS[t.to_status] || 'bg-gray-100 text-gray-500'
                      return (
                        <button key={t.id} onClick={() => applyBulk(t)}
                          className="w-full text-left px-3 py-2 text-xs hover:bg-gray-50 transition-colors flex items-center justify-between gap-3">
                          <span className="text-gray-700 font-medium">{t.name}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${toCls}`}>{t.to_status}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
              <button onClick={() => setSelectedTests(new Set())} className="ml-auto text-xs text-gray-400 hover:text-gray-600 transition-colors">
                Clear
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm bg-white table-fixed">
              <colgroup>
                <col style={{ width: '36px' }} />
                <col style={{ width: '140px' }} />
                <col />
                <col style={{ width: '160px' }} />
                <col style={{ width: '250px' }} />
                <col style={{ width: '210px' }} />
              </colgroup>
              <thead className="bg-gray-50 border-b border-gray-100">
                <tr>
                  <th className="px-2 py-2">
                    {uncoveredStories.length > 0 && (
                      <input
                        type="checkbox"
                        checked={allUncoveredSelected}
                        onChange={toggleAllUncovered}
                        title="Select all uncovered stories"
                        className="h-3.5 w-3.5 accent-purple-600 cursor-pointer"
                      />
                    )}
                  </th>
                  {['Story Key', 'Summary', 'Status', 'Test Cases', 'Test Status'].map(h => (
                    <th key={h} className="px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visibleStories.map(story => {
                  const jiraBase = story.url.split('/browse/')[0]
                  const allTCs = story.test_cases || (story.test_keys || []).map(k => ({ key: k, status: '' }))
                  const showAll = expandedTests.has(story.key)
                  const visibleTCs = showAll ? allTCs : allTCs.slice(0, 4)
                  const bp = batchProgress[story.key]
                  const canSelect = !story.test_count && !batchRunning
                  return (
                    <tr key={story.key} className={`hover:bg-gray-50 ${bp?.status === 'running' ? 'bg-purple-50' : bp?.status === 'done' ? 'bg-green-50' : bp?.status === 'error' ? 'bg-red-50' : ''}`}>
                      <td className="px-2 py-2.5 text-center">
                        {bp ? (
                          bp.status === 'running' ? <span className="inline-block h-3.5 w-3.5 border-2 border-purple-500 border-t-transparent rounded-full animate-spin" />
                          : bp.status === 'done' ? <CheckCircle2 className="h-3.5 w-3.5 text-green-500 inline-block" />
                          : bp.status === 'error' ? <XCircle className="h-3.5 w-3.5 text-red-400 inline-block" />
                          : <span className="h-3.5 w-3.5 inline-block" />
                        ) : canSelect ? (
                          <input
                            type="checkbox"
                            checked={selectedStories.has(story.key)}
                            onChange={() => toggleStory(story.key)}
                            title="Select for batch generate"
                            className="h-3.5 w-3.5 accent-purple-600 cursor-pointer"
                          />
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5">
                        <a href={story.url} target="_blank" rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-brand-600 font-mono text-xs font-medium hover:underline">
                          {story.key} <ExternalLink className="h-3 w-3" />
                        </a>
                      </td>
                      <td className="px-4 py-2.5 text-gray-700">
                        <span className="line-clamp-2">{story.summary}</span>
                      </td>
                      <td className="px-4 py-2.5">
                        <StatusPill status={story.status} />
                      </td>
                      <td className="px-4 py-2.5">
                        {story.test_count > 0 ? (
                          <div className="space-y-1">
                            {visibleTCs.map(tc => {
                              const result = rowResults[tc.key]
                              return (
                                <div key={tc.key} className="flex items-center gap-1.5">
                                  {result === 'ok'
                                    ? <Check className="h-3 w-3 text-green-500 flex-shrink-0" />
                                    : result === 'error'
                                    ? <XCircle className="h-3 w-3 text-red-400 flex-shrink-0" />
                                    : result === 'pending'
                                    ? <span className="h-3 w-3 border border-purple-400 border-t-transparent rounded-full animate-spin inline-block flex-shrink-0" />
                                    : (
                                      <input
                                        type="checkbox"
                                        checked={selectedTests.has(tc.key)}
                                        onChange={() => toggleTest(tc.key)}
                                        onClick={e => e.stopPropagation()}
                                        className="h-3 w-3 accent-purple-600 cursor-pointer flex-shrink-0"
                                      />
                                    )
                                  }
                                  <a href={`${jiraBase}/browse/${tc.key}`}
                                    target="_blank" rel="noopener noreferrer"
                                    onClick={e => e.stopPropagation()}
                                    className="text-xs font-mono text-purple-600 hover:underline flex items-center gap-0.5 flex-shrink-0">
                                    {tc.key} <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                                  </a>
                                  <StatusChanger
                                    testKey={tc.key}
                                    currentStatus={localStatuses[tc.key] ?? tc.status}
                                    version={version}
                                    onChanged={s => setLocalStatuses(p => ({ ...p, [tc.key]: s }))}
                                  />
                                </div>
                              )
                            })}
                            {!showAll && allTCs.length > 4 && (
                              <button
                                onClick={e => { e.stopPropagation(); setExpandedTests(prev => new Set([...prev, story.key])) }}
                                className="text-xs text-purple-500 hover:text-purple-700 hover:underline font-medium"
                              >
                                +{allTCs.length - 4} more
                              </button>
                            )}
                            {showAll && allTCs.length > 4 && (
                              <button
                                onClick={e => { e.stopPropagation(); setExpandedTests(prev => { const n = new Set(prev); n.delete(story.key); return n }) }}
                                className="text-xs text-gray-400 hover:text-gray-600 hover:underline"
                              >
                                Show less
                              </button>
                            )}
                          </div>
                        ) : bp?.status === 'running' ? (
                          <span className="text-xs text-purple-600 flex items-center gap-1">
                            <span className="h-3 w-3 border border-purple-400 border-t-transparent rounded-full animate-spin inline-block" /> Generating…
                          </span>
                        ) : bp?.status === 'done' ? (
                          <span className="text-xs text-green-700 font-medium">✓ {bp.count} test{bp.count !== 1 ? 's' : ''} created</span>
                        ) : bp?.status === 'error' ? (
                          <span className="text-xs text-red-600" title={bp.error}>✗ Failed</span>
                        ) : (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <XCircle className="h-4 w-4 text-red-400 flex-shrink-0" />
                            <span className="text-xs text-red-500 font-medium">No tests</span>
                            {onGenerate && (
                              <button
                                onClick={e => { e.stopPropagation(); onGenerate({ storyKey: story.key, storySummary: story.summary }) }}
                                className="inline-flex items-center gap-1 text-xs bg-purple-100 hover:bg-purple-200 text-purple-700 font-medium px-2 py-0.5 rounded-full transition-colors"
                                title="Generate test cases with AI"
                              >
                                <Wand2 className="h-3 w-3" /> Generate
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <TestStatusSummary statuses={story.test_statuses} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

// ── Automation Regression Section ─────────────────────────────────────────────
function suiteBadgeCls(rate) {
  return rate >= 80 ? 'bg-green-100 text-green-700'
    : rate >= 50 ? 'bg-yellow-100 text-yellow-700'
    : 'bg-red-100 text-red-600'
}

function AutomationRegressionSection({ query, ciPortal }) {
  const [expanded, setExpanded] = useState(false)
  const data = query.data
  const ci = ciPortal?.data

  const PLAN_COLORS = ['bg-blue-500', 'bg-purple-500', 'bg-teal-500', 'bg-orange-400']

  return (
    <div className="border border-green-200 rounded-xl overflow-hidden mt-2">
      <button
        onClick={() => setExpanded(e => !e)}
        className="w-full flex items-center gap-3 px-5 py-3 bg-green-50 hover:bg-green-100 transition-colors text-left"
      >
        {expanded ? <ChevronDown className="h-4 w-4 text-green-400 flex-shrink-0" /> : <ChevronRight className="h-4 w-4 text-green-400 flex-shrink-0" />}
        <FlaskConical className="h-4 w-4 text-green-500 flex-shrink-0" />
        <div className="flex-1 min-w-0">
          <span className="text-sm font-semibold text-green-800">Daily Automation Regression</span>
          <span className="ml-2 text-xs text-green-500">epic: TMT0-43524</span>
        </div>

        {/* CI Portal — one badge per suite */}
        {ci?.available && ci.suites?.length > 0 && (
          <div className="flex items-center gap-2 ml-auto" onClick={e => e.stopPropagation()}>
            {ci.suites.map(s => (
              <a key={s.suite_id} href={s.report_url} target="_blank" rel="noopener noreferrer"
                 className="flex items-center gap-1 hover:opacity-80 transition-opacity"
                 title={`${s.name}: ${s.passed}/${s.total} passed`}>
                <span className="text-[10px] text-gray-500 hidden lg:inline">{s.name}</span>
                <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${suiteBadgeCls(s.pass_rate)}`}>
                  {s.pass_rate}%
                </span>
              </a>
            ))}
            <a href={ci.portal_url} target="_blank" rel="noopener noreferrer"
               className="text-xs text-blue-500 hover:underline flex items-center gap-0.5 pl-1 border-l border-green-200">
              <ExternalLink className="h-3 w-3" /> CI Portal
            </a>
          </div>
        )}
        {query.isLoading && <span className="text-xs text-gray-400 ml-auto">Loading…</span>}
      </button>

      {expanded && (
        <div className="bg-white px-5 py-4 space-y-3">
          {query.isError && <p className="text-red-500 text-sm">{query.error?.message}</p>}
          {data?.plans?.length === 0 && <p className="text-sm text-gray-400 text-center py-4">No test plans found</p>}
          {(data?.plans || []).map((plan, i) => {
            const barColor = PLAN_COLORS[i % PLAN_COLORS.length]
            const passW = plan.total ? Math.round(plan.passed / plan.total * 100) : 0
            const failW = plan.total ? Math.round(plan.failed / plan.total * 100) : 0
            const inpW  = Math.max(0, 100 - passW - failW)
            return (
              <div key={plan.key} className="border border-gray-100 rounded-lg p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <a href={plan.url} target="_blank" rel="noopener noreferrer"
                     className="text-xs font-mono text-brand-600 hover:underline flex items-center gap-0.5 flex-shrink-0">
                    {plan.key} <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                  <span className="text-xs text-gray-700 truncate flex-1">{plan.summary}</span>
                  <a href={plan.jira_url} target="_blank" rel="noopener noreferrer"
                     onClick={e => e.stopPropagation()}
                     className="text-gray-400 hover:text-brand-500 flex-shrink-0">
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                {/* Stacked bar: green=passed, red=failed, gray=not run */}
                <div className="flex h-3 rounded-full overflow-hidden gap-px bg-gray-100">
                  {passW > 0 && <div className="bg-green-500 h-3" style={{ width: `${passW}%` }} title={`Passed: ${plan.passed}`} />}
                  {failW > 0 && <div className="bg-red-400 h-3"   style={{ width: `${failW}%` }} title={`Failed: ${plan.failed}`} />}
                  {inpW  > 0 && <div className="bg-gray-200 h-3"  style={{ width: `${inpW}%`  }} title={`Not run / In progress: ${plan.in_progress}`} />}
                </div>
                <div className="flex gap-4 text-xs text-gray-500">
                  <span className="text-green-600 font-medium">{plan.passed} passed</span>
                  {plan.failed > 0   && <span className="text-red-500 font-medium">{plan.failed} failed</span>}
                  {plan.in_progress > 0 && <span>{plan.in_progress} not run</span>}
                  <span className="ml-auto">{plan.total} total</span>
                </div>
                {/* Individual status counts */}
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(plan.status_counts || {}).sort((a,b)=>b[1]-a[1]).map(([st,n]) => (
                    <span key={st} className="inline-flex items-center gap-1 px-2 py-0.5 bg-gray-100 text-gray-600 text-xs rounded-full">
                      <span className="font-bold">{n}</span> {st}
                    </span>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ── Regression Tests Section ───────────────────────────────────────────────────
const DONE_STATUSES = new Set(['Done', 'DONE', 'Passed', 'PASSED'])
const IN_PROGRESS_STATUSES = new Set(['In Progress', 'In Review', 'Validation'])
const BLOCKED_STATUSES = new Set(['Blocked', 'Reopened'])

function RegressionTestsSection({ query, version }) {
  const queryClient = useQueryClient()
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState(new Set())
  const [bulkTransitions, setBulkTransitions] = useState([])
  const [bulkLoading, setBulkLoading] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  const [bulkApplying, setBulkApplying] = useState(false)
  const [rowResults, setRowResults] = useState({})
  const [localStatuses, setLocalStatuses] = useState({})
  const bulkRef = useRef(null)
  const data = query.data

  const stats = useMemo(() => {
    if (!data || !data.total) return null
    const total = data.total
    const counts = data.status_counts || {}
    const done = Object.entries(counts)
      .filter(([s]) => DONE_STATUSES.has(s))
      .reduce((a, [, n]) => a + n, 0)
    const inProgress = Object.entries(counts)
      .filter(([s]) => IN_PROGRESS_STATUSES.has(s))
      .reduce((a, [, n]) => a + n, 0)
    const blocked = Object.entries(counts)
      .filter(([s]) => BLOCKED_STATUSES.has(s))
      .reduce((a, [, n]) => a + n, 0)
    const notRun = total - done - inProgress - blocked
    const pct = Math.round(done / total * 100)
    const barColor = pct === 100 ? 'bg-green-500' : pct >= 50 ? 'bg-yellow-400' : 'bg-red-400'
    return { total, done, inProgress, blocked, notRun: Math.max(0, notRun), pct, barColor, counts }
  }, [data])

  // Close bulk dropdown on outside click
  useEffect(() => {
    if (!bulkOpen) return
    const close = (e) => {
      if (bulkRef.current && !bulkRef.current.contains(e.target)) setBulkOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [bulkOpen])

  const toggleSelect = (key) => {
    setSelected(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  const toggleSelectAll = () => {
    const allKeys = (data?.tests || []).map(t => t.key)
    setSelected(prev => prev.size === allKeys.length ? new Set() : new Set(allKeys))
  }

  const openBulkDropdown = async () => {
    if (bulkOpen) { setBulkOpen(false); return }
    const firstKey = [...selected][0]
    if (!firstKey) return
    setBulkLoading(true)
    try {
      const d = await getTestTransitions(firstKey)
      setBulkTransitions(d.transitions || [])
      setBulkOpen(true)
    } catch (err) {
      console.error('bulk transitions fetch failed:', err)
    } finally {
      setBulkLoading(false)
    }
  }

  const applyBulk = async (transition) => {
    setBulkOpen(false)
    setBulkApplying(true)
    const keys = [...selected]
    setRowResults(Object.fromEntries(keys.map(k => [k, 'pending'])))
    const newStatus = transition.to_status || transition.name

    const results = await Promise.allSettled(
      keys.map(k =>
        postTestTransition({ test_key: k, transition_id: transition.id, version: version || null })
          .then(() => ({ key: k, ok: true }))
          .catch(() => ({ key: k, ok: false }))
      )
    )

    const nextResults = {}
    const nextStatuses = { ...localStatuses }
    for (const r of results) {
      const val = r.value
      if (val?.ok) { nextResults[val.key] = 'ok'; nextStatuses[val.key] = newStatus }
      else if (val) { nextResults[val.key] = 'error' }
    }
    setRowResults(nextResults)
    setLocalStatuses(nextStatuses)
    setBulkApplying(false)
    queryClient.invalidateQueries(['coverage-regression', version])
    queryClient.invalidateQueries(['coverage-version'])
    setTimeout(() => { setSelected(new Set()); setRowResults({}) }, 2500)
  }

  return (
    <div className="border border-purple-200 rounded-xl overflow-hidden">
      {/* ── Header (click to expand table) ── */}
      <div
        className="flex items-center gap-3 bg-purple-50 px-4 py-3 cursor-pointer hover:bg-purple-100 transition-colors"
        onClick={() => setExpanded(e => !e)}
      >
        {expanded
          ? <ChevronDown className="h-4 w-4 text-purple-500 flex-shrink-0" />
          : <ChevronRight className="h-4 w-4 text-purple-500 flex-shrink-0" />}
        <FlaskConical className="h-4 w-4 text-purple-400 flex-shrink-0" />
        <div className="flex-1 min-w-0">
          <span className="text-sm font-semibold text-purple-800">Regression Tests</span>
          <span className="ml-2 text-xs text-purple-500">label: {query.data?.label || 'REGRESSION_TEST'} · issuetype: Test</span>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {query.isLoading && <span className="text-xs text-gray-400">Loading…</span>}
          {stats && (
            <span className="text-xs text-gray-500 whitespace-nowrap">
              <span className="font-bold text-purple-600">{stats.total}</span> tests ·{' '}
              <span className="font-bold text-green-600">{stats.pct}%</span> passed
            </span>
          )}
          {data?.jira_search_url && (
            <a
              href={data.jira_search_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={e => e.stopPropagation()}
              title="View in Jira"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-white border border-purple-200 text-purple-600 hover:bg-purple-50 hover:border-purple-400 transition-colors"
            >
              <ExternalLink className="h-3 w-3" />
              Jira
            </a>
          )}
          {data?.total > 0 && (
            <a
              href={`/api/coverage/regression-tests/export${version ? `?version=${encodeURIComponent(version)}` : ''}`}
              download
              onClick={e => e.stopPropagation()}
              title="Export to Excel"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-white border border-green-200 text-green-700 hover:bg-green-50 hover:border-green-400 transition-colors"
            >
              <Download className="h-3 w-3" />
              XLS
            </a>
          )}
        </div>
      </div>

      {/* ── Summary panel — always visible when data loaded ── */}
      {query.isLoading && (
        <div className="flex items-center gap-3 px-5 py-4 bg-white border-t border-purple-100">
          <div className="h-5 w-5 border-2 border-purple-200 border-t-purple-500 rounded-full animate-spin" />
          <span className="text-sm text-gray-400">Loading regression suite…</span>
        </div>
      )}
      {query.isError && (
        <p className="text-sm text-red-500 px-5 py-4 border-t border-purple-100">{query.error?.message}</p>
      )}
      {stats && (
        <div className="bg-white border-t border-purple-100 px-5 py-4 space-y-4">
          {/* Coverage bar */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Pass Rate</span>
              <span className="text-sm font-bold text-purple-700">{stats.pct}%</span>
            </div>
            <div className="relative bg-gray-200 rounded-full h-3">
              <div
                className={`${stats.barColor} h-3 rounded-full transition-all`}
                style={{ width: `${stats.pct}%` }}
              />
            </div>
            <div className="flex justify-between text-xs text-gray-400 mt-1">
              <span>{stats.done} passed</span>
              <span>{stats.total - stats.done} remaining</span>
            </div>
          </div>

          {/* Status breakdown grid */}
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Status Breakdown</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="bg-green-50 border border-green-100 rounded-lg px-3 py-2 text-center">
                <p className="text-xl font-bold text-green-600">{stats.done}</p>
                <p className="text-xs text-green-500 font-medium mt-0.5">Passed</p>
                <p className="text-xs text-gray-400">{stats.total ? Math.round(stats.done / stats.total * 100) : 0}%</p>
              </div>
              <div className="bg-blue-50 border border-blue-100 rounded-lg px-3 py-2 text-center">
                <p className="text-xl font-bold text-blue-600">{stats.inProgress}</p>
                <p className="text-xs text-blue-500 font-medium mt-0.5">In Progress</p>
                <p className="text-xs text-gray-400">{stats.total ? Math.round(stats.inProgress / stats.total * 100) : 0}%</p>
              </div>
              <div className="bg-red-50 border border-red-100 rounded-lg px-3 py-2 text-center">
                <p className="text-xl font-bold text-red-500">{stats.blocked}</p>
                <p className="text-xs text-red-400 font-medium mt-0.5">Blocked</p>
                <p className="text-xs text-gray-400">{stats.total ? Math.round(stats.blocked / stats.total * 100) : 0}%</p>
              </div>
              <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-center">
                <p className="text-xl font-bold text-gray-500">{stats.notRun}</p>
                <p className="text-xs text-gray-400 font-medium mt-0.5">Not Run</p>
                <p className="text-xs text-gray-400">{stats.total ? Math.round(stats.notRun / stats.total * 100) : 0}%</p>
              </div>
            </div>
          </div>

          {/* All statuses with exact counts */}
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(stats.counts)
              .sort((a, b) => b[1] - a[1])
              .map(([status, count]) => {
                const cls = STATUS_COLORS[status] || 'bg-gray-100 text-gray-500'
                const pct = stats.total ? Math.round(count / stats.total * 100) : 0
                return (
                  <span key={status}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${cls}`}>
                    <span className="font-bold">{count}</span>
                    <span>{status}</span>
                    <span className="opacity-60">({pct}%)</span>
                  </span>
                )
              })}
          </div>
        </div>
      )}

      {/* ── Test table — only when expanded ── */}
      {expanded && stats && data.tests.length > 0 && (
        <>
          {/* Bulk action bar */}
          {selected.size > 0 && (
            <div className="flex items-center gap-3 px-4 py-2 bg-purple-50 border-t border-purple-200 sticky top-0 z-20">
              <span className="text-xs font-semibold text-purple-700">
                {selected.size} of {data.tests.length} selected
              </span>
              <div className="relative" ref={bulkRef}>
                <button
                  onClick={openBulkDropdown}
                  disabled={bulkLoading || bulkApplying}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-medium hover:bg-purple-700 disabled:opacity-50 transition-colors"
                >
                  {(bulkLoading || bulkApplying) && (
                    <span className="h-3 w-3 border border-white border-t-transparent rounded-full animate-spin" />
                  )}
                  Change Status
                  {!bulkLoading && !bulkApplying && <ChevronDown className="h-3 w-3" />}
                </button>
                {bulkOpen && (
                  <div className="absolute left-0 top-full mt-1 z-50 bg-white border border-gray-200 rounded-xl shadow-2xl min-w-[210px] py-1">
                    <p className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider px-3 py-1.5 border-b border-gray-100">
                      Apply to {selected.size} test{selected.size > 1 ? 's' : ''}…
                    </p>
                    {bulkTransitions.length === 0 && (
                      <p className="text-xs text-gray-400 px-3 py-2">No transitions available</p>
                    )}
                    {bulkTransitions.map(t => {
                      const toCls = STATUS_COLORS[t.to_status] || 'bg-gray-100 text-gray-500'
                      return (
                        <button key={t.id} onClick={() => applyBulk(t)}
                          className="w-full text-left px-3 py-2 text-xs hover:bg-gray-50 transition-colors flex items-center justify-between gap-3">
                          <span className="text-gray-700 font-medium">{t.name}</span>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${toCls}`}>{t.to_status}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
              <button
                onClick={() => setSelected(new Set())}
                className="ml-auto text-xs text-gray-400 hover:text-gray-600 transition-colors"
              >
                Clear
              </button>
            </div>
          )}
          <div className="overflow-x-auto border-t border-purple-100">
            <table className="min-w-full text-sm bg-white">
              <thead className="bg-gray-50 border-b border-gray-100">
                <tr>
                  <th className="px-3 py-2 w-8">
                    <input
                      type="checkbox"
                      checked={data.tests.length > 0 && selected.size === data.tests.length}
                      ref={el => { if (el) el.indeterminate = selected.size > 0 && selected.size < data.tests.length }}
                      onChange={toggleSelectAll}
                      className="h-3.5 w-3.5 accent-purple-600 cursor-pointer"
                    />
                  </th>
                  {['Test Key', 'Summary', 'Status', 'Labels'].map(h => (
                    <th key={h} className="px-4 py-2 text-left text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.tests.map(test => {
                  const result = rowResults[test.key]
                  const rowBg = result === 'ok'
                    ? 'bg-green-50'
                    : result === 'error'
                    ? 'bg-red-50'
                    : selected.has(test.key)
                    ? 'bg-purple-50'
                    : 'hover:bg-gray-50'
                  return (
                    <tr key={test.key} className={`transition-colors ${rowBg}`}>
                      <td className="px-3 py-2.5 w-8 align-middle">
                        {result === 'ok'
                          ? <Check className="h-3.5 w-3.5 text-green-500" />
                          : result === 'error'
                          ? <XCircle className="h-3.5 w-3.5 text-red-400" />
                          : result === 'pending'
                          ? <span className="h-3.5 w-3.5 border border-purple-400 border-t-transparent rounded-full animate-spin inline-block" />
                          : (
                            <input
                              type="checkbox"
                              checked={selected.has(test.key)}
                              onChange={() => toggleSelect(test.key)}
                              onClick={e => e.stopPropagation()}
                              className="h-3.5 w-3.5 accent-purple-600 cursor-pointer"
                            />
                          )
                        }
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <a href={test.url} target="_blank" rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-purple-600 font-mono text-xs font-medium hover:underline">
                          {test.key} <ExternalLink className="h-3 w-3" />
                        </a>
                      </td>
                      <td className="px-4 py-2.5 text-gray-700 max-w-md">
                        <span className="line-clamp-2">{test.summary}</span>
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <StatusChanger
                          testKey={test.key}
                          currentStatus={localStatuses[test.key] ?? test.status}
                          version={version}
                          onChanged={s => setLocalStatuses(p => ({ ...p, [test.key]: s }))}
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-wrap gap-1">
                          {test.labels.length > 0
                            ? test.labels.map(l => (
                                <span key={l} className="px-1.5 py-0.5 bg-gray-100 text-gray-600 text-xs rounded">{l}</span>
                              ))
                            : <span className="text-xs text-gray-300">—</span>
                          }
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {expanded && stats && data.tests.length === 0 && (
        <p className="text-sm text-gray-400 text-center py-8 border-t border-purple-100">No tests with label REGRESSION_TEST found.</p>
      )}
    </div>
  )
}

function exportCoverageCSV(byEpic, version) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`
  const headers = ['Epic Key', 'Epic Summary', 'Story Key', 'Story Summary', 'Story Status', 'Test Count', 'Test Keys', 'Test Statuses']
  const rows = []
  for (const epic of byEpic) {
    for (const story of epic.stories) {
      const testKeys = (story.test_cases || []).map(t => t.key).join('; ')
      const testStatuses = story.test_statuses
        ? Object.entries(story.test_statuses).map(([s, n]) => `${s}:${n}`).join('; ')
        : ''
      rows.push([epic.epic_key, epic.epic_summary, story.key, story.summary, story.status, story.test_count, testKeys, testStatuses])
    }
  }
  const csv = [headers, ...rows].map(r => r.map(esc).join(',')).join('\r\n')
  const blob = new Blob([csv], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  const date = new Date().toISOString().slice(0, 10)
  a.href = url
  a.download = `coverage-${(version || 'all').replace(/[^a-z0-9]/gi, '_')}-${date}.csv`
  a.click()
  URL.revokeObjectURL(url)
}

// ── Main Page ──────────────────────────────────────────────────────────────────
export default function TestCoveragePage() {
  const [tab, setTab] = useState('By Version')
  const [selectedVersion, setSelectedVersion] = useState('')
  const [storySearch, setStorySearch] = useState('')
  const [collapseAll, setCollapseAll] = useState(0)
  const [assignTarget, setAssignTarget] = useState(null)
  const [assignSuccess, setAssignSuccess] = useState(null)
  const [generateTarget, setGenerateTarget] = useState(null)
  const [unlinkedSearch, setUnlinkedSearch] = useState('')

  // By Epic / Story tab state
  const [issueSearch, setIssueSearch] = useState(() => {
    try { const s = JSON.parse(localStorage.getItem('coverage:selectedIssue') || 'null'); return s?.key || '' } catch { return '' }
  })
  const [issueResults, setIssueResults] = useState([])
  const [issueSearching, setIssueSearching] = useState(false)
  const [selectedIssue, setSelectedIssue] = useState(() => {
    try { return JSON.parse(localStorage.getItem('coverage:selectedIssue') || 'null') } catch { return null }
  })
  const [pinnedEpics, setPinnedEpics] = useState(() => {
    try { return JSON.parse(localStorage.getItem('coverage:pinnedEpics') || '[]') } catch { return [] }
  })
  const [showIssueDrop, setShowIssueDrop] = useState(false)
  const issueSearchRef = useRef(null)

  // Persist selected issue + recent list to localStorage
  useEffect(() => {
    try {
      if (selectedIssue) {
        localStorage.setItem('coverage:selectedIssue', JSON.stringify(selectedIssue))
        setPinnedEpics(prev => {
          const updated = [selectedIssue, ...prev.filter(p => p.key !== selectedIssue.key)].slice(0, 6)
          localStorage.setItem('coverage:pinnedEpics', JSON.stringify(updated))
          return updated
        })
      } else {
        localStorage.removeItem('coverage:selectedIssue')
      }
    } catch {}
  }, [selectedIssue])

  // Test Plan panel state
  const [testPlanOpen, setTestPlanOpen] = useState(false)
  const [testPlan, setTestPlan] = useState(null)
  const [testPlanLoading, setTestPlanLoading] = useState(false)
  const [testPlanError, setTestPlanError] = useState(null)
  const [testPlanSavedAt, setTestPlanSavedAt] = useState(null)
  const [testPlanNotes, setTestPlanNotes] = useState('')
  const testPlanFileRef = useRef(null)
  const [testPlanAttachments, setTestPlanAttachments] = useState([])
  const testPlanAttachFileRef = useRef(null)

  // Handover Criteria panel state
  const [handoverOpen, setHandoverOpen] = useState(false)
  const [handoverData, setHandoverData] = useState(null)
  const [handoverLoading, setHandoverLoading] = useState(false)
  const [handoverError, setHandoverError] = useState(null)
  const [handoverCommentKey, setHandoverCommentKey] = useState('')
  const [handoverPushing, setHandoverPushing] = useState(false)
  const [handoverPushMsg, setHandoverPushMsg] = useState(null)
  const [handoverSavedAt, setHandoverSavedAt] = useState(null)
  const [handoverNotes, setHandoverNotes] = useState('')

  const versionsQuery = useQuery({
    queryKey: ['coverage-versions'],
    queryFn: getVersions,
    staleTime: 60 * 60 * 1000,
  })

  const coverageQuery = useQuery({
    queryKey: ['coverage-version', selectedVersion],
    queryFn: () => getByVersion(selectedVersion),
    enabled: !!selectedVersion,
    refetchInterval: 5 * 60 * 1000,
  })

  const unlinkedQuery = useQuery({
    queryKey: ['coverage-unlinked'],
    queryFn: getUnlinked,
    enabled: tab === 'Unlinked Tests',
    refetchInterval: 5 * 60 * 1000,
  })

  const regressionQuery = useQuery({
    queryKey: ['coverage-regression', selectedVersion],
    queryFn: () => getRegressionTests(selectedVersion),
    enabled: !!selectedVersion,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  })

  const automationRegressionQuery = useQuery({
    queryKey: ['coverage-automation-regression'],
    queryFn: getAutomationRegression,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  })

  const ciPortalQuery = useQuery({
    queryKey: ['ci-portal-latest'],
    queryFn: getCiPortalLatest,
    staleTime: 2 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
    retry: 1,
  })

  const issueQuery = useQuery({
    queryKey: ['coverage-issue', selectedIssue?.key],
    queryFn: () => getByIssue(selectedIssue.key),
    enabled: !!selectedIssue?.key,
    staleTime: 5 * 60 * 1000,
  })

  // Debounced search for epic/story autocomplete
  useEffect(() => {
    if (issueSearch.length < 2) { setIssueResults([]); return }
    const t = setTimeout(async () => {
      setIssueSearching(true)
      try { setIssueResults(await searchIssues(issueSearch)) }
      catch { setIssueResults([]) }
      finally { setIssueSearching(false) }
    }, 300)
    return () => clearTimeout(t)
  }, [issueSearch])

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const handler = (e) => { if (issueSearchRef.current && !issueSearchRef.current.contains(e.target)) setShowIssueDrop(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  // Load persisted AI content when an issue is selected
  useEffect(() => {
    if (!selectedIssue?.key) return
    loadAiContent(selectedIssue.key).then(data => {
      if (data.test_plan) {
        setTestPlan(data.test_plan.content)
        setTestPlanSavedAt(data.test_plan.generated_at)
        setTestPlanOpen(true)
      }
      if (data.test_plan_attachments) {
        const att = data.test_plan_attachments.content
        setTestPlanAttachments(Array.isArray(att) ? att : att?.attachments || [])
      }
      if (data.handover_criteria) {
        setHandoverData(data.handover_criteria.content)
        setHandoverSavedAt(data.handover_criteria.generated_at)
        setHandoverCommentKey(selectedIssue.key)
        setHandoverOpen(true)
      }
    }).catch(() => {})
  }, [selectedIssue?.key])

  const { lastRefresh, isRefreshing, refresh } = useAutoRefresh([
    ['coverage-version', selectedVersion],
    ['coverage-regression', selectedVersion],
    ['coverage-unlinked'],
  ])

  const data = coverageQuery.data
  const summary = data?.summary || {}

  // Filter epics by story search
  const filteredEpics = useMemo(() => {
    if (!data?.by_epic) return []
    if (!storySearch) return data.by_epic
    const q = storySearch.toLowerCase()
    return data.by_epic.filter(e =>
      e.epic_summary.toLowerCase().includes(q) ||
      e.epic_key.toLowerCase().includes(q) ||
      e.stories.some(s => s.key.toLowerCase().includes(q) || s.summary.toLowerCase().includes(q))
    )
  }, [data, storySearch])

  const filteredUnlinked = useMemo(() => {
    if (!unlinkedQuery.data) return []
    if (!unlinkedSearch) return unlinkedQuery.data
    const q = unlinkedSearch.toLowerCase()
    return unlinkedQuery.data.filter(t =>
      t.key.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q)
    )
  }, [unlinkedQuery.data, unlinkedSearch])

  return (
    <div className="flex-1 flex flex-col">
      <Header
        title="Test Coverage"
        lastRefresh={lastRefresh}
        isRefreshing={isRefreshing}
        onRefresh={() => refresh(true)}
      />

      <div className="flex-1 p-6 space-y-4 overflow-auto">
        <div className="card p-0 overflow-hidden">
          {/* Tabs */}
          <div className="flex border-b border-gray-200 bg-gray-50">
            {TABS.map(t => (
              <button key={t} onClick={() => setTab(t)}
                className={`px-6 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
                  tab === t ? 'bg-white text-brand-600 border-b-2 border-brand-600' : 'text-gray-500 hover:text-gray-700'
                }`}>
                {t}
                {t === 'Unlinked Tests' && unlinkedQuery.data?.length > 0 && (
                  <span className="ml-1.5 bg-orange-500 text-white text-xs rounded-full px-1.5 py-0.5">
                    {unlinkedQuery.data.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* ═══ TAB 1: By Version ═══ */}
          {tab === 'By Version' && (
            <div className="p-5 space-y-4">
              {/* Version picker */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-sm font-medium text-gray-600">Fix Version:</label>
                  {versionsQuery.isLoading ? (
                    <span className="text-sm text-gray-400">Loading...</span>
                  ) : (
                    <select
                      className="text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white min-w-[200px]"
                      value={selectedVersion}
                      onChange={e => setSelectedVersion(e.target.value)}
                    >
                      <option value="">— Select a version —</option>
                      {(versionsQuery.data || []).map(v => (
                        <option key={v.id} value={v.name}>
                          {v.name}{v.released ? ' ✓' : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {selectedVersion && (
                  <input
                    className="text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white w-56"
                    placeholder="Search epic / story..."
                    value={storySearch}
                    onChange={e => setStorySearch(e.target.value)}
                  />
                )}
                {selectedVersion && data && !coverageQuery.isLoading && (
                  <button
                    onClick={() => exportCoverageCSV(data.by_epic || [], selectedVersion)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors ml-auto"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export CSV
                  </button>
                )}
              </div>

              {!selectedVersion && (
                <div className="text-center py-16 text-gray-400">
                  <FlaskConical className="h-12 w-12 mx-auto mb-3 text-gray-200" />
                  <p className="font-medium">Select a fix version to see test coverage</p>
                </div>
              )}

              {selectedVersion && coverageQuery.isLoading && (
                <div className="text-center py-12">
                  <div className="h-8 w-8 border-2 border-brand-200 border-t-brand-600 rounded-full animate-spin mx-auto mb-3" />
                  <p className="text-sm text-gray-500">Loading test coverage for {selectedVersion}…</p>
                </div>
              )}

              {selectedVersion && coverageQuery.isError && (
                <ErrorState message={coverageQuery.error?.message} onRetry={coverageQuery.refetch} />
              )}

              {selectedVersion && data && !coverageQuery.isLoading && (
                <>
                  {/* Summary cards */}
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                    <SummaryTile label="Total Stories" value={summary.total_stories} color="blue" />
                    <SummaryTile label="Covered" value={summary.covered_stories} color="green"
                      sub={`${summary.coverage_pct}%`} />
                    <SummaryTile label="Uncovered" value={summary.uncovered_stories} color="red" />
                    <SummaryTile label="Story Tests" value={summary.total_tests} color="purple" />
                    <SummaryTile label="Regression Tests" value={regressionQuery.data?.total ?? '…'} color="indigo" />
                  </div>

                  {/* Coverage progress */}
                  <div className="bg-gray-50 rounded-xl p-4">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-medium text-gray-600">Overall Coverage</span>
                      <span className="text-sm font-bold text-brand-600">{summary.coverage_pct}%</span>
                    </div>
                    <div className="bg-gray-200 rounded-full h-3">
                      <div
                        className={`h-3 rounded-full transition-all ${
                          summary.coverage_pct === 100 ? 'bg-green-500' :
                          summary.coverage_pct >= 50 ? 'bg-yellow-400' : 'bg-red-400'
                        }`}
                        style={{ width: `${summary.coverage_pct}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-xs text-gray-400 mt-1">
                      <span>{summary.covered_stories} stories covered</span>
                      <span>{summary.uncovered_stories} stories need tests</span>
                    </div>
                  </div>

                  {/* Epic/Story list */}
                  <div className="space-y-3">
                    {filteredEpics.length > 0 && (
                      <div className="flex justify-end">
                        <button
                          onClick={() => setCollapseAll(n => n + 1)}
                          className="text-xs text-gray-400 hover:text-gray-600 transition-colors"
                        >
                          Collapse All
                        </button>
                      </div>
                    )}
                    {filteredEpics.map(epic => (
                      <EpicRow key={epic.epic_key} epic={epic} search={storySearch} version={selectedVersion} onGenerate={setGenerateTarget} collapseSignal={collapseAll} />
                    ))}
                    {filteredEpics.length === 0 && (
                      <p className="text-center py-8 text-gray-400 text-sm">No results found.</p>
                    )}
                    <RegressionTestsSection query={regressionQuery} version={selectedVersion} />
                    <AutomationRegressionSection query={automationRegressionQuery} ciPortal={ciPortalQuery} />
                  </div>
                </>
              )}
            </div>
          )}

          {/* ═══ TAB 2: By Epic / Story ═══ */}
          {tab === 'By Epic / Story' && (
            <div className="p-5 space-y-4">
              {/* Autocomplete search */}
              <div ref={issueSearchRef} className="relative">
                <label className="block text-sm font-medium text-gray-600 mb-1.5">Search Epic or Story</label>

                {/* Recent epics chips */}
                {pinnedEpics.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 mb-2">
                    <span className="text-[11px] text-gray-400 font-medium">Recent:</span>
                    {pinnedEpics.map(e => (
                      <button key={e.key}
                        onClick={() => { setSelectedIssue(e); setIssueSearch(e.key); setShowIssueDrop(false); setTestPlan(null); setTestPlanError(null); setTestPlanSavedAt(null); setTestPlanNotes(''); setTestPlanAttachments([]); setHandoverData(null); setHandoverError(null); setHandoverPushMsg(null); setHandoverSavedAt(null); setHandoverNotes('') }}
                        className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors ${selectedIssue?.key === e.key ? 'bg-brand-100 border-brand-300 text-brand-700 font-semibold' : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-brand-50 hover:border-brand-200'}`}
                        title={e.summary}>
                        {e.key}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                    <input
                      className="w-full text-sm border border-gray-200 rounded-lg pl-9 pr-3 py-2 bg-white focus:outline-none focus:ring-2 focus:ring-brand-300"
                      placeholder="Type key (TMT0-100) or keyword…"
                      value={issueSearch}
                      onChange={e => { setIssueSearch(e.target.value); setShowIssueDrop(true) }}
                      onFocus={() => issueSearch.length >= 2 && setShowIssueDrop(true)}
                    />
                    {issueSearching && (
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 border-2 border-brand-300 border-t-brand-600 rounded-full animate-spin" />
                    )}
                  </div>
                  {selectedIssue && (
                    <button onClick={() => { setSelectedIssue(null); setIssueSearch(''); setIssueResults([]); setTestPlan(null); setTestPlanError(null) }}
                      className="px-3 py-2 text-sm border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50 flex items-center gap-1">
                      <X className="h-3.5 w-3.5" /> Clear
                    </button>
                  )}
                </div>

                {/* Dropdown */}
                {showIssueDrop && issueResults.length > 0 && (
                  <div className="absolute z-30 top-full mt-1 left-0 right-0 bg-white border border-gray-200 rounded-xl shadow-xl max-h-72 overflow-y-auto">
                    {issueResults.map(r => (
                      <button key={r.key} onClick={() => { setSelectedIssue(r); setIssueSearch(r.key); setShowIssueDrop(false); setTestPlan(null); setTestPlanError(null); setTestPlanSavedAt(null); setTestPlanNotes(''); setTestPlanAttachments([]); setHandoverData(null); setHandoverError(null); setHandoverPushMsg(null); setHandoverSavedAt(null); setHandoverNotes('') }}
                        className="w-full text-left px-4 py-2.5 hover:bg-brand-50 transition-colors border-b border-gray-100 last:border-0">
                        <div className="flex items-center gap-2">
                          <span className={`text-xs font-semibold px-1.5 py-0.5 rounded ${r.type === 'Epic' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                            {r.type}
                          </span>
                          <span className="font-mono text-xs font-semibold text-brand-600">{r.key}</span>
                          {r.status && <span className="text-xs text-gray-400">{r.status}</span>}
                        </div>
                        <p className="text-sm text-gray-700 mt-0.5 line-clamp-1">{r.summary}</p>
                      </button>
                    ))}
                  </div>
                )}
                {showIssueDrop && !issueSearching && issueSearch.length >= 2 && issueResults.length === 0 && (
                  <div className="absolute z-30 top-full mt-1 left-0 right-0 bg-white border border-gray-200 rounded-xl shadow-xl px-4 py-3 text-sm text-gray-400">
                    No epics or stories found.
                  </div>
                )}
              </div>

              {/* Selected issue badge */}
              {selectedIssue && (
                <div className="flex items-center gap-2 bg-brand-50 border border-brand-200 rounded-lg px-4 py-2.5">
                  <span className={`text-xs font-semibold px-1.5 py-0.5 rounded ${selectedIssue.type === 'Epic' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                    {selectedIssue.type}
                  </span>
                  <span className="font-mono text-sm font-semibold text-brand-600">{selectedIssue.key}</span>
                  <span className="text-sm text-gray-700 truncate">{selectedIssue.summary}</span>
                  <a href={selectedIssue.url} target="_blank" rel="noreferrer" className="ml-auto text-brand-500 hover:text-brand-700 flex-shrink-0">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}


              {/* Loading */}
              {selectedIssue && issueQuery.isLoading && (
                <div className="text-center py-12">
                  <div className="h-8 w-8 border-2 border-brand-200 border-t-brand-600 rounded-full animate-spin mx-auto mb-3" />
                  <p className="text-sm text-gray-500">Loading coverage for {selectedIssue.key}…</p>
                </div>
              )}

              {/* Error */}
              {selectedIssue && issueQuery.isError && (
                <ErrorState message={issueQuery.error?.message} onRetry={issueQuery.refetch} />
              )}

              {/* Results */}
              {selectedIssue && issueQuery.data && !issueQuery.isLoading && (() => {
                const d = issueQuery.data
                const s = d.summary || {}
                const isTestEpic = d.issue_mode === 'tests'
                return (
                  <>
                    {/* Summary tiles */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <SummaryTile label={isTestEpic ? "Total Tests" : "Total Stories"} value={s.total_stories} color="blue" />
                      <SummaryTile label={isTestEpic ? "Done" : "Covered"} value={s.covered_stories} color="green" sub={`${s.coverage_pct}%`} />
                      <SummaryTile label={isTestEpic ? "Not Done" : "Uncovered"} value={s.uncovered_stories} color="red" />
                      <SummaryTile label="Test Cases" value={s.total_tests} color="purple" />
                    </div>

                    {/* Coverage bar */}
                    <div className="bg-gray-50 rounded-xl p-4">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-sm font-medium text-gray-600">Coverage</span>
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-bold text-brand-600">{s.coverage_pct}%</span>
                          {d.by_epic?.length > 0 && (
                            <button
                              onClick={() => exportCoverageCSV(d.by_epic, selectedIssue.key)}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-medium border border-gray-200 text-gray-600 hover:bg-white transition-colors"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Export CSV
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="bg-gray-200 rounded-full h-3">
                        <div className={`h-3 rounded-full transition-all ${s.coverage_pct === 100 ? 'bg-green-500' : s.coverage_pct >= 50 ? 'bg-yellow-400' : 'bg-red-400'}`}
                          style={{ width: `${s.coverage_pct}%` }} />
                      </div>
                    </div>

                    {/* Epic rows */}
                    <div className="space-y-3">
                      {(d.by_epic || []).map(epic => (
                        <EpicRow key={epic.epic_key} epic={epic} search="" version="" onGenerate={setGenerateTarget} />
                      ))}
                      {(!d.by_epic || d.by_epic.length === 0) && (
                        <div className="text-center py-10 text-gray-400 text-sm">
                          {selectedIssue.type === 'Epic'
                            ? 'No stories found under this epic.'
                            : 'No test coverage data found for this story.'}
                        </div>
                      )}
                    </div>

                    {/* ── AI Panels row ─────────────────────────── */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">

                      {/* ── Test Plan Panel ── */}
                      <div className="border border-gray-200 rounded-xl overflow-hidden">
                        <button
                          onClick={() => setTestPlanOpen(o => !o)}
                          className="w-full flex items-center justify-between px-4 py-3 bg-indigo-50 hover:bg-indigo-100 transition-colors"
                        >
                          <span className="flex items-center gap-2 font-semibold text-indigo-800 text-sm">
                            <FileText className="h-4 w-4" /> Test Plan
                            {testPlanSavedAt && <span className="text-xs font-normal text-green-600">· saved {timeAgo(testPlanSavedAt)}</span>}
                          </span>
                          {testPlanOpen ? <ChevronDown className="h-4 w-4 text-indigo-500" /> : <ChevronRight className="h-4 w-4 text-indigo-500" />}
                        </button>

                        {testPlanOpen && (
                          <div className="p-4 space-y-4 bg-white">
                            {/* Notes textarea — always visible */}
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-gray-600">
                                Notes for the AI <span className="text-gray-400 font-normal">(optional — AI will use these when generating)</span>
                              </label>
                              <textarea
                                rows={3}
                                value={testPlanNotes}
                                onChange={e => setTestPlanNotes(e.target.value)}
                                disabled={testPlanLoading}
                                placeholder="e.g. Focus on edge cases for offline mode. Emphasize performance under 1000 concurrent users. Skip accessibility — handled by a separate team."
                                className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 resize-y focus:outline-none focus:ring-2 focus:ring-indigo-400 placeholder-gray-300 disabled:opacity-50"
                              />
                            </div>

                            {/* Delete & start over — only when data exists */}
                            {testPlan && !testPlanLoading && (
                              <div className="flex justify-end">
                                <button
                                  onClick={() => { setTestPlan(null); setTestPlanError(null); setTestPlanSavedAt(null) }}
                                  className="text-xs text-red-500 hover:text-red-700 flex items-center gap-1 underline"
                                >
                                  Delete & start over
                                </button>
                              </div>
                            )}

                            {!testPlan && !testPlanLoading && (
                              <div className="flex justify-center gap-3 flex-wrap">
                                <button
                                  onClick={async () => {
                                    setTestPlanLoading(true); setTestPlanError(null)
                                    try {
                                      const stories = (d.by_epic || []).flatMap(e => e.stories || []).map(s => ({ key: s.key, summary: s.summary }))
                                      const result = await generateTestPlan({ issue_key: selectedIssue.key, issue_summary: selectedIssue.summary, issue_type: selectedIssue.type, stories, notes: testPlanNotes })
                                      setTestPlan(result)
                                      const saved = await saveAiContent({ issue_key: selectedIssue.key, content_type: 'test_plan', content: result })
                                      setTestPlanSavedAt(saved.generated_at)
                                    } catch(e) { setTestPlanError(e.message) }
                                    finally { setTestPlanLoading(false) }
                                  }}
                                  className="px-4 py-2 bg-indigo-600 text-white text-sm rounded-lg hover:bg-indigo-700 flex items-center gap-2"
                                >
                                  <Sparkles className="h-4 w-4" /> Generate Test Plan
                                </button>
                                <input
                                  ref={testPlanFileRef}
                                  type="file"
                                  accept=".txt,.md,.docx"
                                  className="hidden"
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0]
                                    if (!file) return
                                    setTestPlanLoading(true); setTestPlanError(null)
                                    try {
                                      const fd = new FormData()
                                      fd.append('file', file)
                                      fd.append('issue_key', selectedIssue.key)
                                      const result = await uploadTestPlanDoc(fd)
                                      setTestPlan(result)
                                      const saved = await saveAiContent({ issue_key: selectedIssue.key, content_type: 'test_plan', content: result })
                                      setTestPlanSavedAt(saved.generated_at)
                                    } catch(e) { setTestPlanError(e.message) }
                                    finally { setTestPlanLoading(false); e.target.value = '' }
                                  }}
                                />
                                <button
                                  onClick={() => testPlanFileRef.current?.click()}
                                  className="px-4 py-2 bg-white border border-indigo-300 text-indigo-600 text-sm rounded-lg hover:bg-indigo-50 flex items-center gap-2"
                                >
                                  <Paperclip className="h-4 w-4" /> Attach existing doc
                                </button>
                                <p className="w-full text-center text-xs text-gray-400">.txt · .md · .docx</p>
                              </div>
                            )}
                            {testPlanLoading && (
                              <div className="text-center py-6">
                                <div className="h-6 w-6 border-2 border-indigo-200 border-t-indigo-600 rounded-full animate-spin mx-auto mb-2" />
                                <p className="text-xs text-gray-400">AI is writing your test plan…</p>
                              </div>
                            )}
                            {testPlanError && <p className="text-sm text-red-500 text-center">{testPlanError}</p>}
                            {testPlan && !testPlanLoading && (
                              <>
                                <TestPlanView plan={testPlan} exportTitle={selectedIssue?.summary || selectedIssue?.key} attachments={testPlanAttachments} onRegen={() => { setTestPlan(null); setTestPlanError(null); setTestPlanSavedAt(null); setTestPlanAttachments([]) }} />

                                {/* Additional attached docs */}
                                {testPlanAttachments.map((att, idx) => (
                                  <details key={idx} className="border border-gray-200 rounded-lg overflow-hidden mt-2">
                                    <summary className="flex items-center gap-2 px-3 py-2 bg-gray-50 cursor-pointer text-xs font-medium text-gray-600 hover:bg-gray-100 list-none">
                                      <Paperclip className="h-3 w-3 text-gray-400 flex-shrink-0" />
                                      <span className="flex-1 truncate">{att.filename || `Attachment ${idx + 1}`}</span>
                                      <button
                                        onClick={async (e) => { e.preventDefault(); const next = testPlanAttachments.filter((_, i) => i !== idx); setTestPlanAttachments(next); await saveAiContent({ issue_key: selectedIssue.key, content_type: 'test_plan_attachments', content: { attachments: next } }) }}
                                        className="text-gray-300 hover:text-red-400 ml-2"
                                        title="Remove"
                                      ><X className="h-3 w-3" /></button>
                                    </summary>
                                    <pre className="bg-white px-4 py-3 text-xs text-gray-700 whitespace-pre-wrap leading-relaxed max-h-[400px] overflow-y-auto">{att.raw_text}</pre>
                                  </details>
                                ))}

                                {/* Attach additional doc button */}
                                <input
                                  ref={testPlanAttachFileRef}
                                  type="file"
                                  accept=".txt,.md,.docx"
                                  className="hidden"
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0]
                                    if (!file) return
                                    setTestPlanLoading(true); setTestPlanError(null)
                                    try {
                                      const fd = new FormData()
                                      fd.append('file', file)
                                      fd.append('issue_key', selectedIssue.key)
                                      const result = await uploadTestPlanDoc(fd)
                                      const next = [...testPlanAttachments, result]
                                      setTestPlanAttachments(next)
                                      await saveAiContent({ issue_key: selectedIssue.key, content_type: 'test_plan_attachments', content: { attachments: next } })
                                    } catch(err) { setTestPlanError(err.message) }
                                    finally { setTestPlanLoading(false); e.target.value = '' }
                                  }}
                                />
                                <button
                                  onClick={() => testPlanAttachFileRef.current?.click()}
                                  className="mt-2 w-full flex items-center justify-center gap-1.5 px-3 py-1.5 border border-dashed border-gray-300 rounded-lg text-xs text-gray-400 hover:border-indigo-300 hover:text-indigo-500 hover:bg-indigo-50 transition-colors"
                                >
                                  <Paperclip className="h-3 w-3" /> Attach additional doc (.txt · .md · .docx)
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {/* ── Handover Criteria Panel ── */}
                      <div className="border border-gray-200 rounded-xl overflow-hidden">
                        <button
                          onClick={() => setHandoverOpen(o => !o)}
                          className="w-full flex items-center justify-between px-4 py-3 bg-amber-50 hover:bg-amber-100 transition-colors"
                        >
                          <span className="flex items-center gap-2 font-semibold text-amber-800 text-sm">
                            <BookOpen className="h-4 w-4" /> Handover Exit Criteria
                            {handoverSavedAt && <span className="text-xs font-normal text-green-600">· saved {timeAgo(handoverSavedAt)}</span>}
                          </span>
                          {handoverOpen ? <ChevronDown className="h-4 w-4 text-amber-500" /> : <ChevronRight className="h-4 w-4 text-amber-500" />}
                        </button>

                        {handoverOpen && (
                          <div className="p-4 space-y-4 bg-white">

                            {/* Notes textarea — always visible */}
                            <div className="space-y-1">
                              <label className="text-xs font-medium text-gray-600">
                                Notes for the AI <span className="text-gray-400 font-normal">(optional — AI will use these when generating)</span>
                              </label>
                              <textarea
                                rows={3}
                                value={handoverNotes}
                                onChange={e => setHandoverNotes(e.target.value)}
                                disabled={handoverLoading}
                                placeholder="e.g. Focus on edge cases around offline mode. R&D should demo both happy path and error recovery. Pay attention to permissions for read-only users."
                                className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 resize-y focus:outline-none focus:ring-2 focus:ring-amber-400 placeholder-gray-300 disabled:opacity-50"
                              />
                            </div>

                            {/* Delete & start over — only when data exists */}
                            {handoverData && !handoverLoading && (
                              <div className="flex justify-end">
                                <button
                                  onClick={() => { setHandoverData(null); setHandoverError(null); setHandoverPushMsg(null); setHandoverSavedAt(null) }}
                                  className="text-xs text-red-500 hover:text-red-700 flex items-center gap-1 underline"
                                >
                                  Delete & start over
                                </button>
                              </div>
                            )}

                            {/* Empty state — generate button */}
                            {!handoverData && !handoverLoading && (
                              <div className="flex justify-center">
                                <button
                                  onClick={async () => {
                                    setHandoverLoading(true); setHandoverError(null)
                                    try {
                                      const stories = (d.by_epic || []).flatMap(e => e.stories || []).map(s => ({ key: s.key, summary: s.summary }))
                                      const result = await generateHandoverCrit({ issue_key: selectedIssue.key, issue_summary: selectedIssue.summary, issue_type: selectedIssue.type, stories, notes: handoverNotes })
                                      setHandoverData(result)
                                      setHandoverCommentKey(selectedIssue.key)
                                      const saved = await saveAiContent({ issue_key: selectedIssue.key, content_type: 'handover_criteria', content: result })
                                      setHandoverSavedAt(saved.generated_at)
                                    } catch(e) { setHandoverError(e.message) }
                                    finally { setHandoverLoading(false) }
                                  }}
                                  className="px-4 py-2 bg-amber-600 text-white text-sm rounded-lg hover:bg-amber-700 flex items-center gap-2"
                                >
                                  <Sparkles className="h-4 w-4" /> Generate Handover Criteria
                                </button>
                              </div>
                            )}

                            {handoverLoading && (
                              <div className="text-center py-6">
                                <div className="h-6 w-6 border-2 border-amber-200 border-t-amber-600 rounded-full animate-spin mx-auto mb-2" />
                                <p className="text-xs text-gray-400">AI is writing handover criteria…</p>
                              </div>
                            )}
                            {handoverError && <p className="text-sm text-red-500 text-center">{handoverError}</p>}

                            {handoverData && !handoverLoading && (
                              <HandoverCriteriaView
                                data={handoverData}
                                exportTitle={selectedIssue?.summary || selectedIssue?.key}
                                commentKey={handoverCommentKey}
                                pushing={handoverPushing}
                                pushMsg={handoverPushMsg}
                                onChangeKey={setHandoverCommentKey}
                                onRegen={() => { setHandoverData(null); setHandoverError(null); setHandoverPushMsg(null); setHandoverSavedAt(null) }}
                                onPush={async () => {
                                  setHandoverPushing(true); setHandoverPushMsg(null)
                                  try {
                                    const text = buildHandoverComment(handoverData, selectedIssue)
                                    await addJiraComment({ issue_key: handoverCommentKey, comment_text: text })
                                    setHandoverPushMsg({ ok: true, msg: `Comment added to ${handoverCommentKey}` })
                                  } catch(e) {
                                    const detail = e.response?.data?.detail || e.message
                                    setHandoverPushMsg({ ok: false, msg: detail })
                                  }
                                  finally { setHandoverPushing(false) }
                                }}
                              />
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )
              })()}

              {/* Empty state before search */}
              {!selectedIssue && (
                <div className="text-center py-16 text-gray-400">
                  <FlaskConical className="h-12 w-12 mx-auto mb-3 text-gray-200" />
                  <p className="font-medium">Search for an Epic or Story above</p>
                  <p className="text-sm mt-1 text-gray-300">Type a key like TMT0-100 or any keyword</p>
                </div>
              )}
            </div>
          )}

          {/* ═══ TAB 3: Unlinked Tests ═══ */}
          {tab === 'Unlinked Tests' && (
            <div className="p-5 space-y-4">
              {unlinkedQuery.isLoading && (
                <div className="text-center py-12">
                  <div className="h-8 w-8 border-2 border-brand-200 border-t-brand-600 rounded-full animate-spin mx-auto mb-3" />
                  <p className="text-sm text-gray-500">Loading unlinked tests (last 4 months)…</p>
                </div>
              )}
              {unlinkedQuery.isError && <ErrorState message={unlinkedQuery.error?.message} onRetry={unlinkedQuery.refetch} />}

              {!unlinkedQuery.isLoading && !unlinkedQuery.isError && (
                <>
                  <div className="flex items-center justify-between flex-wrap gap-3">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-5 w-5 text-orange-500" />
                      <span className="font-medium text-gray-700">
                        {unlinkedQuery.data?.length || 0} test cases not linked to any story
                      </span>
                    </div>
                    <input
                      className="text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white w-56"
                      placeholder="Search by key or title..."
                      value={unlinkedSearch}
                      onChange={e => setUnlinkedSearch(e.target.value)}
                    />
                  </div>

                  {assignSuccess && (
                    <div className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-lg px-4 py-3 text-sm text-green-700">
                      <CheckCircle2 className="h-4 w-4" />
                      {assignSuccess.actions?.join(' · ')}
                      <button className="ml-auto" onClick={() => setAssignSuccess(null)}><X className="h-4 w-4" /></button>
                    </div>
                  )}

                  <div className="overflow-x-auto rounded-lg border border-gray-200">
                    <table className="min-w-full text-sm bg-white">
                      <thead className="bg-gray-50 border-b border-gray-200">
                        <tr>
                          {['Test Key', 'Summary', 'Status', 'Version(s)', 'Actions'].map(h => (
                            <th key={h} className="px-4 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {filteredUnlinked.map(test => (
                          <tr key={test.key} className="hover:bg-gray-50">
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <a href={test.url} target="_blank" rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-brand-600 font-mono text-xs font-medium hover:underline">
                                {test.key} <ExternalLink className="h-3 w-3" />
                              </a>
                            </td>
                            <td className="px-4 py-2.5 text-gray-700 max-w-sm">
                              <span className="line-clamp-2">{test.summary}</span>
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <StatusChanger testKey={test.key} currentStatus={test.status} />
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap text-xs text-gray-500">
                              {test.versions?.length > 0 ? test.versions.join(', ') : (
                                <span className="text-orange-500 font-medium">No version</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <button
                                onClick={() => setAssignTarget(test.key)}
                                className="inline-flex items-center gap-1.5 text-xs bg-brand-600 hover:bg-brand-700 text-white px-3 py-1.5 rounded-lg transition-colors"
                              >
                                <Link2 className="h-3.5 w-3.5" />
                                Assign to Story
                              </button>
                            </td>
                          </tr>
                        ))}
                        {filteredUnlinked.length === 0 && (
                          <tr>
                            <td colSpan={5} className="text-center py-10 text-gray-400 text-sm">
                              {unlinkedQuery.data?.length === 0
                                ? '🎉 All test cases are linked to stories!'
                                : 'No results match your search.'}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Assign Dialog */}
      {assignTarget && (
        <AssignDialog
          testKey={assignTarget}
          versions={versionsQuery.data || []}
          onClose={() => setAssignTarget(null)}
          onSuccess={(data) => { setAssignTarget(null); setAssignSuccess(data) }}
        />
      )}

      {/* Generate Test Cases Modal */}
      {generateTarget && (
        <GenerateTestModal
          storyKey={generateTarget.storyKey}
          storySummary={generateTarget.storySummary}
          version={selectedVersion}
          onClose={() => setGenerateTarget(null)}
          onCreated={() => { setGenerateTarget(null) }}
        />
      )}
    </div>
  )
}

// ── Utilities ─────────────────────────────────────────────────────────────

function timeAgo(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const diff = Math.floor((Date.now() - d) / 1000)
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return `${Math.floor(diff / 86400)}d ago`
}

// ── Test Plan & Handover helpers ──────────────────────────────────────────

function buildHandoverComment(data, issue) {
  const lines = [
    `📋 Handover Exit Criteria — ${issue?.key}: ${issue?.summary}`,
    '',
    data.intro || '',
    '',
  ]
  ;(data.criteria || []).forEach((c, i) => {
    lines.push(`${i + 1}. [${c.priority === 'must' ? '✅ MUST' : '👍 NICE'}] ${c.title}`)
    lines.push(`   ${c.description}`)
    ;(c.steps || []).forEach(s => lines.push(`   • ${s}`))
    lines.push('')
  })
  return lines.join('\n')
}

const TYPE_COLORS = {
  Functional:  'bg-blue-100 text-blue-700 border-blue-200',
  Negative:    'bg-red-100 text-red-700 border-red-200',
  'Edge Cases':'bg-orange-100 text-orange-700 border-orange-200',
  Performance: 'bg-purple-100 text-purple-700 border-purple-200',
}
const PHASE_COLORS = {
  Setup:          'bg-gray-100 text-gray-700',
  'Core Flow':    'bg-blue-100 text-blue-700',
  'Negative Tests':'bg-red-100 text-red-700',
  'Edge Cases':   'bg-orange-100 text-orange-700',
  'Sign-off':     'bg-green-100 text-green-700',
}

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function buildTestPlanHTML(plan, title, attachments = []) {
  const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  const scopeRows = side =>
    (plan.scope?.[side] || []).map(i => `<li>${esc(i)}</li>`).join('')
  const testTypesHTML = (plan.test_types || []).map(tt => `
    <div style="margin-bottom:8px;padding:8px;border:1px solid #ccc;border-radius:4px;">
      <strong>${esc(tt.type)}</strong>${tt.applicable === false ? ' <em>(N/A)</em>' : ''}
      ${tt.description ? `<p style="margin:4px 0 4px 0;font-size:0.9em;color:#555;">${esc(tt.description)}</p>` : ''}
      ${(tt.scenarios || []).length ? `<ul style="margin:4px 0 0 16px;">${(tt.scenarios).map(s=>`<li>${esc(s)}</li>`).join('')}</ul>` : ''}
    </div>`).join('')
  const flowHTML = (plan.test_flow || []).map((step,idx,arr) => `
    <span style="display:inline-block;margin:0 4px 4px 0;padding:6px 10px;background:#e0e7ff;border-radius:4px;font-size:0.85em;">
      <strong>${step.step}. ${esc(step.phase)}</strong><br/>${esc(step.action)}<br/><em style="font-size:0.85em;color:#666;">${esc(step.validation)}</em>
    </span>${idx < arr.length-1 ? '<span style="margin:0 2px;">&#8594;</span>' : ''}`).join('')
  const areasHTML = (plan.coverage_areas || []).map(area => `
    <div style="margin-bottom:8px;padding:8px;border:1px solid #ddd;border-radius:4px;">
      <strong>${esc(area.area)}</strong> <span style="font-size:0.8em;color:#888;">(${esc(area.priority)} priority, ~${area.test_count_estimate} TCs)</span>
      ${(area.tests||[]).length ? `<ul style="margin:4px 0 0 16px;">${(area.tests).map(t=>`<li style="font-size:0.9em;">${esc(t)}</li>`).join('')}</ul>` : ''}
    </div>`).join('')
  const risksHTML = (plan.risks || []).map(r => `
    <div style="margin-bottom:8px;padding:8px;background:#fefce8;border:1px solid #fde047;border-radius:4px;">
      <strong>&#9888; ${esc(r.risk)}</strong>
      <p style="margin:4px 0 0 0;font-size:0.9em;">${esc(r.mitigation)}</p>
    </div>`).join('')

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
  body{font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1f2937;max-width:900px;margin:40px auto;padding:0 24px;}
  h1{font-size:1.5em;color:#312e81;border-bottom:2px solid #c7d2fe;padding-bottom:8px;}
  h2{font-size:1.1em;color:#374151;text-transform:uppercase;letter-spacing:0.05em;margin:20px 0 8px;}
  .summary{background:#eef2ff;padding:12px;border-radius:6px;line-height:1.6;}
  .scope{display:flex;gap:16px;margin-bottom:12px;}
  .scope-in{flex:1;background:#f0fdf4;padding:10px;border-radius:6px;}
  .scope-out{flex:1;background:#fef2f2;padding:10px;border-radius:6px;}
  ul{padding-left:20px;margin:4px 0;}
  li{margin-bottom:3px;}
</style>
</head><body>
<h1>${esc(title)}</h1>
${plan.executive_summary ? `<div class="summary">${esc(plan.executive_summary)}</div>` : ''}
${plan.scope ? `<h2>Scope</h2><div class="scope">
  <div class="scope-in"><strong style="color:#15803d;">In Scope</strong><ul>${scopeRows('in_scope')}</ul></div>
  <div class="scope-out"><strong style="color:#b91c1c;">Out of Scope</strong><ul>${scopeRows('out_of_scope')}</ul></div>
</div>` : ''}
${plan.test_types?.length ? `<h2>Test Types</h2>${testTypesHTML}` : ''}
${plan.test_flow?.length ? `<h2>Test Flow</h2><div style="margin-bottom:12px;">${flowHTML}</div>` : ''}
${plan.coverage_areas?.length ? `<h2>Coverage Areas</h2>${areasHTML}` : ''}
${plan.risks?.length ? `<h2>Risks &amp; Mitigations</h2>${risksHTML}` : ''}
${plan.estimated_test_cases ? `<p style="text-align:center;color:#9ca3af;font-size:0.85em;">Estimated total test cases: <strong>${plan.estimated_test_cases}</strong></p>` : ''}
${attachments.length ? `<hr style="margin:32px 0;border:none;border-top:2px solid #c7d2fe;"/>
<h2 style="font-size:1.1em;color:#374151;text-transform:uppercase;letter-spacing:0.05em;margin:0 0 12px;">Additional Documents</h2>
${attachments.map(a => `<div style="margin-bottom:24px;">
  <p style="font-weight:bold;color:#4b5563;margin:0 0 6px;font-size:0.9em;">${esc(a.filename || '')}</p>
  <pre style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:12px;font-size:0.82em;white-space:pre-wrap;word-break:break-word;color:#374151;">${esc(a.raw_text || '')}</pre>
</div>`).join('')}` : ''}
</body></html>`
}

function buildHandoverHTML(data, title) {
  const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  const criteriaHTML = (data.criteria || []).map(c => `
    <div style="margin-bottom:12px;border:1px solid ${c.priority==='must'?'#fcd34d':'#e5e7eb'};border-radius:6px;overflow:hidden;">
      <div style="padding:8px 12px;background:${c.priority==='must'?'#fffbeb':'#f9fafb'};">
        <span style="font-size:0.8em;font-weight:bold;padding:2px 6px;background:${c.priority==='must'?'#fde68a':'#e5e7eb'};border-radius:3px;">${c.priority==='must'?'MUST':'NICE'}</span>
        <strong style="margin-left:8px;">${esc(c.title)}</strong>
        <span style="font-size:0.8em;color:#6b7280;margin-left:8px;">${esc(c.category)}</span>
      </div>
      <div style="padding:8px 12px;">
        <p style="color:#4b5563;margin:0 0 8px;font-size:0.9em;">${esc(c.description)}</p>
        <ol style="margin:0;padding-left:20px;">
          ${(c.steps||[]).map(s=>`<li style="font-size:0.9em;margin-bottom:4px;">${esc(s)}</li>`).join('')}
        </ol>
      </div>
    </div>`).join('')

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"/>
<style>
  body{font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#1f2937;max-width:900px;margin:40px auto;padding:0 24px;}
  h1{font-size:1.5em;color:#92400e;border-bottom:2px solid #fcd34d;padding-bottom:8px;}
  .intro{background:#fffbeb;padding:12px;border-radius:6px;line-height:1.6;color:#78350f;font-size:0.9em;margin-bottom:16px;}
</style>
</head><body>
<h1>${esc(title)}</h1>
${data.intro ? `<div class="intro">${esc(data.intro)}</div>` : ''}
${criteriaHTML}
</body></html>`
}

function RawTextPlanView({ plan, onRegen, exportTitle, attachments = [] }) {
  const slug = (exportTitle || 'test-plan').replace(/[^a-z0-9]/gi,'_').toLowerCase()
  const date = new Date().toISOString().slice(0,10)
  const buildTxtExport = () => {
    let out = plan.raw_text || ''
    if (attachments.length) {
      out += '\n\n' + '='.repeat(60) + '\nADDITIONAL DOCUMENTS\n' + '='.repeat(60)
      attachments.forEach(a => {
        out += `\n\n--- ${a.filename || 'Attachment'} ---\n${a.raw_text || ''}`
      })
    }
    return out
  }
  return (
    <div className="space-y-3 text-sm">
      <div className="flex justify-end items-center gap-2">
        {plan.filename && <span className="text-xs text-gray-400 flex items-center gap-1"><Paperclip className="h-3 w-3" />{plan.filename}</span>}
        <button
          onClick={() => downloadBlob(buildTxtExport(), `test-plan_${slug}_${date}.txt`, 'text/plain')}
          className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1"
        >
          <Download className="h-3 w-3" /> TXT
        </button>
        <button onClick={onRegen} className="text-xs text-indigo-500 hover:text-indigo-700 flex items-center gap-1">
          <Wand2 className="h-3 w-3" /> Replace
        </button>
      </div>
      <pre className="bg-gray-50 rounded-lg p-4 text-xs text-gray-700 whitespace-pre-wrap leading-relaxed overflow-x-auto max-h-[600px] overflow-y-auto border border-gray-100">
        {plan.raw_text}
      </pre>
    </div>
  )
}

function TestPlanView({ plan, onRegen, exportTitle, attachments = [] }) {
  if (plan?.raw_text) return <RawTextPlanView plan={plan} onRegen={onRegen} exportTitle={exportTitle} attachments={attachments} />
  const [expandedType, setExpandedType] = useState(null)
  const [expandedArea, setExpandedArea] = useState(null)
  const slug = (exportTitle || 'test-plan').replace(/[^a-z0-9]/gi,'_').toLowerCase()
  const date = new Date().toISOString().slice(0,10)
  return (
    <div className="space-y-4 text-sm">
      {/* Action bar */}
      <div className="flex justify-end items-center gap-2">
        <button
          onClick={() => downloadBlob(buildTestPlanHTML(plan, exportTitle || 'Test Plan', attachments), `test-plan_${slug}_${date}.html`, 'text/html')}
          className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1"
          title="Export as HTML"
        >
          <Download className="h-3 w-3" /> HTML
        </button>
        <button
          onClick={() => downloadBlob(buildTestPlanHTML(plan, exportTitle || 'Test Plan', attachments), `test-plan_${slug}_${date}.doc`, 'application/msword')}
          className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1"
          title="Export as Word document"
        >
          <FileText className="h-3 w-3" /> Doc
        </button>
        <button onClick={onRegen} className="text-xs text-indigo-500 hover:text-indigo-700 flex items-center gap-1">
          <Wand2 className="h-3 w-3" /> Regenerate
        </button>
      </div>

      {/* Executive Summary */}
      {plan.executive_summary && (
        <div className="bg-indigo-50 rounded-lg p-3 text-indigo-900 leading-relaxed">
          {plan.executive_summary}
        </div>
      )}

      {/* Scope */}
      {plan.scope && (
        <div className="grid grid-cols-2 gap-3">
          <div className="bg-green-50 rounded-lg p-3">
            <p className="font-semibold text-green-700 mb-1.5 text-xs uppercase tracking-wide">In Scope</p>
            <ul className="space-y-1">
              {(plan.scope.in_scope || []).map((item, i) => (
                <li key={i} className="flex gap-1.5 text-green-800"><span className="mt-0.5 text-green-500 flex-shrink-0">✓</span>{item}</li>
              ))}
            </ul>
          </div>
          <div className="bg-red-50 rounded-lg p-3">
            <p className="font-semibold text-red-700 mb-1.5 text-xs uppercase tracking-wide">Out of Scope</p>
            <ul className="space-y-1">
              {(plan.scope.out_of_scope || []).map((item, i) => (
                <li key={i} className="flex gap-1.5 text-red-800"><span className="mt-0.5 text-red-400 flex-shrink-0">✗</span>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Test Types */}
      {plan.test_types && (
        <div>
          <p className="font-semibold text-gray-700 mb-2 text-xs uppercase tracking-wide">Test Types</p>
          <div className="grid grid-cols-2 gap-2">
            {plan.test_types.map(tt => (
              <div key={tt.type}
                className={`border rounded-lg overflow-hidden cursor-pointer transition-all ${TYPE_COLORS[tt.type] || 'bg-gray-100 text-gray-700 border-gray-200'}`}
                onClick={() => setExpandedType(expandedType === tt.type ? null : tt.type)}>
                <div className="px-3 py-2 flex items-center justify-between">
                  <span className="font-semibold">{tt.type}</span>
                  {tt.applicable === false
                    ? <span className="text-xs opacity-60">N/A</span>
                    : <span className="text-xs opacity-70">{(tt.scenarios || []).length} scenarios</span>}
                </div>
                {expandedType === tt.type && tt.applicable !== false && (
                  <div className="bg-white bg-opacity-60 px-3 py-2 border-t border-current border-opacity-20">
                    <p className="text-xs opacity-70 mb-1.5">{tt.description}</p>
                    <ul className="space-y-1">
                      {(tt.scenarios || []).map((sc, i) => (
                        <li key={i} className="flex gap-1.5 text-xs"><span className="flex-shrink-0 opacity-50">•</span>{sc}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Test Flow */}
      {plan.test_flow && plan.test_flow.length > 0 && (
        <div>
          <p className="font-semibold text-gray-700 mb-2 text-xs uppercase tracking-wide">Test Flow</p>
          <div className="overflow-x-auto">
            <div className="flex gap-0 min-w-max">
              {plan.test_flow.map((step, idx) => (
                <div key={step.step} className="flex items-center">
                  <div className="w-36 flex-shrink-0">
                    <div className={`rounded-lg p-2.5 text-xs ${PHASE_COLORS[step.phase] || 'bg-gray-100 text-gray-700'}`}>
                      <div className="font-bold mb-0.5 flex items-center gap-1">
                        <span className="bg-white bg-opacity-50 rounded-full w-4 h-4 flex items-center justify-center text-xs font-bold">{step.step}</span>
                        {step.phase}
                      </div>
                      <p className="opacity-80 leading-tight">{step.action}</p>
                      <p className="opacity-60 mt-1 text-xs italic">{step.validation}</p>
                    </div>
                  </div>
                  {idx < plan.test_flow.length - 1 && (
                    <div className="text-gray-300 px-1 flex-shrink-0 text-lg">→</div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Coverage Areas */}
      {plan.coverage_areas && plan.coverage_areas.length > 0 && (
        <div>
          <p className="font-semibold text-gray-700 mb-2 text-xs uppercase tracking-wide">Coverage Areas</p>
          <div className="space-y-1.5">
            {plan.coverage_areas.map(area => (
              <div key={area.area} className="border border-gray-200 rounded-lg overflow-hidden">
                <button
                  onClick={() => setExpandedArea(expandedArea === area.area ? null : area.area)}
                  className="w-full flex items-center justify-between px-3 py-2 hover:bg-gray-50"
                >
                  <div className="flex items-center gap-2">
                    <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${area.priority === 'high' ? 'bg-red-100 text-red-600' : area.priority === 'medium' ? 'bg-yellow-100 text-yellow-700' : 'bg-gray-100 text-gray-500'}`}>
                      {area.priority}
                    </span>
                    <span className="font-medium text-gray-800">{area.area}</span>
                  </div>
                  <span className="text-xs text-gray-400">~{area.test_count_estimate} TCs</span>
                </button>
                {expandedArea === area.area && (
                  <div className="px-3 pb-2 space-y-1">
                    {(area.tests || []).map((t, i) => (
                      <p key={i} className="text-xs text-gray-600 flex gap-1.5"><span className="text-gray-300">•</span>{t}</p>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Risks */}
      {plan.risks && plan.risks.length > 0 && (
        <div>
          <p className="font-semibold text-gray-700 mb-2 text-xs uppercase tracking-wide">Risks & Mitigations</p>
          <div className="space-y-2">
            {plan.risks.map((r, i) => (
              <div key={i} className="bg-yellow-50 border border-yellow-200 rounded-lg p-2.5">
                <p className="font-medium text-yellow-800 flex gap-1.5"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />{r.risk}</p>
                <p className="text-yellow-700 mt-1 ml-5 text-xs">{r.mitigation}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {plan.estimated_test_cases && (
        <p className="text-center text-xs text-gray-400">Estimated total test cases: <strong>{plan.estimated_test_cases}</strong></p>
      )}
    </div>
  )
}

function HandoverCriteriaView({ data, commentKey, pushing, pushMsg, onChangeKey, onRegen, onPush, exportTitle }) {
  const slug = (exportTitle || 'handover').replace(/[^a-z0-9]/gi,'_').toLowerCase()
  const date = new Date().toISOString().slice(0,10)
  return (
    <div className="space-y-3 text-sm">
      <div className="flex justify-end items-center gap-2">
        <button
          onClick={() => downloadBlob(buildHandoverHTML(data, exportTitle || 'Handover Exit Criteria'), `handover_${slug}_${date}.html`, 'text/html')}
          className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1"
          title="Export as HTML"
        >
          <Download className="h-3 w-3" /> HTML
        </button>
        <button
          onClick={() => downloadBlob(buildHandoverHTML(data, exportTitle || 'Handover Exit Criteria'), `handover_${slug}_${date}.doc`, 'application/msword')}
          className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1"
          title="Export as Word document"
        >
          <FileText className="h-3 w-3" /> Doc
        </button>
        <button onClick={onRegen} className="text-xs text-amber-500 hover:text-amber-700 flex items-center gap-1">
          <Wand2 className="h-3 w-3" /> Regenerate
        </button>
      </div>

      {data.intro && (
        <div className="bg-amber-50 rounded-lg p-3 text-amber-900 text-xs leading-relaxed">{data.intro}</div>
      )}

      {(!data.criteria || data.criteria.length === 0) && (
        <div className="text-center py-4 text-amber-600 text-xs">
          No criteria were generated. Click <strong>Regenerate</strong> to try again.
        </div>
      )}

      <div className="space-y-3">
        {(data.criteria || []).map(c => (
          <div key={c.id} className={`border rounded-lg overflow-hidden ${c.priority === 'must' ? 'border-amber-300' : 'border-gray-200'}`}>
            <div className={`px-3 py-2 flex items-start gap-2 ${c.priority === 'must' ? 'bg-amber-50' : 'bg-gray-50'}`}>
              <span className={`text-xs px-1.5 py-0.5 rounded font-semibold flex-shrink-0 mt-0.5 ${c.priority === 'must' ? 'bg-amber-200 text-amber-800' : 'bg-gray-200 text-gray-600'}`}>
                {c.priority === 'must' ? '✅ MUST' : '👍 NICE'}
              </span>
              <div>
                <p className="font-semibold text-gray-800">{c.title}</p>
                <p className="text-xs text-gray-500 mt-0.5">{c.category}</p>
              </div>
            </div>
            <div className="px-3 py-2 space-y-1.5">
              <p className="text-xs text-gray-600">{c.description}</p>
              <ol className="space-y-1 mt-2">
                {(c.steps || []).map((step, i) => (
                  <li key={i} className="flex gap-2 text-xs text-gray-700">
                    <span className="bg-amber-100 text-amber-700 rounded-full w-4 h-4 flex items-center justify-center font-bold flex-shrink-0">{i+1}</span>
                    {step}
                  </li>
                ))}
              </ol>
            </div>
          </div>
        ))}
      </div>

      {/* Push to Jira */}
      <div className="border-t border-gray-200 pt-3 space-y-2">
        <p className="text-xs font-medium text-gray-600">Push as Jira comment</p>
        <div className="flex gap-2">
          <input
            className="flex-1 text-xs border border-gray-200 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-300"
            placeholder="Issue key (e.g. TMT0-123)"
            value={commentKey}
            onChange={e => onChangeKey(e.target.value)}
          />
          <button
            onClick={onPush}
            disabled={pushing || !commentKey.trim()}
            className="px-3 py-1.5 bg-amber-600 text-white text-xs rounded-lg hover:bg-amber-700 disabled:opacity-50 flex items-center gap-1.5"
          >
            {pushing ? <div className="h-3 w-3 border border-white border-t-transparent rounded-full animate-spin" /> : <Link2 className="h-3 w-3" />}
            Push to Jira
          </button>
        </div>
        {pushMsg && (
          <p className={`text-xs flex items-center gap-1 ${pushMsg.ok ? 'text-green-600' : 'text-red-500'}`}>
            {pushMsg.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
            {pushMsg.msg}
          </p>
        )}
      </div>
    </div>
  )
}

function SummaryTile({ label, value, color, sub }) {
  const colors = {
    blue:   'text-blue-600',
    green:  'text-green-600',
    red:    'text-red-500',
    purple: 'text-purple-600',
    indigo: 'text-indigo-600',
  }
  return (
    <div className="bg-gray-50 rounded-xl p-4 text-center">
      <p className={`text-3xl font-bold ${colors[color]}`}>{value ?? '—'}</p>
      {sub && <p className="text-sm font-semibold text-gray-500">{sub}</p>}
      <p className="text-xs text-gray-400 mt-0.5">{label}</p>
    </div>
  )
}
