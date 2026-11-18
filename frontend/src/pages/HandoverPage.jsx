import React, { useState, useCallback, useRef, useEffect } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  PackageCheck, Search, Loader2, ChevronRight, ChevronDown,
  Video, Figma, FileText, Send, Globe, Download, CheckCircle2,
  AlertCircle, Sparkles, ExternalLink, Copy, Check, RefreshCw,
  BookOpen, Bug, TestTube2, ArrowRight, Presentation, Monitor, Eye, EyeOff
} from 'lucide-react'
import api from '../services/api'

// ─── tiny helpers ────────────────────────────────────────────────────────────

function Badge({ text, color = 'blue' }) {
  const map = {
    blue: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300',
    green: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300',
    yellow: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300',
    red: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
    purple: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300',
    grey: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300',
  }
  return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${map[color] ?? map.grey}`}>{text}</span>
}

function StatusBadge({ status }) {
  const s = (status || '').toLowerCase()
  const color = s.includes('done') || s.includes('closed') ? 'green'
    : s.includes('progress') ? 'blue'
    : s.includes('block') ? 'red'
    : 'grey'
  return <Badge text={status} color={color} />
}

function RecBadge({ rec }) {
  const r = (rec || '').toLowerCase()
  const color = r === 'pass' ? 'green' : r === 'conditional' ? 'yellow' : r === 'not_ready' ? 'red' : 'grey'
  const label = r === 'pass' ? '✓ Pass' : r === 'conditional' ? '⚠ Conditional' : r === 'not_ready' ? '✗ Not Ready' : rec
  return <Badge text={label} color={color} />
}

function CopyBtn({ text }) {
  const [copied, setCopied] = useState(false)
  function copy() {
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })
  }
  return (
    <button onClick={copy} className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors" title="Copy">
      {copied ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  )
}

// ─── Step indicator ───────────────────────────────────────────────────────────

const STEPS = ['Load Issue', 'Configure', 'Generate', 'Actions']

function StepBar({ current }) {
  return (
    <div className="flex items-center gap-0 mb-6">
      {STEPS.map((s, i) => (
        <div key={s} className="flex items-center">
          <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium transition-colors
            ${i < current ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300'
              : i === current ? 'bg-indigo-600 text-white shadow'
              : 'bg-gray-100 text-gray-400 dark:bg-gray-800 dark:text-gray-500'}`}>
            {i < current
              ? <CheckCircle2 className="h-4 w-4" />
              : <span className="h-4 w-4 inline-flex items-center justify-center rounded-full border-2 border-current text-xs font-bold">{i + 1}</span>}
            <span className="hidden sm:inline">{s}</span>
          </div>
          {i < STEPS.length - 1 && (
            <ArrowRight className={`h-4 w-4 mx-1 ${i < current ? 'text-green-400' : 'text-gray-300 dark:text-gray-600'}`} />
          )}
        </div>
      ))}
    </div>
  )
}

// ─── Step 1: Load Issue ───────────────────────────────────────────────────────

