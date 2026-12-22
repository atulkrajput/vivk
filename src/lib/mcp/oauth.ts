import crypto from 'crypto'
import { SignJWT, jwtVerify } from 'jose'
import { redis } from '@/lib/redis'
import { authenticateMcp, getMcpSecret, getTokenState } from '@/lib/mcp/token'
import { getOwner, type Owner } from '@/lib/admin-area/owner'

// OAuth 2.1 for the MCP endpoint, so Claude's "Add custom connector" works with plain sign-in
// (request-header API keys are a limited beta there). Everything is stateless so it runs on
// serverless: client ids, codes and tokens are signed with a key derived from MCP_TOKEN_SECRET,
// and every token carries the MCP token version, so "Regenerate token" revokes them all at once.
// The consent step needs the admin login, so only the owner can ever approve a client.

export const MCP_PATH = '/api/mcp'
export const AUTHORIZE_PATH = '/admin/oauth/authorize'
export const SCOPE = 'mcp'

const CODE_TTL_SECONDS = 5 * 60
export const ACCESS_TTL_SECONDS = 60 * 60
const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60
const CLIENT_ID_FORMAT = /^vc_[A-Za-z0-9_-]{16,2048}\.[A-Za-z0-9_-]{22}$/

type TokenUse = 'code' | 'access' | 'refresh'

export interface OAuthUrls { origin: string; resource: string }

/** The public origin of this request, e.g. https://www.vivk.in */
export function urlsFor(requestUrl: string): OAuthUrls {
  const { origin } = new URL(requestUrl)
  return { origin, resource: origin + MCP_PATH }
}

export function isOAuthConfigured(): boolean {
  return getMcpSecret() !== null
}

function keyFor(purpose: string): Buffer | null {
  const secret = getMcpSecret()
  return secret ? crypto.createHmac('sha256', secret).update(`vivk-oauth:${purpose}`).digest() : null
}

// --- Discovery documents -------------------------------------------------------------------

export function protectedResourceMetadata({ origin, resource }: OAuthUrls) {
  return {
    resource,
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'VIVK',
  }
}

export function authorizationServerMetadata({ origin }: OAuthUrls) {
  return {
    issuer: origin,
    authorization_endpoint: origin + AUTHORIZE_PATH,
    token_endpoint: origin + '/api/oauth/token',
    registration_endpoint: origin + '/api/oauth/register',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [SCOPE],
  }
}

export function resourceMetadataUrl({ origin }: OAuthUrls): string {
  return `${origin}/.well-known/oauth-protected-resource${MCP_PATH}`
}

// --- Clients (Dynamic Client Registration) ---------------------------------------------------

/** Claude's hosted callback, and Claude Code's loopback callback on any port */
export function isAllowedRedirectUri(value: unknown): value is string {
  if (typeof value !== 'string') return false
  let url: URL
  try { url = new URL(value) } catch { return false }
  if (url.search || url.hash || url.username || url.password) return false
  if (url.protocol === 'https:') {
    return ['claude.ai', 'claude.com'].includes(url.hostname) && !url.port && url.pathname === '/api/mcp/auth_callback'
  }
  return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && url.pathname === '/callback'
}

function clientSignature(key: Buffer, payload: string): string {
  return crypto.createHmac('sha256', key).update(payload).digest('base64url').slice(0, 22)
}

/**
 * A client id we signed, so no registry table is needed. It carries the redirect URIs the
 * client registered, so an authorization request can only use one of those.
 */
export function issueClientId(redirectUris: string[]): string | null {
  const key = keyFor('client')
  if (!key) return null
  const payload = Buffer.from(JSON.stringify({ n: crypto.randomBytes(9).toString('base64url'), r: redirectUris })).toString('base64url')
  return `vc_${payload}.${clientSignature(key, payload)}`
}

