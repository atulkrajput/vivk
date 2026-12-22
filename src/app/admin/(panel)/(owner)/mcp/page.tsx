'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, Copy, Eye, RefreshCw } from 'lucide-react'

interface Status { configured: boolean; version: number; rotatedAt: string | null; account: string }

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <div>
      <p className="text-xs font-medium text-slate-500 mb-1.5">{label}</p>
      <div className="flex items-center gap-2">
        <code className="flex-1 min-w-0 break-all rounded-lg bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-vivk-navy">{value}</code>
        <button onClick={copy} aria-label={`Copy ${label}`} className="vivk-btn-secondary !p-2.5">
          {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
    </div>
  )
}

export default function AdminMcpPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const response = await fetch('/api/admin/mcp-token')
    const data = await response.json()
    if (!response.ok) throw new Error(data.error)
    setStatus(data)
  }, [])

  useEffect(() => {
    setUrl(`${window.location.origin}/api/mcp`)
    load().catch(e => setError(e.message || 'Failed to load MCP status'))
  }, [load])

  const act = async (action: 'reveal' | 'regenerate') => {
    if (action === 'regenerate' && !window.confirm('Make a new token? The current one stops working immediately.')) return
    setIsBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/admin/mcp-token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error)
      setToken(data.token)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The request failed')
    } finally {
      setIsBusy(false)
    }
  }

  return (
    <div className="p-6 lg:p-8 max-w-3xl">
      <h1 className="text-2xl font-bold text-vivk-navy">MCP Server</h1>
      <p className="text-sm text-slate-500 mt-1 mb-6">Lets Claude search your chats, read and save notes, and ask VIVK.</p>

      {error && <div role="alert" className="mb-6 p-3.5 rounded-xl text-sm bg-red-50 text-red-700 border border-red-100">{error}</div>}
      {status && !status.configured && (
        <div className="mb-6 p-3.5 rounded-xl text-sm bg-amber-50 text-amber-800 border border-amber-100">
          The server is off. Set MCP_TOKEN_SECRET (32+ characters, not shared with another secret) and redeploy.
        </div>
      )}

      {status?.configured && (
        <div className="space-y-6">
          <section className="vivk-card p-6 space-y-5">
            <CopyField label="Server URL" value={url} />
            {token && <CopyField label="Bearer token" value={token} />}
            <div className="flex flex-wrap gap-3">
              {!token && (
                <button onClick={() => act('reveal')} disabled={isBusy} className="vivk-btn-secondary flex items-center gap-2"><Eye className="w-4 h-4" /> Show token</button>
              )}
              <button onClick={() => act('regenerate')} disabled={isBusy} className="vivk-btn-secondary flex items-center gap-2"><RefreshCw className="w-4 h-4" /> Regenerate token</button>
            </div>
            <p className="text-xs text-slate-500">
              Token version {status.version}{status.rotatedAt && `, regenerated ${new Date(status.rotatedAt).toLocaleString('en-IN')}`}.
              It only reaches data in {status.account}. Treat it like a password.
            </p>
          </section>

          <section className="vivk-card p-6">
            <h2 className="text-base font-semibold text-vivk-navy">Connect Claude</h2>
            <ol className="list-decimal pl-5 mt-3 space-y-2 text-sm text-slate-600">
              <li>In Claude, open Customize, then Connectors, then choose Add custom connector.</li>
              <li>Paste the server URL, leave the OAuth fields empty and click Add, then Connect.</li>
              <li>Claude opens this site. Sign in to the admin panel if asked, check the request and click <strong>Allow</strong>.</li>
              <li>For Claude Code, or where Claude offers <strong>Request headers</strong>, you can use the token instead: header <code>authorization</code>, value <code>Bearer</code>, a space, then the token.</li>
              <li><strong>Regenerate token</strong> cuts off every connection, OAuth ones included. Then connect again.</li>
            </ol>
          </section>
        </div>
      )}
    </div>
  )
}
