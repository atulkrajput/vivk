import { NextResponse } from 'next/server'
import { getAdminSession } from '@/lib/admin'
import { rawQuery } from '@/lib/db'

/** The one user account whose chats, notes and usage the admin area and MCP server work on */
export interface Owner {
  id: string
  email: string
}

export async function getOwner(): Promise<Owner | null> {
  const [row] = await rawQuery<Owner>('SELECT id, email FROM users WHERE is_admin = 1 LIMIT 1')
  return row ? { id: row.id, email: row.email } : null
}

/**
 * Guard for the personal admin APIs: needs a valid admin session AND a linked is_admin account.
 * A normal user session never satisfies it. Any error denies access.
 */
export async function withOwner(handler: (owner: Owner) => Promise<Response>): Promise<Response> {
  if (!(await getAdminSession())) {
    return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 })
  }
  try {
    const owner = await getOwner()
    if (!owner) {
      return NextResponse.json(
        { error: 'No admin account is linked. Run: node scripts/set-admin-user.js <email>', code: 'ADMIN_NOT_LINKED' },
        { status: 403 }
      )
    }
    return await handler(owner)
  } catch (error) {
    console.error('Admin area error:', error)
    return NextResponse.json({ error: 'Something went wrong. Check the server logs.' }, { status: 500 })
  }
}