/** The redirect URIs a client id we signed was registered with, or null if we didn't sign it */
export function clientRedirectUris(value: unknown): string[] | null {
  if (typeof value !== 'string' || !CLIENT_ID_FORMAT.test(value)) return null
  const key = keyFor('client')
  if (!key) return null
  const [payload, signature] = value.slice(3).split('.')
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(clientSignature(key, payload)))) return null
  try {
    const { r } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { r?: unknown }
    return Array.isArray(r) && r.every(uri => typeof uri === 'string') ? r : null
  } catch {
    return null
  }
}

export function isValidClientId(value: unknown): value is string {
  return clientRedirectUris(value) !== null
}

// --- Signed codes and tokens -----------------------------------------------------------------

interface Claims {
  sub: string // owner user id
  ver: number // MCP token version at issue time
  client_id: string
  redirect_uri?: string
  code_challenge?: string
}

async function sign(use: TokenUse, claims: Claims, urls: OAuthUrls, ttlSeconds: number): Promise<string> {
  const key = keyFor('jwt')
  if (!key) throw new Error('MCP_TOKEN_SECRET is not configured')
  return new SignJWT({ ...claims, use })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(urls.origin)
    .setAudience(use === 'access' ? urls.resource : urls.origin)
    .setSubject(claims.sub)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key)
}

interface Verified extends Claims { jti: string; exp: number }

async function verify(use: TokenUse, token: string, urls: OAuthUrls): Promise<Verified | null> {
  const key = keyFor('jwt')
  if (!key || token.split('.').length !== 3) return null
  let payload
  try {
    ({ payload } = await jwtVerify(token, key, {
      issuer: urls.origin,
      audience: use === 'access' ? urls.resource : urls.origin,
      algorithms: ['HS256'],
    }))
  } catch {
    return null // bad signature, expired, or wrong issuer or audience
  }
  if (payload.use !== use || typeof payload.sub !== 'string' || typeof payload.ver !== 'number'
    || typeof payload.client_id !== 'string' || typeof payload.jti !== 'string' || typeof payload.exp !== 'number') return null
  // A regenerated MCP token revokes every code and token issued before it. A database error here
  // is thrown, not treated as a bad token, so callers answer "server error" and Claude retries.
  if ((await getTokenState(payload.sub)).version !== payload.ver) return null
  return payload as unknown as Verified
}

/**
 * Codes and used refresh tokens are single-use when Redis is configured. Without it they still
 * expire quickly, and PKCE stops anyone who sees a code from redeeming it. A Redis error is
 * thrown, so no token is issued while the check can't run.
 */
async function claimOnce(jti: string, exp: number): Promise<boolean> {
  if (!redis) return true
  const ttl = Math.max(1, exp - Math.floor(Date.now() / 1000))
  return (await redis.set(`mcp_oauth_used:${jti}`, '1', { nx: true, ex: ttl })) === 'OK'
}

export function issueCode(claims: Required<Pick<Claims, 'sub' | 'ver' | 'client_id' | 'redirect_uri' | 'code_challenge'>>, urls: OAuthUrls) {
  return sign('code', claims, urls, CODE_TTL_SECONDS)
}

export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false
  const computed = crypto.createHash('sha256').update(verifier).digest('base64url')
  return computed.length === challenge.length && crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(challenge))
}

export interface TokenResponse {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  refresh_token: string
  scope: string
}

async function tokensFor(sub: string, ver: number, clientId: string, urls: OAuthUrls): Promise<TokenResponse> {
  return {
    access_token: await sign('access', { sub, ver, client_id: clientId }, urls, ACCESS_TTL_SECONDS),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token: await sign('refresh', { sub, ver, client_id: clientId }, urls, REFRESH_TTL_SECONDS),
    scope: SCOPE,
  }
}

export type GrantResult = { ok: true; tokens: TokenResponse } | { ok: false; error: string; description: string }

const invalidGrant = (description: string): GrantResult => ({ ok: false, error: 'invalid_grant', description })

