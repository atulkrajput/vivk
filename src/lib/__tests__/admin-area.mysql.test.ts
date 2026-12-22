/** @jest-environment node */
// Migration, data scoping and token rotation against a real MySQL database.
// Skipped unless ADMIN_TEST_DATABASE_URL points at a throwaway database whose name contains
// "test"; it drops and recreates its tables.
//
//   mysql -uroot -e "CREATE DATABASE vivk_admin_test"
//   ADMIN_TEST_DATABASE_URL=mysql://root@localhost:3306/vivk_admin_test npx jest --forceExit admin-area.mysql
import fs from 'fs'
import path from 'path'

const TEST_DB_URL = process.env.ADMIN_TEST_DATABASE_URL || ''
const enabled = /test/i.test(TEST_DB_URL.split('/').pop() || '')
if (enabled) process.env.DATABASE_URL = TEST_DB_URL
process.env.MCP_TOKEN_SECRET = 'm'.repeat(40)

const { rawQuery } = require('@/lib/db') as typeof import('@/lib/db')
const { getOwner } = require('@/lib/admin-area/owner') as typeof import('@/lib/admin-area/owner')
const { searchChats, getChat, listChats } = require('@/lib/admin-area/chats') as typeof import('@/lib/admin-area/chats')
const { saveNote, listNotes, deleteNote } = require('@/lib/admin-area/notes') as typeof import('@/lib/admin-area/notes')
const { authenticateMcp, getCurrentToken, regenerateToken } = require('@/lib/mcp/token') as typeof import('@/lib/mcp/token')
const { logRequest, getUsage } = require('@/lib/admin-router/log') as typeof import('@/lib/admin-router/log')

const ME = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const MY_CHAT = '33333333-3333-4333-8333-333333333333'
const OTHER_CHAT = '44444444-4444-4444-8444-444444444444'

async function runSql(file: string) {
  const sql = fs.readFileSync(path.join(process.cwd(), 'sql', file), 'utf8').replace(/^\s*--.*$/gm, '')
  for (const statement of sql.split(/;\s*(?:\r?\n|$)/).map(s => s.trim()).filter(Boolean)) {
    if (!/^(CREATE DATABASE|USE)\b/i.test(statement)) await rawQuery(statement)
  }
}

;(enabled ? describe : describe.skip)('admin area on MySQL', () => {
  beforeAll(async () => {
    for (const table of ['ai_request_logs', 'admin_notes', 'mcp_token_state', 'payments', 'subscriptions', 'usage_logs', 'messages', 'conversations', 'plans', 'users']) {
      await rawQuery(`DROP TABLE IF EXISTS ${table}`)
    }
    await runSql('001_initial_schema.sql')
    await runSql('005_admin_area.sql')
    for (const [id, email] of [[ME, 'me@example.com'], [OTHER, 'other@example.com']]) {
      await rawQuery('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)', [id, email, 'x'])
    }
    for (const [id, userId, text] of [[MY_CHAT, ME, 'my secret plan is 100% ready'], [OTHER_CHAT, OTHER, 'their secret plan']]) {
      await rawQuery('INSERT INTO conversations (id, user_id, title) VALUES (?, ?, ?)', [id, userId, 'Planning'])
      await rawQuery("INSERT INTO messages (id, conversation_id, role, content) VALUES (UUID(), ?, 'assistant', 'answer')", [id])
      await rawQuery("INSERT INTO messages (id, conversation_id, role, content) VALUES (UUID(), ?, 'user', ?)", [id, text])
    }
  }, 30_000)

  it('makes nobody admin by default and allows only one admin', async () => {
    expect(await getOwner()).toBeNull()
    await rawQuery('UPDATE users SET is_admin = 1 WHERE id = ?', [ME])
    expect(await getOwner()).toEqual({ id: ME, email: 'me@example.com' })
    await expect(rawQuery('UPDATE users SET is_admin = 1 WHERE id = ?', [OTHER])).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' })
  })

  it('never returns another user\'s chats', async () => {
    const found = await searchChats(ME, 'secret plan')
    expect(found.map(c => c.id)).toEqual([MY_CHAT])
    expect(found[0].snippet).toContain('my secret plan')
    expect((await searchChats(ME, 'planning')).map(c => c.id)).toEqual([MY_CHAT])
    expect(await searchChats(ME, 'their')).toEqual([])
    expect(await getChat(ME, OTHER_CHAT)).toBeNull()
    expect((await listChats(ME)).map(c => c.id)).toEqual([MY_CHAT])
  })

  it('matches % literally and puts a question before its same-second answer', async () => {
    expect(await searchChats(ME, '100%')).toHaveLength(1)
    expect(await searchChats(ME, 'my%ready')).toHaveLength(0)
    await rawQuery("UPDATE messages SET created_at = '2026-01-01 00:00:00' WHERE conversation_id = ?", [MY_CHAT])
    expect((await getChat(ME, MY_CHAT))!.messages.map(m => m.role)).toEqual(['user', 'assistant'])
  })

  it('sorts chats by their latest message', async () => {
    const older = '55555555-5555-4555-8555-555555555555'
    await rawQuery("INSERT INTO conversations (id, user_id, title, created_at) VALUES (?, ?, 'Older', '2020-01-01')", [older, ME])
    await rawQuery("INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (UUID(), ?, 'user', 'new reply', '2030-01-01')", [older])
    expect((await listChats(ME)).map(c => c.id)).toEqual([older, MY_CHAT])
  })

  it('keeps notes per user', async () => {
    const mine = await saveNote(ME, 'नोट', 'body ✅', 'mcp')
    const theirs = await saveNote(OTHER, 'Theirs', 'body', 'admin')
    await deleteNote(ME, theirs.id)
    expect((await listNotes(OTHER)).map(n => n.id)).toEqual([theirs.id])
    expect(await listNotes(ME)).toMatchObject([{ id: mine.id, title: 'नोट', body: 'body ✅', source: 'mcp' }])
  })

  it('revokes the old MCP token on each regeneration', async () => {
    const first = (await getCurrentToken(ME))!
    expect(await authenticateMcp(`Bearer ${first}`)).toMatchObject({ id: ME })
    const second = (await regenerateToken(ME))!
    const third = (await regenerateToken(ME))!
    expect(new Set([first, second, third]).size).toBe(3)
    expect(await authenticateMcp(`Bearer ${first}`)).toBeNull()
    expect(await authenticateMcp(`Bearer ${second}`)).toBeNull()
    expect(await authenticateMcp(`Bearer ${third}`)).toMatchObject({ id: ME })
  })

  it('adds up usage for the owner only', async () => {
    const log = { source: 'mcp' as const, conversationId: null, provider: 'anthropic', model: 'claude-opus-5-6', task: 'code', reason: 'task',
      inputTokens: 1000, outputTokens: 100, tokensEstimated: false, costUsd: 0.006, latencyMs: 5, status: 'success' as const, errorMessage: null }
    await logRequest({ ...log, userId: ME })
    await logRequest({ ...log, userId: ME })
    await logRequest({ ...log, userId: OTHER })
    const usage = await getUsage(ME, 30)
    expect(usage.totals).toMatchObject({ requests: 2, inputTokens: 2000, outputTokens: 200 })
    expect(usage.totals.costUsd).toBeCloseTo(0.012)
    expect(usage.recent).toHaveLength(2)
  })
})
