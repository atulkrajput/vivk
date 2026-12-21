import crypto from 'crypto'
import { rawQuery } from '@/lib/db'

export const NOTE_TITLE_MAX = 200
export const NOTE_BODY_MAX = 15_000 // fits TEXT (65,535 bytes) even at 4 bytes per character

export interface Note {
  id: string
  title: string
  body: string
  source: 'admin' | 'mcp'
  created_at: Date
}

export async function saveNote(userId: string, title: string, body: string, source: Note['source']): Promise<Note> {
  const id = crypto.randomUUID()
  await rawQuery('INSERT INTO admin_notes (id, user_id, title, body, source) VALUES (?, ?, ?, ?, ?)', [id, userId, title, body, source])
  const [note] = await rawQuery<Note>('SELECT id, title, body, source, created_at FROM admin_notes WHERE id = ? AND user_id = ?', [id, userId])
  return note
}

export async function listNotes(userId: string, limit = 100): Promise<Note[]> {
  const safeLimit = Math.max(1, Math.min(Math.trunc(limit) || 100, 200))
  return rawQuery<Note>(
    `SELECT id, title, body, source, created_at FROM admin_notes WHERE user_id = ? ORDER BY created_at DESC LIMIT ${safeLimit}`,
    [userId]
  )
}

export async function deleteNote(userId: string, id: string): Promise<void> {
  await rawQuery('DELETE FROM admin_notes WHERE id = ? AND user_id = ?', [id, userId])
}
