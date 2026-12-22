import crypto from 'crypto'
import { rawQuery } from '@/lib/db'
import { getOwner, type Owner } from '@/lib/admin-area/owner'

// The bearer token is HMAC(MCP_TOKEN_SECRET, owner id + version). The secret lives only in the
// environment and the version in mcp_token_state, so nothing in the DB can be used to connect,
// and raising the version revokes the old token at once.

const PREFIX = 'vivk_mcp_'
const TOKEN_FORMAT = /^vivk_mcp_[A-Za-z0-9_-]{43}$/

export function getMcpSecret(): string | null {
  const secret = process.env.MCP_TOKEN_SECRET?.trim()
  if (!secret || secret.length < 32) return null
  if ([process.env.NEXTAUTH_SECRET, process.env.ADMIN_SESSION_SECRET].some(other => other?.trim() === secret)) return null
  return secret
}

export function isMcpConfigured(): boolean {
  return getMcpSecret() !== null
}

export function deriveToken(secret: string, userId: string, version: number): string {
  return PREFIX + crypto.createHmac('sha256', secret).update(`vivk-mcp:${userId}:${version}`).digest('base64url')
}

export async function getTokenState(userId: string): Promise<{ version: number; rotatedAt: Date | null }> {
  const [row] = await rawQuery<{ version: number; rotated_at: Date }>(
    'SELECT version, rotated_at FROM mcp_token_state WHERE user_id = ?', [userId]
  )
  return row ? { version: Number(row.version), rotatedAt: row.rotated_at } : { version: 1, rotatedAt: null }
}

export async function getCurrentToken(userId: string): Promise<string | null> {
  const secret = getMcpSecret()
  return secret ? deriveToken(secret, userId, (await getTokenState(userId)).version) : null
}

export async function regenerateToken(userId: string): Promise<string | null> {
  if (!isMcpConfigured()) return null
  // No row means version 1 is in use, so the first regeneration creates version 2
  await rawQuery(
    `INSERT INTO mcp_token_state (user_id, version, rotated_at) VALUES (?, 2, NOW())
     ON DUPLICATE KEY UPDATE version = version + 1, rotated_at = NOW()`,
    [userId]
  )
  return getCurrentToken(userId)
}

/** The owner for a valid "Authorization: Bearer <token>" header, or null */
export async function authenticateMcp(authorization: string | null): Promise<Owner | null> {
  const presented = authorization?.match(/^Bearer +(\S+)$/i)?.[1]
  // Checked before touching the DB, so junk requests cost nothing
  if (!presented || !TOKEN_FORMAT.test(presented) || !isMcpConfigured()) return null

  const owner = await getOwner()
  if (!owner) return null
  const expected = await getCurrentToken(owner.id)
  if (!expected) return null
  return crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(expected)) ? owner : null
}