export async function exchangeCode(params: { code: string; verifier: string; redirectUri: string; clientId: string }, urls: OAuthUrls): Promise<GrantResult> {
  const claims = await verify('code', params.code, urls)
  if (!claims || !claims.code_challenge) return invalidGrant('The code is invalid or expired')
  if (claims.client_id !== params.clientId) return invalidGrant('The code was issued to another client')
  if (claims.redirect_uri !== params.redirectUri) return invalidGrant('redirect_uri does not match')
  if (!pkceMatches(params.verifier, claims.code_challenge)) return invalidGrant('code_verifier does not match')
  if (!(await claimOnce(claims.jti, claims.exp))) return invalidGrant('The code was already used')
  return { ok: true, tokens: await tokensFor(claims.sub, claims.ver, claims.client_id, urls) }
}

export async function refresh(params: { refreshToken: string; clientId: string }, urls: OAuthUrls): Promise<GrantResult> {
  const claims = await verify('refresh', params.refreshToken, urls)
  if (!claims) return invalidGrant('The refresh token is invalid or expired')
  if (claims.client_id !== params.clientId) return invalidGrant('The refresh token was issued to another client')
  // Refresh tokens rotate: each one is good for one refresh
  if (!(await claimOnce(claims.jti, claims.exp))) return invalidGrant('The refresh token was already used')
  return { ok: true, tokens: await tokensFor(claims.sub, claims.ver, claims.client_id, urls) }
}

/** The owner id for a valid OAuth access token, or null */
export async function verifyAccessToken(token: string, urls: OAuthUrls): Promise<string | null> {
  const claims = await verify('access', token, urls)
  return claims?.sub ?? null
}

/** The owner for "Authorization: Bearer <token>", where the token is the static MCP token or an OAuth access token */
export async function authenticateMcpRequest(authorization: string | null, urls: OAuthUrls): Promise<Owner | null> {
  const presented = authorization?.match(/^Bearer +(\S+)$/i)?.[1]
  if (!presented) return null
  if (presented.startsWith('vivk_mcp_')) return authenticateMcp(authorization)
  if (presented.length > 4096 || !isOAuthConfigured()) return null

  const sub = await verifyAccessToken(presented, urls)
  if (!sub) return null
  const owner = await getOwner()
  return owner && owner.id === sub ? owner : null
}

// --- Authorization requests ------------------------------------------------------------------

export interface AuthorizeRequest {
  clientId: string
  redirectUri: string
  codeChallenge: string
  state: string | null
}

export type AuthorizeParse =
  | { ok: true; request: AuthorizeRequest }
  // No safe redirect target: show the error instead of redirecting
  | { ok: false; redirect: false; description: string }
  | { ok: false; redirect: true; redirectUri: string; state: string | null; error: string; description: string }

type Params = { get(name: string): string | null }

export function parseAuthorizeRequest(params: Params, urls: OAuthUrls): AuthorizeParse {
  const clientId = params.get('client_id')
  const redirectUri = params.get('redirect_uri')
  const registered = clientRedirectUris(clientId)
  if (!registered || !clientId) return { ok: false, redirect: false, description: 'Unknown client. Add the connector again in Claude.' }
  if (!isAllowedRedirectUri(redirectUri) || !registered.includes(redirectUri)) {
    return { ok: false, redirect: false, description: 'This redirect address is not allowed.' }
  }

  const state = params.get('state')
  const fail = (error: string, description: string): AuthorizeParse => ({ ok: false, redirect: true, redirectUri, state, error, description })
  if (params.get('response_type') !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported')
  const codeChallenge = params.get('code_challenge')
  if (params.get('code_challenge_method') !== 'S256' || !codeChallenge || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) {
    return fail('invalid_request', 'PKCE with S256 is required')
  }
  const resource = params.get('resource')
  if (resource && resource !== urls.resource) return fail('invalid_target', 'Unknown resource')
  if (state && state.length > 1024) return fail('invalid_request', 'state is too long')

  return { ok: true, request: { clientId, redirectUri, codeChallenge, state } }
}

export function redirectWith(redirectUri: string, values: Record<string, string | null>): string {
  const url = new URL(redirectUri)
  for (const [key, value] of Object.entries(values)) if (value !== null) url.searchParams.set(key, value)
  return url.toString()
}
