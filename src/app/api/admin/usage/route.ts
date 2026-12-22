import { NextRequest, NextResponse } from 'next/server'
import { withOwner } from '@/lib/admin-area/owner'
import { getUsage } from '@/lib/admin-router/log'

// GET /api/admin/usage?days=30 - Model router usage and cost
export async function GET(request: NextRequest) {
  return withOwner(async owner =>
    NextResponse.json(await getUsage(owner.id, Number(request.nextUrl.searchParams.get('days')) || 30))
  )
}