function StepLoadIssue({ onLoaded }) {
  const [key, setKey] = useState('')
  const load = useMutation({
    mutationFn: (k) => api.post('/handover/issue', { issue_key: k }),
    onSuccess: (data) => onLoaded(data),
  })
  return (
    <div className="max-w-lg mx-auto">
      <div className="flex items-center gap-3 mb-6">
        <div className="bg-indigo-100 dark:bg-indigo-900/40 p-2.5 rounded-xl">
          <Search className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100">Load Jira Issue</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">Enter an epic or story key to begin</p>
        </div>
      </div>
      <div className="flex gap-2">
        <input
          value={key}
          onChange={e => setKey(e.target.value.toUpperCase())}
          onKeyDown={e => e.key === 'Enter' && key && load.mutate(key)}
          placeholder="e.g. TMT0-42186"
          className="flex-1 px-3 py-2.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono"
        />
        <button
          onClick={() => key && load.mutate(key)}
          disabled={!key || load.isPending}
          className="px-5 py-2.5 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 transition-colors"
        >
          {load.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Load
        </button>
      </div>
      {load.isError && (
        <p className="mt-3 text-sm text-red-600 dark:text-red-400 flex items-center gap-1.5">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {load.error?.response?.data?.detail || load.error?.message || 'Failed to load issue'}
        </p>
      )}
    </div>
  )
}

// ─── Issue tree preview ───────────────────────────────────────────────────────

function IssueTree({ issueData }) {
  const [open, setOpen] = useState(false)
  const { root, children = [], linked_tests = [], linked_bugs = [] } = issueData
  return (
    <div className="bg-gray-50 dark:bg-gray-800/50 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400">{root.key}</span>
            <Badge text={root.issuetype} color="purple" />
            <StatusBadge status={root.status} />
            {root.fix_versions?.map(v => <Badge key={v} text={v} color="blue" />)}
          </div>
          <p className="mt-1 text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">{root.summary}</p>
        </div>
        <button onClick={() => setOpen(o => !o)} className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
      </div>

      {/* stats row */}
      <div className="flex items-center gap-4 mt-3 text-xs text-gray-500 dark:text-gray-400">
        {children.length > 0 && <span className="flex items-center gap-1"><BookOpen className="h-3.5 w-3.5" />{children.length} children</span>}
        {linked_tests.length > 0 && <span className="flex items-center gap-1 text-green-600 dark:text-green-400"><TestTube2 className="h-3.5 w-3.5" />{linked_tests.length} tests</span>}
        {linked_bugs.length > 0 && <span className="flex items-center gap-1 text-red-600 dark:text-red-400"><Bug className="h-3.5 w-3.5" />{linked_bugs.length} bugs</span>}
      </div>

      {open && (
        <div className="mt-3 space-y-1.5 max-h-48 overflow-y-auto">
          {children.slice(0, 25).map(c => (
            <div key={c.key} className="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-300 pl-3 border-l-2 border-indigo-200 dark:border-indigo-800">
              <span className="font-mono font-bold text-indigo-500">{c.key}</span>
              <StatusBadge status={c.status} />
              <span className="truncate">{c.summary}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Step 2: Configure ────────────────────────────────────────────────────────

function StepConfigure({ issueData, onGenerate, generating }) {
  const [recordingUrl, setRecordingUrl] = useState('')
  const [figmaUrl, setFigmaUrl] = useState(issueData.figma_urls?.[0] || '')
  const [notes, setNotes] = useState('')
  const [envOpen, setEnvOpen] = useState(false)
  const [envUrl, setEnvUrl] = useState('')
  const [envUser, setEnvUser] = useState('')
  const [envPassword, setEnvPassword] = useState('')
  const [envHint, setEnvHint] = useState('')
  const [showPwd, setShowPwd] = useState(false)

  return (
    <div className="space-y-5">
      <IssueTree issueData={issueData} />

      <div className="grid grid-cols-1 gap-4">
        {/* Recording URL */}
        <div>
          <label className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
            <Video className="h-4 w-4 text-blue-500" />
            Recording URL
            <span className="text-xs text-gray-400 font-normal">(SharePoint / Teams)</span>
          </label>
          <input
            value={recordingUrl}
            onChange={e => setRecordingUrl(e.target.value)}
            placeholder="https://symkabat-my.sharepoint.com/..."
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {/* Figma URL */}
        <div>
          <label className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
            <Figma className="h-4 w-4 text-pink-500" />
            Figma URL
            <span className="text-xs text-gray-400 font-normal">(auto-detected from Jira links if blank)</span>
          </label>
          <input
            value={figmaUrl}
            onChange={e => setFigmaUrl(e.target.value)}
            placeholder="https://www.figma.com/design/..."
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        {/* Environment capture (collapsible) */}
        <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
          <button
            onClick={() => setEnvOpen(o => !o)}
            className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-gray-800/60 hover:bg-gray-100 dark:hover:bg-gray-800 text-left transition-colors"
          >
            <Monitor className="h-4 w-4 text-emerald-500 shrink-0" />
            <span className="flex-1 text-sm font-semibold text-gray-800 dark:text-gray-200">Live Environment</span>
            <span className="text-xs text-gray-400 mr-2">Browse & screenshot the real feature</span>
            {envOpen ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}
          </button>

          {envOpen && (
            <div className="px-4 py-4 space-y-3 bg-white dark:bg-gray-900/40 border-t border-gray-200 dark:border-gray-700">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                The backend will log in with Playwright, take screenshots of the live feature, and embed them in the presentation.
              </p>
              <div className="grid grid-cols-1 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">Environment URL</label>
                  <input
                    value={envUrl}
                    onChange={e => setEnvUrl(e.target.value)}
                    placeholder="https://dev1-nati.citylab.local/"
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">Username</label>
                    <input
                      value={envUser}
                      onChange={e => setEnvUser(e.target.value)}
                      placeholder="sm1_dev1"
                      className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">Password</label>
                    <div className="relative">
                      <input
                        type={showPwd ? 'text' : 'password'}
                        value={envPassword}
                        onChange={e => setEnvPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full px-3 py-2 pr-9 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      <button onClick={() => setShowPwd(v => !v)} className="absolute right-2.5 top-2.5 text-gray-400 hover:text-gray-600">
                        {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1 block">Feature hint <span className="font-normal text-gray-400">(helps navigate to the right screen)</span></label>
                  <input
                    value={envHint}
                    onChange={e => setEnvHint(e.target.value)}
                    placeholder="PTZ control, video module…"
                    className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Notes */}
        <div>
          <label className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
            <FileText className="h-4 w-4 text-gray-400" />
            Additional Notes
            <span className="text-xs text-gray-400 font-normal">(optional)</span>
          </label>
          <textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            rows={3}
            placeholder="Any extra context for the AI — known issues, demo scenarios, stakeholder notes…"
            className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
          />
        </div>
      </div>

      <button
        onClick={() => onGenerate({ recordingUrl, figmaUrl, notes, envUrl, envUser, envPassword, envHint })}
        disabled={generating}
        className="w-full py-3 bg-indigo-600 text-white rounded-xl font-semibold text-sm hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors shadow-sm"
      >
        {generating
          ? <><Loader2 className="h-4 w-4 animate-spin" />{envUrl ? 'Capturing env + generating…' : 'Generating handover document…'}</>
          : <><Sparkles className="h-4 w-4" />Generate Handover Document</>}
      </button>
    </div>
  )
}

// ─── Requirement row ──────────────────────────────────────────────────────────

function ReqRow({ req }) {
  const statusColor = req.status === 'verified' ? 'text-green-600 dark:text-green-400'
    : req.status === 'partial' ? 'text-yellow-600 dark:text-yellow-400'
    : 'text-gray-400'
  const statusIcon = req.status === 'verified' ? '✓' : req.status === 'partial' ? '~' : '—'
  return (
    <tr className="border-b border-gray-100 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800/40">
      <td className="py-2 pr-3 font-mono text-xs text-indigo-600 dark:text-indigo-400 whitespace-nowrap">{req.id}</td>
      <td className="py-2 pr-3 text-sm text-gray-700 dark:text-gray-300">{req.text}</td>
      <td className={`py-2 text-sm font-bold ${statusColor} whitespace-nowrap`}>{statusIcon} {req.status}</td>
    </tr>
  )
}

// ─── Slide card ───────────────────────────────────────────────────────────────

function SlideCard({ slide }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-3 px-4 py-3 bg-gray-50 dark:bg-gray-800/60 hover:bg-gray-100 dark:hover:bg-gray-800 text-left transition-colors"
      >
        <span className="shrink-0 w-6 h-6 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center justify-center">
          {slide.slide}
        </span>
        <span className="flex-1 text-sm font-semibold text-gray-800 dark:text-gray-200">{slide.title}</span>
        {open ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}
      </button>
      {open && (
        <div className="px-4 py-3 space-y-2 bg-white dark:bg-gray-900/40">
          <p className="text-sm text-gray-600 dark:text-gray-300 whitespace-pre-line">{slide.content}</p>
          {slide.action && (
            <div className="flex items-start gap-2 text-xs bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-300 rounded px-3 py-2">
              <span className="font-semibold shrink-0">🖥 Show:</span>
              <span>{slide.action}</span>
            </div>
          )}
          {slide.narration && (
            <div className="text-xs text-gray-500 dark:text-gray-400 italic border-l-2 border-indigo-200 dark:border-indigo-800 pl-3">
              <span className="font-semibold not-italic">🎙 Narration: </span>{slide.narration}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Step 3: Generated doc ────────────────────────────────────────────────────

function StepGenerated({ doc, issueData, onNext, onRegenerate, regenerating }) {
  const tc = doc.test_coverage || {}
  const risks = doc.risks || []
  const how = doc.how_it_works || []
  const reqs = doc.requirements || []
  const slides = doc.demo_script || []

  return (
    <div className="space-y-5">
      {/* header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 flex-wrap mb-1">
            <span className="font-mono text-sm font-bold text-indigo-600 dark:text-indigo-400">{doc.issue_key}</span>
            <Badge text={doc.version || 'TBD'} color="blue" />
          </div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">{doc.feature_name}</h2>
        </div>
        <button
          onClick={onRegenerate}
          disabled={regenerating}
          className="flex items-center gap-1.5 text-sm text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} />
          Regenerate
        </button>
      </div>

      {/* overview */}
      <div className="bg-indigo-50 dark:bg-indigo-900/20 rounded-xl p-4 border border-indigo-100 dark:border-indigo-800">
        <p className="text-sm text-gray-700 dark:text-gray-300 leading-relaxed">{doc.overview}</p>
      </div>

      {/* how it works */}
      {how.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide mb-2">How It Works</h3>
          <ol className="space-y-1">
            {how.map((step, i) => (
              <li key={i} className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
                <span className="shrink-0 w-5 h-5 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center justify-center mt-0.5">{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* test coverage */}
      <div className="flex items-center gap-6 p-3 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700">
        <div className="flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-0.5">Test Coverage</p>
          <p className="text-sm text-gray-700 dark:text-gray-300">{tc.summary}</p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className="text-sm text-gray-500 dark:text-gray-400">
            <span className="font-bold text-green-600 dark:text-green-400">{tc.linked_tests}</span> tests·
            <span className="font-bold text-red-600 dark:text-red-400 ml-1">{tc.open_bugs}</span> bugs
          </span>
          <RecBadge rec={tc.recommendation} />
        </div>
      </div>

      {/* requirements table */}
      {reqs.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide mb-2">Requirements Coverage</h3>
          <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
            <table className="w-full text-left">
              <thead className="bg-gray-50 dark:bg-gray-800/60">
                <tr>
                  <th className="px-3 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400">ID</th>
                  <th className="px-3 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400">Requirement</th>
                  <th className="px-3 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {reqs.map((r, i) => <ReqRow key={i} req={r} />)}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* demo script */}
      {slides.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide mb-2 flex items-center gap-2">
            <Presentation className="h-4 w-4" />
            Demo Script ({slides.length} slides)
          </h3>
          <div className="space-y-2">
            {slides.map((sl, i) => <SlideCard key={i} slide={sl} />)}
          </div>
        </div>
      )}

      {/* risks */}
      {risks.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide mb-2">Risks</h3>
          <ul className="space-y-1">
            {risks.map((r, i) => (
              <li key={i} className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
                <AlertCircle className="h-4 w-4 text-yellow-500 shrink-0 mt-0.5" />
                {r}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* sign-off */}
      <div className="p-3 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
        <p className="text-xs font-bold uppercase tracking-wide text-green-700 dark:text-green-400 mb-0.5">QA Sign-off</p>
        <p className="text-sm text-gray-700 dark:text-gray-300">{doc.sign_off_notes}</p>
      </div>

      <button
        onClick={onNext}
        className="w-full py-3 bg-green-600 text-white rounded-xl font-semibold text-sm hover:bg-green-700 flex items-center justify-center gap-2 transition-colors shadow-sm"
      >
        Continue to Actions <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  )
}

// ─── Step 4: Actions ──────────────────────────────────────────────────────────

function ActionCard({ icon: Icon, title, description, children, done, error }) {
  return (
    <div className={`rounded-xl border p-4 ${done ? 'border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/10' : error ? 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/10' : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/40'}`}>
      <div className="flex items-center gap-3 mb-3">
        <div className={`p-2 rounded-lg ${done ? 'bg-green-100 dark:bg-green-900/40' : error ? 'bg-red-100 dark:bg-red-900/40' : 'bg-gray-100 dark:bg-gray-800'}`}>
          {done ? <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400" /> : error ? <AlertCircle className="h-4 w-4 text-red-500" /> : <Icon className="h-4 w-4 text-gray-600 dark:text-gray-400" />}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{title}</p>
          <p className="text-xs text-gray-500 dark:text-gray-400">{description}</p>
        </div>
      </div>
      {children}
    </div>
  )
}

function useInterval(cb, ms) {
  const ref = useRef(cb)
  useEffect(() => { ref.current = cb }, [cb])
  useEffect(() => {
    if (ms === null) return
    const id = setInterval(() => ref.current(), ms)
    return () => clearInterval(id)
  }, [ms])
}

function StepActions({ doc, issueData, config }) {
  const [jiraDone, setJiraDone] = useState(null)
  const [jiraErr, setJiraErr] = useState('')
  const [spaceKey, setSpaceKey] = useState('QA')
  const [parentId, setParentId] = useState('')
  const [confluenceDone, setConfluenceDone] = useState(null)
  const [confluenceErr, setConfluenceErr] = useState('')
  const [videoHtml, setVideoHtml] = useState('')
  const [videoErr, setVideoErr] = useState('')
  const [recJobId, setRecJobId] = useState(null)
  const [recDoneJobId, setRecDoneJobId] = useState(null)
  const [recStatus, setRecStatus] = useState(null)   // { status, progress, error, filename, mime }
  const [recErr, setRecErr] = useState('')

  const pushJira = useMutation({
    mutationFn: () => api.post('/handover/push-jira', { issue_key: doc.issue_key, doc }),
    onSuccess: (d) => setJiraDone(d),
    onError: (e) => setJiraErr(e?.response?.data?.detail || e.message),
  })

  const publishConfluence = useMutation({
    mutationFn: () => api.post('/handover/confluence', { doc, space_key: spaceKey, parent_id: parentId || null }),
    onSuccess: (d) => setConfluenceDone(d),
    onError: (e) => setConfluenceErr(e?.response?.data?.detail || e.message),
  })

  const buildVideo = useMutation({
    mutationFn: () => api.post('/handover/video-package', { doc }),
    onSuccess: (d) => setVideoHtml(d.html),
    onError: (e) => setVideoErr(e?.response?.data?.detail || e.message),
  })

  const startRec = useMutation({
    mutationFn: () => api.post('/handover/record-video', {
      doc,
      env_url: config.envUrl || '',
      env_user: config.envUser || '',
      env_password: config.envPassword || '',
    }),
    onSuccess: (d) => { setRecJobId(d.job_id); setRecStatus({ status: 'queued', progress: 0 }) },
    onError: (e) => setRecErr(e?.message || 'Failed to start recording'),
  })

  // Poll job status every 4s while running
  useInterval(useCallback(async () => {
    if (!recJobId) return
    try {
      const s = await api.get(`/handover/record-video/${recJobId}`)
      setRecStatus(s)
      if (s.status === 'done') { setRecDoneJobId(recJobId); setRecJobId(null) }
      if (s.status === 'error') { setRecErr(s.error || 'Recording failed'); setRecJobId(null) }
    } catch {}
  }, [recJobId]), recJobId ? 4000 : null)

  const BASE = import.meta.env.VITE_API_URL || `http://${window.location.hostname}:8000/api`

  function downloadRecVideo() {
    window.open(`${BASE}/handover/record-video/${recDoneJobId}/file`, '_blank')
  }

  function downloadVideo() {
    const blob = new Blob([videoHtml], { type: 'text/html' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${doc.issue_key}-handover-presentation.html`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600 dark:text-gray-400">
        Handover for <strong className="font-mono text-indigo-600 dark:text-indigo-400">{doc.issue_key}</strong> — <strong>{doc.feature_name}</strong> is ready. Choose which actions to take:
      </p>

      {/* Jira comment */}
      <ActionCard
        icon={Send}
        title="Push to Jira"
        description="Post handover document as a comment on the issue"
        done={!!jiraDone}
        error={!!jiraErr}
      >
        {jiraDone ? (
          <div className="flex items-center gap-2 text-sm text-green-700 dark:text-green-400">
            <CheckCircle2 className="h-4 w-4" />
            Comment posted!
            <a href={jiraDone.url} target="_blank" rel="noreferrer" className="underline flex items-center gap-1">
              View in Jira <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        ) : (
          <>
            {jiraErr && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{jiraErr}</p>}
            <button
              onClick={() => pushJira.mutate()}
              disabled={pushJira.isPending}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {pushJira.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Post Comment to Jira
            </button>
          </>
        )}
      </ActionCard>

      {/* Confluence */}
      <ActionCard
        icon={Globe}
        title="Publish to Confluence"
        description="Create or update a Confluence page in your Handover space"
        done={!!confluenceDone}
        error={!!confluenceErr}
      >
        {confluenceDone ? (
          <div className="flex items-center gap-2 text-sm text-green-700 dark:text-green-400">
            <CheckCircle2 className="h-4 w-4" />
            Page published!
            {confluenceDone.url && (
              <a href={confluenceDone.url} target="_blank" rel="noreferrer" className="underline flex items-center gap-1">
                View page <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        ) : (
          <>
            {confluenceErr && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{confluenceErr}</p>}
            <div className="flex gap-2 mb-2">
              <input
                value={spaceKey}
                onChange={e => setSpaceKey(e.target.value.toUpperCase())}
                placeholder="Space key (e.g. QA)"
                className="w-28 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 uppercase font-mono"
              />
              <input
                value={parentId}
                onChange={e => setParentId(e.target.value)}
                placeholder="Parent page ID (optional)"
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              onClick={() => publishConfluence.mutate()}
              disabled={publishConfluence.isPending || !spaceKey}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {publishConfluence.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Globe className="h-4 w-4" />}
              Publish to Confluence
            </button>
          </>
        )}
      </ActionCard>

      {/* Video presentation */}
      <ActionCard
        icon={Presentation}
        title="Generate Video Presentation"
        description="Build a self-contained HTML slide deck with narration script"
        done={!!videoHtml}
        error={!!videoErr}
      >
        {videoHtml ? (
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={downloadVideo}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700 transition-colors"
            >
              <Download className="h-4 w-4" />
              Download Presentation (.html)
            </button>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {(doc.demo_script?.length || 0) + 1} slides with narration • opens in any browser
            </span>
          </div>
        ) : (
          <>
            {videoErr && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{videoErr}</p>}
            <button
              onClick={() => buildVideo.mutate()}
              disabled={buildVideo.isPending}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              {buildVideo.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Presentation className="h-4 w-4" />}
              Generate Presentation
            </button>
          </>
        )}
      </ActionCard>

      {/* Real MP4 video recording */}
      {config.envUrl && (
        <ActionCard
          icon={Video}
          title="Record Live Demo Video (MP4)"
          description="Playwright logs into the environment, simulates the demo steps, records as MP4"
          done={!!recDoneJobId}
          error={!!recErr}
        >
          {recDoneJobId ? (
            <div className="flex items-center gap-3 flex-wrap">
              <button
                onClick={downloadRecVideo}
                className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700 transition-colors"
              >
                <Download className="h-4 w-4" />
                Download {recStatus?.filename || 'Demo Video'}
              </button>
              <span className="text-xs text-gray-500 dark:text-gray-400">Recorded from {config.envUrl}</span>
            </div>
          ) : recJobId || recStatus?.status === 'recording' || recStatus?.status === 'generating_script' ? (
            <div className="space-y-2">
              <div className="flex items-center gap-3 text-sm text-indigo-600 dark:text-indigo-400">
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                <span>
                  {recStatus?.status === 'generating_script' ? 'Claude is writing the demo script…'
                    : recStatus?.status === 'recording' ? 'Playwright is recording the live environment…'
                    : 'Queued…'}
                </span>
              </div>
              <div className="h-2 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-500 rounded-full transition-all duration-500"
                  style={{ width: `${recStatus?.progress || 5}%` }}
                />
              </div>
              <p className="text-xs text-gray-400">{recStatus?.progress || 0}% — this takes 1–2 minutes</p>
            </div>
          ) : (
            <>
              {recErr && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{recErr}</p>}
              <button
                onClick={() => startRec.mutate()}
                disabled={startRec.isPending}
                className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors"
              >
                {startRec.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
                Start Recording
              </button>
            </>
          )}
        </ActionCard>
      )}

      {/* Links */}
      {(config.recordingUrl || config.figmaUrl) && (
        <div className="p-3 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-200 dark:border-gray-700 text-sm space-y-1">
          {config.recordingUrl && (
            <a href={config.recordingUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-blue-600 dark:text-blue-400 hover:underline">
              <Video className="h-4 w-4 shrink-0" />
              <span className="truncate">{config.recordingUrl}</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
          )}
          {config.figmaUrl && (
            <a href={config.figmaUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-pink-600 dark:text-pink-400 hover:underline">
              <Figma className="h-4 w-4 shrink-0" />
              <span className="truncate">{config.figmaUrl}</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function HandoverPage() {
  const [step, setStep] = useState(0)
  const [issueData, setIssueData] = useState(null)
  const [doc, setDoc] = useState(null)
  const [config, setConfig] = useState({})

  const generate = useMutation({
    mutationFn: (cfg) => api.post('/handover/generate', {
      issue_key: issueData.root.key,
      recording_url: cfg.recordingUrl || '',
      figma_url: cfg.figmaUrl || '',
      notes: cfg.notes || '',
      env_url: cfg.envUrl || '',
      env_user: cfg.envUser || '',
      env_password: cfg.envPassword || '',
      env_hint: cfg.envHint || '',
    }, { timeout: 360000 }),
    onSuccess: (data) => {
      setDoc(data.doc)
      setStep(2)
    },
  })

  const handleGenerate = useCallback((cfg) => {
    setConfig(cfg)
    generate.mutate(cfg)
  }, [issueData])

  const handleRegenerate = useCallback(() => {
    generate.mutate(config)
  }, [config])

  function reset() {
    setStep(0)
    setIssueData(null)
    setDoc(null)
    setConfig({})
  }

  return (
    <div className="p-6 max-w-3xl mx-auto">
      {/* Page header */}
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="bg-indigo-100 dark:bg-indigo-900/40 p-2.5 rounded-xl">
            <PackageCheck className="h-6 w-6 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">Handover</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">AI-powered release handover document generator</p>
          </div>
        </div>
        {step > 0 && (
          <button onClick={reset} className="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 flex items-center gap-1 hover:underline">
            <RefreshCw className="h-3.5 w-3.5" /> Start over
          </button>
        )}
      </div>

      <StepBar current={step} />

      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm p-6">
        {step === 0 && (
          <StepLoadIssue
            onLoaded={(data) => { setIssueData(data); setStep(1) }}
          />
        )}

        {step === 1 && issueData && (
          <StepConfigure
            issueData={issueData}
            onGenerate={handleGenerate}
            generating={generate.isPending}
          />
        )}

        {step === 1 && generate.isError && (
          <p className="mt-3 text-sm text-red-600 dark:text-red-400 flex items-center gap-1.5">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {generate.error?.response?.data?.detail || generate.error?.message || 'Generation failed'}
          </p>
        )}

        {step === 2 && doc && (
          <StepGenerated
            doc={doc}
            issueData={issueData}
            onNext={() => setStep(3)}
            onRegenerate={handleRegenerate}
            regenerating={generate.isPending}
          />
        )}

        {step === 3 && doc && (
          <StepActions doc={doc} issueData={issueData} config={config} />
        )}
      </div>
    </div>
  )
}
