import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import { Header } from '../components/layout/Header'
import { BASE_URL } from '../services/api'
import { FileBarChart, RefreshCw, Loader2, ChevronDown, ChevronRight, AlertTriangle, Bug, ShieldAlert, FlaskConical } from 'lucide-react'

const api = axios.create({ baseURL: `${BASE_URL}/nextgen`, timeout: 300000 })
const get = (u) => api.get(u).then(r => r.data)
const post = (u, d) => api.post(u, d).then(r => r.data)

const STATUS_DOT = { ok: '#22c55e', warn: '#f59e0b', crit: '#ef4444', info: '#3b82f6' }
const STATUS_GLOW = { ok: '#22c55e88', warn: '#f59e0b88', crit: '#ef444488', info: '#3b82f688' }
const TONE_COLOR = { good: '#059669', warn: '#d97706', crit: '#dc2626', info: '#2563eb' }
const TONE_BG    = { good: '#ecfdf5',  warn: '#fffbeb',  crit: '#fef2f2',  info: '#eff6ff' }
const TONE_BD    = { good: '#a7f3d0',  warn: '#fcd34d',  crit: '#fecaca',  info: '#bfdbfe' }
const PRIO_TONE  = { high: 'crit', medium: 'warn', low: 'info' }
const TAG_TONE   = { bug: 'crit', risk: 'warn', test: 'info', gov: 'info' }
const TAG_ICON   = { bug: Bug, risk: AlertTriangle, test: FlaskConical, gov: ShieldAlert }

function Pill({ tone, children }) {
  return (
    <span style={{
      background: TONE_BG[tone], color: TONE_COLOR[tone], border: `1px solid ${TONE_BD[tone]}`,
      borderRadius: 4, padding: '1px 7px', fontSize: 10, fontWeight: 700,
      letterSpacing: '.05em', textTransform: 'uppercase', whiteSpace: 'nowrap',
    }}>{children}</span>
  )
}

function Ticket({ k }) {
  return (
    <span style={{
      fontFamily: 'monospace', fontSize: 10, fontWeight: 500,
      background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe',
      borderRadius: 4, padding: '1px 6px',
    }}>{k}</span>
  )
}

function Section({ title, children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, overflow: 'hidden', marginBottom: 16 }}
         className="dark:bg-slate-900 dark:border-slate-700">
      <button onClick={() => setOpen(v => !v)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px',
                 fontWeight: 600, fontSize: 13, cursor: 'pointer', background: 'none', border: 'none',
                 borderBottom: open ? '1px solid #e2e8f0' : 'none', color: 'inherit', textAlign: 'left' }}
        className="dark:border-slate-700">
        {open ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />}
        {title}
      </button>
      {open && <div style={{ padding: '14px 16px' }}>{children}</div>}
    </div>
  )
}

function StatusBar({ indicators }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
      {indicators.map((s, i) => (
        <div key={i} style={{
          display: 'flex', alignItems: 'center', gap: 7,
          background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.12)',
          borderRadius: 6, padding: '7px 12px', fontSize: 12, fontWeight: 500, color: '#e2e8f0',
        }}>
          <span style={{
            width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
            background: STATUS_DOT[s.status], boxShadow: `0 0 6px ${STATUS_GLOW[s.status]}`,
          }} />
          <span style={{ color: '#94a3b8' }}>{s.label}</span>
          {s.detail && <span style={{ color: '#64748b', fontSize: 11 }}>· {s.detail}</span>}
        </div>
      ))}
    </div>
  )
}

