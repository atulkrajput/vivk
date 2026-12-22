/** @jest-environment node */
// OAuth sign-in for the MCP server: only the owner, signed in to the admin panel, can approve a
// client; codes need PKCE; tokens only reach the owner's data and die with "Regenerate token".
const jar = new Map<string, string>()
jest.mock('next/headers', () => ({ cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }) }))
let mockRedis: { set: jest.Mock } | null = null
jest.mock('@/lib/redis', () => ({ get redis() { return mockRedis } }))
jest.mock('@/lib/db', () => ({ rawQuery: jest.fn() }))

import crypto from 'crypto'
import { NextRequest } from 'next/server'
import { ADMIN_COOKIE_NAME, createAdminToken } from '@/lib/admin-session'
import { rawQuery } from '@/lib/db'
import { middleware } from '../../middleware'
import { isAllowedRedirectUri } from '@/lib/mcp/oauth'
import * as register from '@/app/api/oauth/register/route'
import * as token from '@/app/api/oauth/token/route'
import * as approve from '@/app/api/admin/oauth/approve/route'
import * as prm from '@/app/api/oauth/resource-metadata/route'
import * as asm from '@/app/api/oauth/server-metadata/route'
import * as mcp from '@/app/api/mcp/route'

const BASE = 'https://www.vivk.in'
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ADMIN = 'owner@example.com'
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'
const db = rawQuery as jest.Mock
let version: number | null
let ip = 0

beforeEach(() => {
  jar.clear()
  process.env.MCP_TOKEN_SECRET = 's'.repeat(48)
  process.env.ADMIN_EMAIL = ADMIN
  process.env.ADMIN_SESSION_SECRET = 'a'.repeat(40)
  version = null
  mockRedis = null
  ip++
  db.mockReset()
  db.mockImplementation(async (sql: string) => {
    if (sql.includes('is_admin = 1')) return [{ id: OWNER, email: ADMIN }]
    if (sql.includes('mcp_token_state')) return version === null ? [] : [{ version, rotated_at: new Date() }]
    return []
  })
})

