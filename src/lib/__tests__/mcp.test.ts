/** @jest-environment node */
// The MCP endpoint accepts the current token and nothing else, and its tools only see the owner's data.
jest.mock('@/lib/db', () => ({ rawQuery: jest.fn() }))
jest.mock('@/lib/redis', () => ({ redis: null }))
jest.mock('next/headers', () => ({ cookies: jest.fn() }))

import { NextRequest } from 'next/server'
import { rawQuery } from '@/lib/db'
import { deriveToken, isMcpConfigured } from '@/lib/mcp/token'
import { POST, GET, DELETE } from '@/app/api/mcp/route'

const SECRET = 's'.repeat(48)
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const db = rawQuery as jest.Mock
let version: number | null
let ip = 0
let ownerRow: { id: string; email: string }[]

beforeEach(() => {
  process.env.MCP_TOKEN_SECRET = SECRET
  version = null
  ip++ // failed attempts are counted per address
  ownerRow = [{ id: OWNER, email: 'owner@example.com' }]
  db.mockReset()
  db.mockImplementation(async (sql: string) => {
    if (sql.includes('is_admin = 1')) return ownerRow
    if (sql.includes('mcp_token_state')) return version === null ? [] : [{ version, rotated_at: new Date() }]
    return []
  })
})

const listTools = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
const callTool = (name: string, args: object) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })

