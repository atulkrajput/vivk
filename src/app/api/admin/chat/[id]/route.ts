import { NextRequest, NextResponse } from 'next/server'
import { withOwner } from '@/lib/admin-area/owner'
import { getChat } from '@/lib/admin-area/chats'

// GET /api/admin/chat/[id] - One of the owner's conversations with its messages
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withOwner(async owner => {
    const found = await getChat(owner.id, (await params).id)
    return found ? NextResponse.json(found) : NextResponse.json({ error: 'Chat not found' }, { status: 404 })
  })
}
