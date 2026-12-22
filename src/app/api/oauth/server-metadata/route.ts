import { NextRequest, NextResponse } from 'next/server'
import { authorizationServerMetadata, isOAuthConfigured, urlsFor } from '@/lib/mcp/oauth'

export const dynamic = 'force-dynamic'

// Served at /.well-known/oauth-authorization-server and /.well-known/openid-configuration
export function GET(request: NextRequest) {
  if (!isOAuthConfigured()) return NextResponse.json({ error: 'MCP is not configured' }, { status: 404 })
  return NextResponse.json(authorizationServerMetadata(urlsFor(request.url)), {
    headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' },
  })
}