function rpc(body: unknown, authorization?: string, headers: Record<string, string> = {}, path = '/api/mcp') {
  return POST(new NextRequest(`https://www.vivk.in${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-forwarded-for': `10.0.0.${ip}`,
      ...(authorization ? { authorization } : {}),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

describe('MCP token check', () => {
  const good = deriveToken(SECRET, OWNER, 1)

  it('accepts the current token', async () => {
    expect((await rpc(listTools, `Bearer ${good}`)).status).toBe(200)
  })

  it.each([
    ['no header', undefined],
    ['an empty token', 'Bearer '],
    ['the token without the Bearer scheme', good],
    ['the wrong scheme', `Basic ${good}`],
    ['junk', 'Bearer junk'],
    ['the raw secret', `Bearer ${SECRET}`],
    ['a changed token', `Bearer ${good.slice(0, -1)}${good.endsWith('A') ? 'B' : 'A'}`],
    ['a longer token', `Bearer ${good}A`],
    ['a token for another user', `Bearer ${deriveToken(SECRET, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 1)}`],
    ['a token made with another secret', `Bearer ${deriveToken('z'.repeat(48), OWNER, 1)}`],
  ])('rejects %s', async (_name, header) => {
    const res = await rpc(listTools, header)
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe('Bearer resource_metadata="https://www.vivk.in/.well-known/oauth-protected-resource/api/mcp", scope="mcp"')
  })

  it('does not read a token from the URL', async () => {
    expect((await rpc(listTools, undefined, {}, `/api/mcp?token=${good}`)).status).toBe(401)
  })

  it('does not accept session cookies', async () => {
    expect((await rpc(listTools, undefined, { cookie: 'vivk_admin_session=x; authjs.session-token=y' })).status).toBe(401)
  })

  it('rejects the old token once a new one is made', async () => {
    version = 2
    expect((await rpc(listTools, `Bearer ${good}`)).status).toBe(401)
    expect((await rpc(listTools, `Bearer ${deriveToken(SECRET, OWNER, 2)}`)).status).toBe(200)
  })

  it('rejects everything when no admin account is linked', async () => {
    ownerRow = []
    expect((await rpc(listTools, `Bearer ${good}`)).status).toBe(401)
  })

  it('rejects everything when the secret is missing, short or shared', async () => {
    for (const secret of ['', 'short']) {
      process.env.MCP_TOKEN_SECRET = secret
      expect(isMcpConfigured()).toBe(false)
      expect((await rpc(listTools, `Bearer ${deriveToken(secret, OWNER, 1)}`)).status).toBe(401)
    }
    const before = process.env.NEXTAUTH_SECRET
    process.env.MCP_TOKEN_SECRET = process.env.NEXTAUTH_SECRET = 'n'.repeat(40)
    expect((await rpc(listTools, `Bearer ${deriveToken('n'.repeat(40), OWNER, 1)}`)).status).toBe(401)
    process.env.NEXTAUTH_SECRET = before
  })

  it('answers 429 after repeated failures but never blocks the valid token', async () => {
    for (let i = 0; i < 5; i++) expect((await rpc(listTools, 'Bearer junk')).status).toBe(401)
    expect((await rpc(listTools, 'Bearer junk')).status).toBe(429)
    expect((await rpc(listTools, `Bearer ${good}`)).status).toBe(200)
  })

  it('refuses access when the database fails', async () => {
    db.mockRejectedValue(new Error('db down'))
    expect((await rpc(listTools, `Bearer ${good}`)).status).toBe(503)
  })

  it('refuses other origins and other methods', async () => {
    expect((await rpc(listTools, `Bearer ${good}`, { origin: 'https://evil.example' })).status).toBe(403)
    expect((await rpc(listTools, `Bearer ${good}`, { origin: 'https://claude.ai' })).status).toBe(200)
    expect(GET().status).toBe(405)
    expect(DELETE().status).toBe(405)
  })

  it('refuses invalid JSON', async () => {
    expect((await rpc('{', `Bearer ${good}`)).status).toBe(400)
  })
})

describe('MCP tools', () => {
  const auth = `Bearer ${deriveToken(SECRET, OWNER, 1)}`
  const call = async (name: string, args: object) => (await (await rpc(callTool(name, args), auth)).json()).result

  it('offers the five tools, and none takes a user id', async () => {
    const { result } = await (await rpc(listTools, auth)).json()
    expect(result.tools.map((t: any) => t.name).sort()).toEqual(['ask_vivk', 'get_chat', 'list_notes', 'save_note', 'search_my_chats'])
    for (const tool of result.tools) expect(Object.keys(tool.inputSchema.properties ?? {}).join()).not.toMatch(/user/i)
  })

  it.each([
    ['search_my_chats', { query: 'invoice' }],
    ['get_chat', { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }],
    ['list_notes', {}],
  ])('%s reads only the owner\'s rows and writes nothing', async (name, args) => {
    await call(name, args)
    const queries = db.mock.calls.filter(([sql]) => !/is_admin = 1|mcp_token_state/.test(sql))
    expect(queries.length).toBeGreaterThan(0)
    for (const [sql, params] of queries) {
      expect(sql).toMatch(/user_id = \?/)
      expect(params).toContain(OWNER)
      expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/)
    }
  })

  it('get_chat reports a chat that is not the owner\'s as not found', async () => {
    const result = await call('get_chat', { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toBe('Chat not found')
  })

  it('save_note inserts for the owner only', async () => {
    db.mockImplementation(async (sql: string) => {
      if (sql.includes('is_admin = 1')) return ownerRow
      if (sql.startsWith('SELECT id, title')) return [{ id: 'n1', title: 'T', body: 'B', source: 'mcp', created_at: new Date() }]
      return []
    })
    expect((await call('save_note', { title: 'T', body: 'B' })).isError).toBeFalsy()
    const inserts = db.mock.calls.filter(([sql]) => /INSERT/.test(sql))
    expect(inserts).toHaveLength(1)
    expect(inserts[0][0]).toContain('admin_notes')
    expect(inserts[0][1].slice(1)).toEqual([OWNER, 'T', 'B', 'mcp'])
  })

  it('hides internal errors', async () => {
    db.mockImplementation(async (sql: string) => {
      if (sql.includes('is_admin = 1')) return ownerRow
      if (sql.includes('mcp_token_state')) return []
      throw new Error('ER_ACCESS_DENIED root@db-host')
    })
    const result = await call('list_notes', {})
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result)).not.toContain('db-host')
  })
})
