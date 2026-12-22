import { NextRequest, NextResponse } from 'next/server'
import { withOwner } from '@/lib/admin-area/owner'
import { getTokenState } from '@/lib/mcp/token'
import { issueCode, isOAuthConfigured, parseAuthorizeRequest, redirectWith, urlsFor } from '@/lib/mcp/oauth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

/**
 * Sends the browser back to Claude. Not a 303: the site's CSP has form-action 'self', and
 * browsers apply that to redirects after a form post, so a redirect to claude.ai would be
 * blocked. A same-origin page that moves on with a meta refresh isn't a form navigation.
 */
function continueTo(url: string) {
  const href = escapeHtml(url)
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">`
    + `<meta http-equiv="refresh" content="0;url=${href}"><title>Returning to Claude</title></head>`
    + `<body style="font-family:system-ui,sans-serif;padding:2rem"><p>Returning to Claude…</p>`
    + `<p><a href="${href}">Continue</a> if nothing happens.</p></body></html>`
  return new NextResponse(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
}

// POST /api/admin/oauth/approve - the owner's Allow / Deny on /admin/oauth/authorize. The
// middleware already requires the admin session (a SameSite=Strict cookie, so other sites can't
// submit this form as the owner); the Origin check is a second guard.
export async function POST(request: NextRequest) {
  const urls = urlsFor(request.url)
  const origin = request.headers.get('origin')
  if (origin && origin !== urls.origin) return NextResponse.json({ error: 'Origin not allowed' }, { status: 403 })

  return withOwner(async owner => {
    if (!isOAuthConfigured()) return NextResponse.json({ error: 'Set MCP_TOKEN_SECRET first' }, { status: 400 })
    const form = await request.formData().catch(() => null)
    if (!form) return NextResponse.json({ error: 'Invalid form' }, { status: 400 })
    const params = { get: (name: string) => { const v = form.get(name); return typeof v === 'string' ? v : null } }

    const parsed = parseAuthorizeRequest(params, urls)
    if (!parsed.ok) {
      if (!parsed.redirect) return NextResponse.json({ error: parsed.description }, { status: 400 })
      return continueTo(redirectWith(parsed.redirectUri, { error: parsed.error, error_description: parsed.description, state: parsed.state }))
    }
    const { clientId, redirectUri, codeChallenge, state } = parsed.request

    if (params.get('decision') !== 'approve') {
      return continueTo(redirectWith(redirectUri, { error: 'access_denied', state, iss: urls.origin }))
    }
    const { version } = await getTokenState(owner.id)
    const code = await issueCode({ sub: owner.id, ver: version, client_id: clientId, redirect_uri: redirectUri, code_challenge: codeChallenge }, urls)
    return continueTo(redirectWith(redirectUri, { code, state, iss: urls.origin }))
  })
}