const json = (path: string, body: unknown) => new NextRequest(BASE + path, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
const formPost = (path: string, values: Record<string, string>, headers: Record<string, string> = {}) => new NextRequest(BASE + path, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(values).toString(),
})
const pkce = () => {
  const verifier = crypto.randomBytes(32).toString('base64url')
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }
}
const listTools = (authorization?: string) => mcp.POST(new NextRequest(BASE + '/api/mcp', {
  method: 'POST',
  headers: {
    'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-forwarded-for': `10.1.0.${ip}`,
    ...(authorization ? { authorization } : {}),
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
}))

async function registerClient(redirect = CALLBACK) {
  const res = await register.POST(json('/api/oauth/register', { redirect_uris: [redirect], client_name: 'Claude', token_endpoint_auth_method: 'none' }))
  return { res, body: await res.json() }
}

async function signIn() {
  jar.set(ADMIN_COOKIE_NAME, await createAdminToken(ADMIN))
}

async function approveCode(clientId: string, challenge: string, decision = 'approve') {
  const res = await approve.POST(formPost('/api/admin/oauth/approve', {
    client_id: clientId, redirect_uri: CALLBACK, response_type: 'code', code_challenge: challenge,
    code_challenge_method: 'S256', state: 'st-1', decision,
  }, { origin: BASE }))
  return { res, location: await locationOf(res) }
}

/** Where the approve page sends the browser: a same-origin page with a meta refresh, not a 303 */
async function locationOf(res: Response): Promise<URL> {
  if (res.status !== 200) return new URL('about:blank')
  const html = await res.text()
  const href = html.match(/http-equiv="refresh" content="0;url=([^"]+)"/)?.[1]
  return new URL((href || 'about:blank').replace(/&#38;/g, '&'))
}

const exchange = (values: Record<string, string>) => token.POST(formPost('/api/oauth/token', values))

describe('discovery', () => {
  it('points Claude from the MCP 401 to the authorization server', async () => {
    const res = await listTools()
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/api/mcp"`)
    const resource = await prm.GET(new NextRequest(BASE + '/api/oauth/resource-metadata')).json()
    expect(resource).toMatchObject({ resource: `${BASE}/api/mcp`, authorization_servers: [BASE] })
    const server = await asm.GET(new NextRequest(BASE + '/api/oauth/server-metadata')).json()
    expect(server).toMatchObject({
      issuer: BASE,
      authorization_endpoint: `${BASE}/admin/oauth/authorize`,
      token_endpoint: `${BASE}/api/oauth/token`,
      registration_endpoint: `${BASE}/api/oauth/register`,
      code_challenge_methods_supported: ['S256'],
    })
  })

  it('lets Claude reach the OAuth endpoints without a session, but not the approval', async () => {
    for (const path of ['/api/oauth/register', '/api/oauth/token', '/.well-known/oauth-authorization-server']) {
      expect((await middleware(new NextRequest(BASE + path, { method: 'POST' }))).status).toBe(200)
    }
    expect((await middleware(new NextRequest(BASE + '/api/admin/oauth/approve', { method: 'POST' }))).status).toBe(401)
    const page = await middleware(new NextRequest(BASE + '/admin/oauth/authorize?client_id=x&state=y'))
    const login = new URL(page.headers.get('location')!)
    expect(login.pathname).toBe('/admin/login')
    expect(login.searchParams.get('next')).toBe('/admin/oauth/authorize?client_id=x&state=y')
  })
})

describe('client registration', () => {
  it('registers Claude and Claude Code callbacks only', async () => {
    expect((await registerClient()).res.status).toBe(201)
    expect((await registerClient('http://localhost:53211/callback')).res.status).toBe(201)
    for (const bad of ['https://evil.example/api/mcp/auth_callback', 'http://claude.ai/api/mcp/auth_callback', 'https://claude.ai/other', 'https://claude.ai.evil.example/api/mcp/auth_callback', 'http://192.168.1.2/callback']) {
      expect(isAllowedRedirectUri(bad)).toBe(false)
      expect((await registerClient(bad)).res.status).toBe(400)
    }
  })
})

describe('authorization and tokens', () => {
  it('runs the whole flow and the token reaches MCP', async () => {
    const { body: client } = await registerClient()
    const { verifier, challenge } = pkce()
    await signIn()
    const { res, location } = await approveCode(client.client_id, challenge)
    expect(res.status).toBe(200) // a same-origin page, since form-action blocks a 303 to claude.ai
    expect(res.headers.get('location')).toBeNull()
    expect(location.origin + location.pathname).toBe(CALLBACK)
    expect(location.searchParams.get('state')).toBe('st-1')
    const code = location.searchParams.get('code')!

    const tokenRes = await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: client.client_id, resource: `${BASE}/api/mcp` })
    expect(tokenRes.status).toBe(200)
    expect(tokenRes.headers.get('cache-control')).toBe('no-store')
    const tokens = await tokenRes.json()
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600 })
    expect((await listTools(`Bearer ${tokens.access_token}`)).status).toBe(200)

    // The refresh token is not an access token, and refreshing gives a working pair
    expect((await listTools(`Bearer ${tokens.refresh_token}`)).status).toBe(401)
    const refreshed = await (await exchange({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: client.client_id })).json()
    expect((await listTools(`Bearer ${refreshed.access_token}`)).status).toBe(200)

    // Regenerate token on the MCP page cuts off OAuth tokens too
    version = 2
    expect((await listTools(`Bearer ${refreshed.access_token}`)).status).toBe(401)
    expect((await exchange({ grant_type: 'refresh_token', refresh_token: refreshed.refresh_token, client_id: client.client_id })).status).toBe(400)
  })

  it('needs the admin session to approve', async () => {
    const { body: client } = await registerClient()
    const { res } = await approveCode(client.client_id, pkce().challenge)
    expect(res.status).toBe(401)
  })

  it('refuses an approval posted from another site', async () => {
    const { body: client } = await registerClient()
    await signIn()
    const res = await approve.POST(formPost('/api/admin/oauth/approve', {
      client_id: client.client_id, redirect_uri: CALLBACK, response_type: 'code', code_challenge: pkce().challenge, code_challenge_method: 'S256', decision: 'approve',
    }, { origin: 'https://evil.example' }))
    expect(res.status).toBe(403)
  })

  it('sends access_denied when the owner denies', async () => {
    const { body: client } = await registerClient()
    await signIn()
    const { location } = await approveCode(client.client_id, pkce().challenge, 'deny')
    expect(location.searchParams.get('error')).toBe('access_denied')
    expect(location.searchParams.get('code')).toBeNull()
  })

  it('refuses unknown clients, foreign redirects and missing PKCE', async () => {
    await signIn()
    const { body: client } = await registerClient()
    const fake = await approve.POST(formPost('/api/admin/oauth/approve', { client_id: 'vc_' + 'a'.repeat(22) + '.' + 'b'.repeat(22), redirect_uri: CALLBACK, response_type: 'code', code_challenge: pkce().challenge, code_challenge_method: 'S256', decision: 'approve' }))
    expect(fake.status).toBe(400)
    const foreign = await approve.POST(formPost('/api/admin/oauth/approve', { client_id: client.client_id, redirect_uri: 'https://evil.example/cb', response_type: 'code', code_challenge: pkce().challenge, code_challenge_method: 'S256', decision: 'approve' }))
    expect(foreign.status).toBe(400)
    const plain = await approve.POST(formPost('/api/admin/oauth/approve', { client_id: client.client_id, redirect_uri: CALLBACK, response_type: 'code', code_challenge: 'x'.repeat(43), code_challenge_method: 'plain', decision: 'approve' }))
    expect((await locationOf(plain)).searchParams.get('error')).toBe('invalid_request')
  })

  it('only sends a client back to a redirect it registered', async () => {
    await signIn()
    const { body: client } = await registerClient()
    const other = await approve.POST(formPost('/api/admin/oauth/approve', { client_id: client.client_id, redirect_uri: 'http://localhost:53211/callback', response_type: 'code', code_challenge: pkce().challenge, code_challenge_method: 'S256', decision: 'approve' }))
    expect(other.status).toBe(400)
    const { location } = await approveCode(client.client_id, pkce().challenge)
    expect(location.origin + location.pathname).toBe(CALLBACK)
  })

  it('answers server_error, not invalid_grant, when Redis or the database fails', async () => {
    const { body: client } = await registerClient()
    const { verifier, challenge } = pkce()
    await signIn()
    const code = (await approveCode(client.client_id, challenge)).location.searchParams.get('code')!
    const base = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: client.client_id }

    mockRedis = { set: jest.fn().mockRejectedValue(new Error('redis down')) }
    const redisDown = await exchange(base)
    expect(redisDown.status).toBe(500)
    expect((await redisDown.json()).error).toBe('server_error')

    mockRedis = null
    db.mockImplementation(async (sql: string) => { if (sql.includes('mcp_token_state')) throw new Error('db down'); return [] })
    const dbDown = await exchange(base)
    expect(dbDown.status).toBe(500)
    expect((await dbDown.json()).error).toBe('server_error')
  })

  it('allows each code only once when Redis is set up', async () => {
    const used = new Set<string>()
    mockRedis = { set: jest.fn(async (key: string) => (used.has(key) ? null : (used.add(key), 'OK'))) }
    const { body: client } = await registerClient()
    const { verifier, challenge } = pkce()
    await signIn()
    const code = (await approveCode(client.client_id, challenge)).location.searchParams.get('code')!
    const base = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: client.client_id }
    expect((await exchange(base)).status).toBe(200)
    expect((await exchange(base)).status).toBe(400)
  })

  it('refuses a code with the wrong verifier, client or redirect', async () => {
    const { body: client } = await registerClient()
    const { body: other } = await registerClient()
    const { verifier, challenge } = pkce()
    await signIn()
    const code = (await approveCode(client.client_id, challenge)).location.searchParams.get('code')!
    const base = { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: client.client_id }
    expect((await exchange({ ...base, code_verifier: pkce().verifier })).status).toBe(400)
    expect((await exchange({ ...base, client_id: other.client_id })).status).toBe(400)
    expect((await exchange({ ...base, redirect_uri: 'http://localhost:1/callback' })).status).toBe(400)
    expect((await exchange({ ...base, resource: 'https://evil.example/api/mcp' })).status).toBe(400)
    expect((await exchange({ ...base, client_id: 'nope' })).status).toBe(401)
    expect((await exchange({ ...base, grant_type: 'client_credentials' })).status).toBe(400)
    expect((await exchange(base)).status).toBe(200)
  })

  it('refuses a token signed with another secret', async () => {
    const { body: client } = await registerClient()
    const { verifier, challenge } = pkce()
    await signIn()
    const code = (await approveCode(client.client_id, challenge)).location.searchParams.get('code')!
    const tokens = await (await exchange({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: CALLBACK, client_id: client.client_id })).json()
    process.env.MCP_TOKEN_SECRET = 'z'.repeat(48)
    expect((await listTools(`Bearer ${tokens.access_token}`)).status).toBe(401)
  })
})
