import { headers } from 'next/headers'
import { getOwner } from '@/lib/admin-area/owner'
import { isOAuthConfigured, parseAuthorizeRequest, redirectWith, urlsFor } from '@/lib/mcp/oauth'
import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<Record<string, string | string[] | undefined>>

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-sm p-8 space-y-5">{children}</div>
    </main>
  )
}

// /admin/oauth/authorize - OAuth consent for the MCP server. The middleware sends anyone without
// the admin session to /admin/login first, then back here with the same query.
export default async function AuthorizePage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams
  const params = { get: (name: string) => { const v = raw[name]; return typeof v === 'string' ? v : null } }
  const h = await headers()
  const proto = h.get('x-forwarded-proto') || 'https'
  const urls = urlsFor(`${proto}://${h.get('x-forwarded-host') || h.get('host')}/`)

  const owner = await getOwner().catch(() => null)
  if (!isOAuthConfigured() || !owner) {
    return <Shell><h1 className="text-lg font-semibold text-vivk-navy">MCP isn&apos;t set up</h1><p className="text-sm text-slate-600">Set MCP_TOKEN_SECRET and link the admin account, then try connecting again.</p></Shell>
  }

  const parsed = parseAuthorizeRequest(params, urls)
  if (!parsed.ok) {
    if (parsed.redirect) redirect(redirectWith(parsed.redirectUri, { error: parsed.error, error_description: parsed.description, state: parsed.state }))
    return <Shell><h1 className="text-lg font-semibold text-vivk-navy">Can&apos;t connect</h1><p className="text-sm text-slate-600">{parsed.description}</p></Shell>
  }
  const { clientId, redirectUri, codeChallenge, state } = parsed.request
  const target = new URL(redirectUri)

  return (
    <Shell>
      <h1 className="text-lg font-semibold text-vivk-navy">Connect Claude to your VIVK?</h1>
      <p className="text-sm text-slate-600">
        This lets <strong>{target.host}</strong> use your VIVK MCP tools as <strong>{owner.email}</strong>: search and read your
        chats, read and save notes, and send prompts through the model router (which costs money).
      </p>
      <p className="text-xs text-slate-500">Only allow this if you started connecting VIVK in Claude just now. You can cut off every connection with Regenerate token on the MCP page.</p>
      <form method="post" action="/api/admin/oauth/approve" className="flex gap-3">
        <input type="hidden" name="client_id" value={clientId} />
        <input type="hidden" name="redirect_uri" value={redirectUri} />
        <input type="hidden" name="response_type" value="code" />
        <input type="hidden" name="code_challenge" value={codeChallenge} />
        <input type="hidden" name="code_challenge_method" value="S256" />
        {state !== null && <input type="hidden" name="state" value={state} />}
        <button type="submit" name="decision" value="approve" className="vivk-btn-primary flex-1">Allow</button>
        <button type="submit" name="decision" value="deny" className="vivk-btn-secondary flex-1">Deny</button>
      </form>
    </Shell>
  )
}
