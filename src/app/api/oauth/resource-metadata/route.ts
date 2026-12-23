import { NextRequest, NextResponse } from 'next/server'
import { protectedResourceMetadata, urlsFor } from '@/lib/mcp/oauth'

export const dynamic = 'force-dynamic'

// Served at /.well-known/oauth-protected-resource[/api/mcp] (see next.config.js rewrites)
export function GET(request: NextRequest) {
  return NextResponse.json(protectedResourceMetadata(urlsFor(request.url)), {
    headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' },
  })
}
