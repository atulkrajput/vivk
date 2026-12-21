// Reads of the owner's chats. Every query is filtered by user_id, so no other user's
// conversation can be returned whatever id or search text is passed in.
import { rawQuery } from '@/lib/db'

const SNIPPET_CHARS = 300
const CHAT_PAGE_CHARS = 60_000

// conversations.updated_at does not change when a message is added, so use the newest message
const CHAT_COLUMNS = `c.id, c.title, c.created_at,
  COALESCE((SELECT MAX(la.created_at) FROM messages la WHERE la.conversation_id = c.id), c.created_at) AS last_activity`

export interface ChatSummary {
  id: string
  title: string
  created_at: Date
  last_activity: Date
}

export interface ChatMessageRow {
  id: string
  role: 'user' | 'assistant'
  content: string
  created_at: Date
}

/** Escape LIKE wildcards so the query is matched as plain text */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`
}

export function snippetAround(content: string, query: string): string {
  const at = Math.max(0, content.toLowerCase().indexOf(query.toLowerCase()))
  const start = Math.max(0, at - SNIPPET_CHARS / 3)
  const end = Math.min(content.length, start + SNIPPET_CHARS)
  return `${start > 0 ? '…' : ''}${content.slice(start, end)}${end < content.length ? '…' : ''}`
}

export async function searchChats(userId: string, query: string): Promise<(ChatSummary & { snippet: string | null })[]> {
  const pattern = likePattern(query)
  const rows = await rawQuery<ChatSummary & { matched: string | null }>(
    `SELECT ${CHAT_COLUMNS},
            (SELECT m.content FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ?
             ORDER BY m.created_at LIMIT 1) AS matched
     FROM conversations c
     WHERE c.user_id = ?
       AND (c.title LIKE ? OR EXISTS (SELECT 1 FROM messages m2 WHERE m2.conversation_id = c.id AND m2.content LIKE ?))
     ORDER BY last_activity DESC LIMIT 20`,
    [pattern, userId, pattern, pattern]
  )
  return rows.map(({ matched, ...chat }) => ({ ...chat, snippet: matched ? snippetAround(matched, query) : null }))
}

export async function listChats(userId: string, limit = 50): Promise<ChatSummary[]> {
  return rawQuery<ChatSummary>(
    `SELECT ${CHAT_COLUMNS} FROM conversations c WHERE c.user_id = ?
     ORDER BY last_activity DESC LIMIT ${Math.max(1, Math.min(Math.trunc(limit) || 50, 200))}`,
    [userId]
  )
}

export async function getChat(userId: string, id: string): Promise<{ chat: ChatSummary; messages: ChatMessageRow[] } | null> {
  const [chat] = await rawQuery<ChatSummary>(
    `SELECT ${CHAT_COLUMNS} FROM conversations c WHERE c.id = ? AND c.user_id = ?`, [id, userId]
  )
  if (!chat) return null
  // created_at has one-second resolution; role puts a question before its same-second answer
  const messages = await rawQuery<ChatMessageRow>(
    `SELECT m.id, m.role, m.content, m.created_at FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE c.id = ? AND c.user_id = ? ORDER BY m.created_at, m.role`,
    [id, userId]
  )
  return { chat, messages }
}

/** One page of messages from `offset`, limited by size; always returns at least one message */
export function pageMessages<T extends { content: string }>(messages: T[], offset: number, maxChars = CHAT_PAGE_CHARS) {
  const page: T[] = []
  let chars = 0
  for (const message of messages.slice(offset)) {
    if (page.length > 0 && chars + message.content.length > maxChars) break
    page.push(message)
    chars += message.content.length
  }
  const next = offset + page.length
  return { page, nextOffset: next < messages.length ? next : null }
}
