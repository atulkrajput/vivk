'use client'

import { useEffect, useState } from 'react'

interface Usage {
  totals: { requests: number; inputTokens: number; outputTokens: number; costUsd: number }
  models: { model: string; requests: number; inputTokens: number; outputTokens: number; costUsd: number }[]
  recent: {
    id: string; source: 'admin_chat' | 'mcp'; model: string; task_type: string; route_reason: string
    input_tokens: number; output_tokens: number; tokens_estimated: boolean; cost_usd: number; latency_ms: number
    status: 'success' | 'error' | 'refused' | 'aborted'; error_message: string | null; created_at: string
  }[]
}

const usd = (n: number) => `$${n.toFixed(n < 1 ? 5 : 2)}`
const count = (n: number) => n.toLocaleString('en-IN')
const TH = 'px-4 py-3 text-left text-xs font-semibold text-slate-500'
const TD = 'px-4 py-3 text-sm text-slate-600 whitespace-nowrap'

export default function AdminUsagePage() {
  const [days, setDays] = useState(30)
  const [usage, setUsage] = useState<Usage | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    fetch(`/api/admin/usage?days=${days}`)
      .then(async response => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error)
        if (current) { setUsage(data); setError(null) }
      })
      .catch(e => { if (current) setError(e.message || 'Failed to load usage') })
    return () => { current = false }
  }, [days])

  return (
    <div className="p-6 lg:p-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-vivk-navy">Usage &amp; Cost</h1>
          <p className="text-sm text-slate-500 mt-1">Requests through the admin model router. Public chat is not included.</p>
        </div>
        <select value={days} onChange={e => setDays(Number(e.target.value))} aria-label="Period" className="vivk-input !py-2">
          <option value={1}>Last 24 hours</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={365}>Last year</option>
        </select>
      </div>

      {error && <div role="alert" className="mb-6 p-3.5 rounded-xl text-sm bg-red-50 text-red-700 border border-red-100">{error}</div>}
      {!usage && !error && <p className="text-sm text-slate-500">Loading…</p>}

      {usage && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              ['Cost (USD)', usd(usage.totals.costUsd)],
              ['Requests', count(usage.totals.requests)],
              ['Input tokens', count(usage.totals.inputTokens)],
              ['Output tokens', count(usage.totals.outputTokens)],
            ].map(([label, value]) => (
              <div key={label} className="vivk-card p-5">
                <p className="text-xs text-slate-500">{label}</p>
                <p className="text-2xl font-bold text-vivk-navy mt-1">{value}</p>
              </div>
            ))}
          </div>

          {usage.recent.length === 0 ? (
            <div className="vivk-card p-6 text-sm text-slate-500">No requests in this period.</div>
          ) : (
            <>
              <div className="vivk-card overflow-x-auto">
                <table className="w-full">
                  <thead className="border-b border-slate-100"><tr>
                    {['Model', 'Requests', 'Input', 'Output', 'Cost'].map(h => <th key={h} className={TH}>{h}</th>)}
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {usage.models.map(m => (
                      <tr key={m.model}>
                        <td className={`${TD} font-medium text-vivk-navy`}>{m.model}</td>
                        <td className={TD}>{count(m.requests)}</td>
                        <td className={TD}>{count(m.inputTokens)}</td>
                        <td className={TD}>{count(m.outputTokens)}</td>
                        <td className={TD}>{usd(m.costUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="vivk-card overflow-x-auto">
                <h2 className="text-base font-semibold text-vivk-navy px-4 pt-4">Latest requests</h2>
                <table className="w-full mt-2">
                  <thead className="border-b border-slate-100"><tr>
                    {['Time', 'Source', 'Model', 'Chosen by', 'Tokens in / out', 'Cost', 'Time taken', 'Status'].map(h => <th key={h} className={TH}>{h}</th>)}
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {usage.recent.map(r => (
                      <tr key={r.id}>
                        <td className={TD}>{new Date(r.created_at).toLocaleString('en-IN')}</td>
                        <td className={TD}>{r.source === 'mcp' ? 'MCP' : 'Admin chat'}</td>
                        <td className={TD}>{r.model}</td>
                        <td className={TD}>{r.route_reason === 'manual' ? 'You' : `${r.task_type}, by ${r.route_reason}`}</td>
                        <td className={TD}>{r.tokens_estimated ? '~' : ''}{count(r.input_tokens)} / {count(r.output_tokens)}</td>
                        <td className={TD}>{r.tokens_estimated ? '~' : ''}{usd(r.cost_usd)}</td>
                        <td className={TD}>{(r.latency_ms / 1000).toFixed(1)}s</td>
                        <td className={`${TD} ${r.status === 'success' ? 'text-emerald-700' : 'text-amber-700'}`} title={r.error_message ?? undefined}>{r.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="px-4 py-3 text-xs text-slate-500">~ marks an estimate, used when a request was cut off before the provider sent its count.</p>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
