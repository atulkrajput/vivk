import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withOwner } from '@/lib/admin-area/owner'
import { getCurrentToken, getTokenState, isMcpConfigured, regenerateToken } from '@/lib/mcp/token'

const actionSchema = z.object({ action: z.enum(['reveal', 'regenerate']) })

// GET /api/admin/mcp-token - Status only, never the token
export async function GET() {
  return withOwner(async owner => {
    const { version, rotatedAt } = await getTokenState(owner.id)
    return NextResponse.json({ configured: isMcpConfigured(), version, rotatedAt, account: owner.email })
  })
}

// POST /api/admin/mcp-token - Show the current token, or replace it (the old one stops working at once)
export async function POST(request: NextRequest) {
  return withOwner(async owner => {
    const parsed = actionSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid action' }, { status: 400 })

    const token = parsed.data.action === 'regenerate' ? await regenerateToken(owner.id) : await getCurrentToken(owner.id)
    if (!token) {
      return NextResponse.json({ error: 'Set MCP_TOKEN_SECRET (32+ characters, not shared with another secret)' }, { status: 400 })
    }
    return NextResponse.json({ token }, { headers: { 'Cache-Control': 'no-store' } })
  })
}
