import { NextRequest, NextResponse } from 'next/server'
import { exchangeCode, isValidClientId, refresh, urlsFor } from '@/lib/mcp/oauth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' }

function oauthError(error: string, description: string, status = 400) {
  return NextResponse.json({ error, error_description: description }, { status, headers: NO_STORE })
}

async function readParams(request: NextRequest): Promise<URLSearchParams> {
  const text = await request.text()
  if ((request.headers.get('content-type') || '').includes('application/json')) {
    try {
      const json = JSON.parse(text) as Record<string, unknown>
      return new URLSearchParams(Object.entries(json).filter(([, v]) => typeof v === 'string') as [string, string][])
    } catch {
      return new URLSearchParams()
    }
  }
  return new URLSearchParams(text)
}

// POST /api/oauth/token - authorization_code (with PKCE) and refresh_token grants
export async function POST(request: NextRequest) {
  const urls = urlsFor(request.url)
  const params = await readParams(request)
  const clientId = params.get('client_id') || ''
  if (!isValidClientId(clientId)) return oauthError('invalid_client', 'Unknown client_id', 401)

  const resource = params.get('resource')
  if (resource && resource !== urls.resource) return oauthError('invalid_target', 'Unknown resource')

  try {
    const grantType = params.get('grant_type')
    let result
    if (grantType === 'authorization_code') {
      const code = params.get('code')
      const verifier = params.get('code_verifier')
      const redirectUri = params.get('redirect_uri')
      if (!code || !verifier || !redirectUri) return oauthError('invalid_request', 'code, code_verifier and redirect_uri are required')
      result = await exchangeCode({ code, verifier, redirectUri, clientId }, urls)
    } else if (grantType === 'refresh_token') {
      const refreshToken = params.get('refresh_token')
      if (!refreshToken) return oauthError('invalid_request', 'refresh_token is required')
      result = await refresh({ refreshToken, clientId }, urls)
    } else {
      return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token')
    }
    if (!result.ok) return oauthError(result.error, result.description)
    return NextResponse.json(result.tokens, { headers: NO_STORE })
  } catch (error) {
    console.error('OAuth token error:', error)
    return oauthError('server_error', 'Something went wrong', 500)
  }
}
