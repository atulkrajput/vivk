/** @jest-environment node */
// Only a valid admin session with a linked is_admin account may use the personal admin area.
// Handlers are called directly here, so these checks hold even if the middleware is skipped.
const jar = new Map<string, string>()
jest.mock('next/headers', () => ({ cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined) }) }))
jest.mock('@/lib/redis', () => ({ redis: null, ConversationCacheService: { invalidateUserConversations: jest.fn() } }))
jest.mock('@/lib/db', () => ({ rawQuery: jest.fn(), conversationDb: { create: jest.fn() }, messageDb: { create: jest.fn() } }))

import { SignJWT } from 'jose'
import { NextRequest } from 'next/server'
import { ADMIN_COOKIE_NAME, createAdminToken } from '@/lib/admin-session'
import { rawQuery } from '@/lib/db'
import { middleware } from '../../middleware'
import * as chat from '@/app/api/admin/chat/route'
import * as chatById from '@/app/api/admin/chat/[id]/route'
import * as usage from '@/app/api/admin/usage/route'
import * as notes from '@/app/api/admin/notes/route'
import * as mcpToken from '@/app/api/admin/mcp-token/route'

const ADMIN = 'owner@example.com'
const db = rawQuery as jest.Mock
const req = (path: string, method = 'GET', headers: Record<string, string> = {}) =>
  new NextRequest(`https://www.vivk.in${path}`, { method, headers, body: method === 'POST' ? '{}' : undefined })

const handlers: [string, () => Promise<Response>][] = [
  ['GET /api/admin/chat', () => chat.GET()],
  ['POST /api/admin/chat', () => chat.POST(req('/api/admin/chat', 'POST'))],
  ['GET /api/admin/chat/[id]', () => chatById.GET(req('/api/admin/chat/x'), { params: Promise.resolve({ id: 'x' }) })],
  ['GET /api/admin/usage', () => usage.GET(req('/api/admin/usage'))],
  ['GET /api/admin/notes', () => notes.GET()],
  ['POST /api/admin/notes', () => notes.POST(req('/api/admin/notes', 'POST'))],
  ['DELETE /api/admin/notes', () => notes.DELETE(req('/api/admin/notes', 'DELETE'))],
  ['GET /api/admin/mcp-token', () => mcpToken.GET()],
  ['POST /api/admin/mcp-token', () => mcpToken.POST(req('/api/admin/mcp-token', 'POST'))],
]

beforeEach(() => {
  jar.clear()
  db.mockReset()
  process.env.ADMIN_EMAIL = ADMIN
  process.env.ADMIN_SESSION_SECRET = 'a'.repeat(40)
})

describe('admin API handlers', () => {
  it.each(handlers)('%s refuses a request with no session', async (_name, call) => {
    expect((await call()).status).toBe(401)
    expect(db).not.toHaveBeenCalled()
  })

  it.each(handlers)('%s refuses a normal user session', async (_name, call) => {
    jar.set('authjs.session-token', 'a-signed-in-user')
    jar.set('__Secure-authjs.session-token', 'a-signed-in-user')
    expect((await call()).status).toBe(401)
    expect(db).not.toHaveBeenCalled()
  })

  it.each(handlers)('%s refuses an admin token signed with another secret', async (_name, call) => {
    const forged = await new SignJWT({ email: ADMIN }).setProtectedHeader({ alg: 'HS256' })
      .setIssuer('vivk-admin').setAudience('vivk-admin-panel').setExpirationTime('1h')
      .sign(new TextEncoder().encode(process.env.NEXTAUTH_SECRET!.padEnd(40, 'x')))
    jar.set(ADMIN_COOKIE_NAME, forged)
    expect((await call()).status).toBe(401)
  })

  it.each(handlers)('%s refuses an admin session when no is_admin account is linked', async (_name, call) => {
    jar.set(ADMIN_COOKIE_NAME, await createAdminToken(ADMIN))
    db.mockResolvedValue([])
    const res = await call()
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('ADMIN_NOT_LINKED')
  })

  it('denies access when the database fails', async () => {
    jar.set(ADMIN_COOKIE_NAME, await createAdminToken(ADMIN))
    db.mockRejectedValue(new Error('db down: secret-host'))
    const res = await notes.GET()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret-host')
  })

  it('serves the linked admin, only their data', async () => {
    jar.set(ADMIN_COOKIE_NAME, await createAdminToken(ADMIN))
    db.mockImplementation(async (sql: string) => (sql.includes('is_admin = 1') ? [{ id: 'owner-id', email: ADMIN }] : []))
    expect((await notes.GET()).status).toBe(200)
    expect(db.mock.calls[1][0]).toContain('user_id = ?')
    expect(db.mock.calls[1][1]).toEqual(['owner-id'])
  })
})

describe('middleware', () => {
  const pages = ['/admin', '/admin/chat', '/admin/usage', '/admin/notes', '/admin/mcp']

  it.each(pages)('sends a normal user from %s to the admin login', async path => {
    const res = await middleware(req(path, 'GET', { cookie: 'authjs.session-token=user' }))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/admin/login')
  })

  it.each(pages)('lets an admin session open %s', async path => {
    const res = await middleware(req(path, 'GET', { cookie: `${ADMIN_COOKIE_NAME}=${await createAdminToken(ADMIN)}` }))
    expect(res.headers.get('x-middleware-next')).toBe('1')
  })

  it('refuses a normal user on admin APIs', async () => {
    expect((await middleware(req('/api/admin/usage', 'GET', { cookie: 'authjs.session-token=user' }))).status).toBe(401)
  })

  it('opens only the exact MCP path, which checks its own token', async () => {
    expect((await middleware(req('/api/mcp', 'POST'))).headers.get('x-middleware-next')).toBe('1')
    for (const path of ['/api/mcp2', '/api/mcp/other']) expect((await middleware(req(path))).status).toBe(401)
  })
})
