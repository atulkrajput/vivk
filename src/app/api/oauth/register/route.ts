import { NextRequest, NextResponse } from 'next/server'
import { isAllowedRedirectUri, issueClientId } from '@/lib/mcp/oauth'

export const dynamic = 'force-dynamic'

function registrationError(description: string, status = 400) {
  return NextResponse.json({ error: 'invalid_redirect_uri', error_description: description }, { status })
}

// POST /api/oauth/register - Dynamic Client Registration (RFC 7591). Only Claude's own callback
// URLs can be registered, and a client can do nothing until the owner approves it while signed in
// to the admin panel.
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  const redirectUris = body?.redirect_uris
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 10) {
    return registrationError('redirect_uris must list 1 to 10 URLs')
  }
  if (!redirectUris.every(uri => isAllowedRedirectUri(uri) && uri.length <= 200)) {
    return registrationError('Only Claude callback URLs can be registered')
  }
  if (body?.token_endpoint_auth_method && body.token_endpoint_auth_method !== 'none') {
    return NextResponse.json({ error: 'invalid_client_metadata', error_description: 'Only public clients (token_endpoint_auth_method "none") are supported' }, { status: 400 })
  }

  const clientId = issueClientId(redirectUris as string[])
  if (!clientId) return NextResponse.json({ error: 'temporarily_unavailable', error_description: 'MCP is not configured' }, { status: 503 })

  return NextResponse.json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: typeof body?.client_name === 'string' ? body.client_name.slice(0, 100) : 'MCP client',
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
}
