import { NextRequest, NextResponse } from 'next/server'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { isAdminLoginBlocked, recordAdminLoginFailure } from '@/lib/admin'
import { authenticateMcpRequest, resourceMetadataUrl, urlsFor } from '@/lib/mcp/oauth'
import { createMcpServer } from '@/lib/mcp/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_BODY_BYTES = 1_000_000
const ALLOWED_ORIGINS = ['https://claude.ai', 'https://claude.com']

function rpcError(status: number, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }, { status, headers })
}

// POST /api/mcp - MCP over Streamable HTTP for the admin account. The middleware lets this path
// through without a session; the bearer token checked here (the static MCP token, or an OAuth
// access token from /api/oauth/token) is its only way in.
export async function POST(request: NextRequest) {
  const urls = urlsFor(request.url)
  let owner
  try {
    owner = await authenticateMcpRequest(request.headers.get('authorization'), urls)
  } catch (error) {
    console.error('MCP authentication error:', error)
    return rpcError(503, 'Temporarily unavailable')
  }
  if (!owner) {
    // Counted only after the token fails: Claude's servers share IPs, so other people's bad
    // attempts must never block the valid token
    const key = `mcp:${request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown'}`
    if (await isAdminLoginBlocked([key])) return rpcError(429, 'Too many failed attempts', { 'Retry-After': '900' })
    await recordAdminLoginFailure([key])
    // resource_metadata tells Claude where to start OAuth sign-in
    return rpcError(401, 'Unauthorized', {
      'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadataUrl(urls)}", scope="mcp"`,
    })
  }

  // Browsers send Origin; refusing unknown ones blocks DNS rebinding and other sites' pages
  const origin = request.headers.get('origin')
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return rpcError(403, 'Origin not allowed')

  const body = await request.text()
  if (Buffer.byteLength(body) > MAX_BODY_BYTES) return rpcError(413, 'Request too large')
  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(body)
  } catch {
    return rpcError(400, 'Invalid JSON')
  }

  // Stateless: a new server per request, because serverless instances share no memory.
  // Plain JSON responses mean everything is finished before the server is closed.
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  const server = createMcpServer(owner)
  try {
    await server.connect(transport)
    return await transport.handleRequest(request, { parsedBody })
  } catch (error) {
    console.error('MCP request error:', error)
    return rpcError(500, 'Internal error')
  } finally {
    await server.close().catch(() => {})
  }
}

// No server-initiated stream (GET) and no sessions to end (DELETE)
function methodNotAllowed() {
  return rpcError(405, 'Method not allowed', { Allow: 'POST' })
}
export { methodNotAllowed as GET, methodNotAllowed as DELETE }
