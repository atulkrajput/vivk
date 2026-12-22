import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { ADMIN_COOKIE_NAME, verifyAdminToken } from '@/lib/admin-session'

// Simple in-memory rate limiting for Edge Runtime
const rateLimitStore = new Map<string, { count: number; resetTime: number }>()

function checkRateLimit(identifier: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  const record = rateLimitStore.get(identifier)

  if (!record || now > record.resetTime) {
    rateLimitStore.set(identifier, { count: 1, resetTime: now + windowMs })
    return true
  }

  if (record.count >= limit) return false
  record.count++
  return true
}

function getClientIP(request: NextRequest): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') || 'unknown'
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  const clientIP = getClientIP(request)

  // Skip static assets
  if (pathname.startsWith('/_next') || pathname.includes('.')) {
    return NextResponse.next()
  }

  // Public routes - no auth or rate limiting needed
  const isPublicPage = ['/', '/landing', '/login', '/register', '/reset-password', '/maintenance', '/privacy', '/terms', '/refund-policy']
    .some(route => pathname === route)
  const isAuthApi = pathname.startsWith('/api/auth')
  // /api/cron/* is called by Vercel Cron and LALogix's "Sync now" with no user session; every
  // cron route checks "Authorization: Bearer $CRON_SECRET" itself and refuses without it.
  const isPublicApi = pathname.startsWith('/api/health') || pathname.startsWith('/api/payments/webhook') || pathname.startsWith('/api/plans')
    || pathname.startsWith('/api/cron/')
    || pathname === '/api/mcp' // checks its own bearer token (src/lib/mcp/token.ts)
    // OAuth discovery, client registration and token exchange for the MCP server, called by
    // Claude's servers with no session. Approving a client stays under /api/admin/.
    || pathname.startsWith('/api/oauth/')

  // OAuth registration and token exchange are public, so they get their own limit
  if (pathname === '/api/oauth/register' || pathname === '/api/oauth/token') {
    if (!checkRateLimit(`${clientIP}:oauth`, 30, 60000)) {
      return NextResponse.json(
        { error: 'temporarily_unavailable', error_description: 'Too many requests. Please try again later.' },
        { status: 429, headers: { 'Retry-After': '60' } }
      )
    }
  }

  // No rate limiting on auth API routes (NextAuth needs multiple calls)
  // Only rate limit non-auth API routes
  if (pathname.startsWith('/api/') && !isAuthApi && !isPublicApi) {
    if (!checkRateLimit(`${clientIP}:api`, 100, 60000)) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429 }
      )
    }
  }

  // Admin area: guarded only by the separate admin session, never by a user session
  const isAdminLoginPage = pathname === '/admin/login'
  const isAdminAuthApi = pathname.startsWith('/api/admin-auth/')
  const isAdminPage = pathname === '/admin' || pathname.startsWith('/admin/')
  const isAdminApi = pathname === '/api/admin' || pathname.startsWith('/api/admin/') || pathname.startsWith('/api/debug')

  if (isAdminLoginPage || isAdminAuthApi) {
    return NextResponse.next()
  }

  if (isAdminPage || isAdminApi) {
    const adminSession = await verifyAdminToken(request.cookies.get(ADMIN_COOKIE_NAME)?.value)
    if (adminSession) {
      return NextResponse.next()
    }
    if (isAdminApi) {
      return NextResponse.json(
        { error: 'Admin authentication required', code: 'ADMIN_UNAUTHORIZED' },
        { status: 401 }
      )
    }
    const adminLoginUrl = new URL('/admin/login', request.url)
    // Keep the query so /admin/oauth/authorize comes back with its OAuth request intact
    adminLoginUrl.searchParams.set('next', pathname + request.nextUrl.search)
    return NextResponse.redirect(adminLoginUrl)
  }

  // Allow all public routes and auth API
  if (isPublicPage || isAuthApi || isPublicApi) {
    return NextResponse.next()
  }

  // Check for session token (NextAuth v5/Auth.js uses 'authjs.' prefix)
  const sessionToken = request.cookies.get('authjs.session-token')?.value ||
    request.cookies.get('__Secure-authjs.session-token')?.value ||
    request.cookies.get('next-auth.session-token')?.value ||
    request.cookies.get('__Secure-next-auth.session-token')?.value

  if (!sessionToken) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'Authentication required', code: 'UNAUTHORIZED' },
        { status: 401 }
      )
    }
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('callbackUrl', pathname)
    return NextResponse.redirect(loginUrl)
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}