function KpiStrip({ kpis }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(kpis.length, 4)}, 1fr)`, gap: 1,
                  background: '#e2e8f0', borderRadius: 8, overflow: 'hidden', marginBottom: 20 }}
         className="dark:bg-slate-700">
      {kpis.map((k, i) => (
        <div key={i} style={{ background: '#fff', padding: '14px 16px' }} className="dark:bg-slate-900">
          <div style={{ fontSize: 28, fontWeight: 700, color: TONE_COLOR[k.tone], lineHeight: 1,
                        fontVariantNumeric: 'tabular-nums' }}>{k.value}</div>
          <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>{k.label}</div>
        </div>
      ))}
    </div>
  )
}

function DeliverySection({ delivery }) {
  return (
    <Section title="🚀 What Shipped">
      {delivery.map((g, i) => (
        <div key={i} style={{ marginBottom: i < delivery.length - 1 ? 16 : 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#64748b', marginBottom: 5 }}>{g.group}</div>
          {g.tickets.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 4 }}>
              {g.tickets.map(t => <Ticket key={t} k={t} />)}
            </div>
          )}
          {g.note && <div style={{ fontSize: 12, color: '#94a3b8' }}>{g.note}</div>}
        </div>
      ))}
    </Section>
  )
}

function EnvSection({ environment }) {
  const badgeSt = (st) => ({ background: TONE_BG[st === 'ok' ? 'good' : st === 'crit' ? 'crit' : st === 'warn' ? 'warn' : 'info'],
                              color: TONE_COLOR[st === 'ok' ? 'good' : st === 'crit' ? 'crit' : st === 'warn' ? 'warn' : 'info'],
                              border: `1px solid ${TONE_BD[st === 'ok' ? 'good' : st === 'crit' ? 'crit' : st === 'warn' ? 'warn' : 'info']}`,
                              borderRadius: 20, padding: '2px 8px', fontSize: 11, fontWeight: 600 })
  return (
    <Section title="🖥️ Environment & CI">
      {environment.map((e, i) => (
        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                               padding: '8px 0', borderBottom: i < environment.length - 1 ? '1px solid #f1f5f9' : 'none',
                               fontSize: 13 }} className="dark:border-slate-800">
          <span>{e.name}</span>
          <span style={badgeSt(e.status)}>{e.detail}</span>
        </div>
      ))}
    </Section>
  )
}

function ActionsSection({ actions }) {
  return (
    <Section title="⚡ Open Actions — Management Visibility">
      {actions.map((a, i) => (
        <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 0',
                               borderBottom: i < actions.length - 1 ? '1px solid #f1f5f9' : 'none' }}
             className="dark:border-slate-800">
          <Pill tone={PRIO_TONE[a.priority] || 'info'}>{a.priority}</Pill>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, lineHeight: 1.5 }}>{a.text}</div>
            {a.owner && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>Owner: {a.owner}</div>}
            {a.tickets?.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 4 }}>
                {a.tickets.map(t => <Ticket key={t} k={t} />)}
              </div>
            )}
          </div>
        </div>
      ))}
    </Section>
  )
}

function RisksSection({ risks }) {
  return (
    <Section title="🔍 QA Findings & Risks">
      {risks.map((r, i) => {
        const Icon = TAG_ICON[r.tag] || AlertTriangle
        const tone = TAG_TONE[r.tag] || 'info'
        return (
          <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 0',
                                 borderBottom: i < risks.length - 1 ? '1px solid #f1f5f9' : 'none' }}
               className="dark:border-slate-800">
            <Pill tone={tone}>{r.tag}</Pill>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 13 }}>{r.title}</div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 3, lineHeight: 1.5 }}>{r.desc}</div>
              {r.tickets?.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3, marginTop: 4 }}>
                  {r.tickets.map(t => <Ticket key={t} k={t} />)}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </Section>
  )
}

function DecisionsSection({ decisions }) {
  return (
    <Section title="📋 Governance Decisions">
      {decisions.map((d, i) => (
        <div key={i} style={{ padding: '9px 0', borderBottom: i < decisions.length - 1 ? '1px solid #f1f5f9' : 'none',
                               fontSize: 13, lineHeight: 1.5 }} className="dark:border-slate-800">
          {d.ref && <div style={{ fontFamily: 'monospace', fontSize: 11, color: '#94a3b8', marginBottom: 2 }}>{d.ref}</div>}
          {d.text}
        </div>
      ))}
    </Section>
  )
}

function BriefView({ brief }) {
  if (!brief || !brief.headline) return null
  return (
    <div>
      {/* Header band */}
      <div style={{ background: '#0f1829', borderRadius: 10, padding: '24px 24px 20px', marginBottom: 20 }}>
        <div style={{ fontSize: 11, color: '#64748b', letterSpacing: '.06em', textTransform: 'uppercase',
                      marginBottom: 6, fontVariantNumeric: 'tabular-nums' }}>
          K1-NextGen QA · Management Brief · {brief.period_label || `Last ${brief.days} days`}
          {brief.generated_at && <> · Generated {new Date(brief.generated_at).toLocaleString()}</>}
        </div>
        <h2 style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700, lineHeight: 1.3, color: '#f1f5f9' }}>
          {brief.headline}
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: '#94a3b8', lineHeight: 1.6, maxWidth: '72ch' }}>{brief.lead}</p>
        {brief.status_indicators?.length > 0 && <StatusBar indicators={brief.status_indicators} />}
      </div>

      {/* KPIs */}
      {brief.kpis?.length > 0 && <KpiStrip kpis={brief.kpis} />}

      {/* Two-column grid for delivery + env, then full-width sections */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }} className="brief-grid">
        {brief.delivery?.length > 0 && <div><DeliverySection delivery={brief.delivery} /></div>}
        {brief.environment?.length > 0 && <div><EnvSection environment={brief.environment} /></div>}
      </div>

      {brief.actions?.length > 0 && <ActionsSection actions={brief.actions} />}
      {brief.risks?.length > 0 && <RisksSection risks={brief.risks} />}
      {brief.decisions?.length > 0 && <DecisionsSection decisions={brief.decisions} />}

      <p style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center', marginTop: 8 }}>
        Generated from NextGen Slack feed · {brief.messages || 0} messages · {brief.days} day window
      </p>
    </div>
  )
}

export default function ManagementBriefPage() {
  const qc = useQueryClient()
  const [days, setDays] = useState(7)

  const cached = useQuery({ queryKey: ['ng-mgmt-brief'], queryFn: () => get('/management-brief') })

  const generate = useMutation({
    mutationFn: () => post('/management-brief', { days }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ng-mgmt-brief'] }),
  })

  const brief = generate.data || (cached.data?.headline ? cached.data : null)
  const sel = 'border border-slate-300 dark:border-slate-600 dark:bg-slate-800 rounded px-2 py-1 text-sm'

  return (
    <div className="flex flex-col h-full">
      <Header title="Management Brief" subtitle="AI-generated executive summary from NextGen Slack channels" />
      <div className="flex-1 overflow-auto p-6">
        <style>{`@media(max-width:680px){.brief-grid{grid-template-columns:1fr!important}}`}</style>

        {/* Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 20,
                      background: '#fff', border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 16px' }}
             className="dark:bg-slate-900 dark:border-slate-700">
          <FileBarChart className="h-5 w-5 text-indigo-600" />
          <span className="text-sm font-medium flex-1">Generate brief from Slack feed</span>
          <select className={sel} value={days} onChange={e => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={14}>Last 14 days</option>
            <option value={30}>Last 30 days</option>
          </select>
          <button
            className="btn-primary flex items-center gap-2 text-sm"
            disabled={generate.isPending}
            onClick={() => generate.mutate()}>
            {generate.isPending
              ? <><Loader2 className="h-4 w-4 animate-spin" />Generating…</>
              : <><RefreshCw className="h-4 w-4" />Generate</>}
          </button>
          {brief?.generated_at && !generate.isPending && (
            <span className="text-xs text-slate-400">
              Last: {new Date(brief.generated_at).toLocaleString()}
            </span>
          )}
        </div>

        {generate.isPending && (
          <div style={{ textAlign: 'center', padding: '48px 0', color: '#94a3b8' }}>
            <Loader2 className="h-8 w-8 animate-spin mx-auto mb-3 text-indigo-500" />
            <p className="text-sm">Reading {days}-day Slack feed and generating brief… this takes ~30 s</p>
          </div>
        )}

        {generate.isError && (
          <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8,
                        padding: '12px 16px', color: '#dc2626', fontSize: 13, marginBottom: 16 }}>
            {generate.error?.response?.data?.detail || generate.error?.message || 'Generation failed'}
          </div>
        )}

        {!generate.isPending && brief && <BriefView brief={brief} />}

        {!generate.isPending && !brief && !generate.isError && (
          <div style={{ textAlign: 'center', padding: '64px 0', color: '#94a3b8' }}>
            <FileBarChart className="h-10 w-10 mx-auto mb-3 opacity-30" />
            <p className="text-sm">No brief yet — click Generate to create one from the last {days} days of Slack</p>
          </div>
        )}
      </div>
    </div>
  )
}
