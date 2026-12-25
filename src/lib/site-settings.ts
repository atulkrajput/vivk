import { unstable_cache } from 'next/cache'
import { rawQuery } from '@/lib/db'
import {
  normalizeTrackingSettings,
  resolveTracking,
  type ResolvedTracking,
  type TrackingSettings,
} from '@/lib/seo'

/**
 * Site-wide settings kept in the site_settings table (sql/006_site_settings.sql), one JSON value
 * per key. Tracking codes and the Search Console token live under the "tracking" key.
 */

const TRACKING_KEY = 'tracking'
export const TRACKING_CACHE_TAG = 'site-tracking'

// The public site never waits longer than this for the settings store
const PUBLIC_READ_TIMEOUT_MS = 1500
// How often the public site re-reads the settings (an admin save refreshes it at once)
export const TRACKING_REVALIDATE_SECONDS = 300

let tableReady: Promise<void> | null = null

/**
 * Create site_settings if it is missing (same as sql/006_site_settings.sql). Called from the
 * admin API only, so a public page view never runs DDL.
 */
export function ensureSiteSettingsTable(): Promise<void> {
  if (!tableReady) {
    tableReady = rawQuery(`
      CREATE TABLE IF NOT EXISTS site_settings (
        setting_key VARCHAR(100) NOT NULL PRIMARY KEY,
        setting_value MEDIUMTEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB
    `).then(() => undefined).catch((error) => {
      tableReady = null
      throw error
    })
  }
  return tableReady
}

/**
 * Saved tracking settings, or null when nothing has been saved yet.
 */
export async function readTrackingSettings(): Promise<TrackingSettings | null> {
  const rows = await rawQuery<{ setting_value: unknown }>(
    'SELECT setting_value FROM site_settings WHERE setting_key = ? LIMIT 1',
    [TRACKING_KEY]
  )
  if (!rows[0]) return null
  const value = rows[0].setting_value
  return normalizeTrackingSettings(typeof value === 'string' ? JSON.parse(value) : value)
}

export async function writeTrackingSettings(settings: TrackingSettings): Promise<void> {
  await rawQuery(
    `INSERT INTO site_settings (setting_key, setting_value) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [TRACKING_KEY, JSON.stringify(settings)]
  )
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

const getCachedSiteTracking = unstable_cache(
  async (): Promise<ResolvedTracking> => {
    let settings: TrackingSettings | null = null
    try {
      settings = await withTimeout(readTrackingSettings(), PUBLIC_READ_TIMEOUT_MS)
    } catch (error) {
      // Store unreachable or table missing: keep the default GA4 tag rather than dropping tracking
      console.error('Site tracking settings unavailable, using defaults:', (error as Error).message)
    }
    return resolveTracking(settings)
  },
  ['site-tracking-v1'],
  { revalidate: TRACKING_REVALIDATE_SECONDS, tags: [TRACKING_CACHE_TAG] }
)

/**
 * Tracking IDs for the public site. Cached, bounded by a short timeout, never throws.
 */
export async function getSiteTracking(): Promise<ResolvedTracking> {
  try {
    return await getCachedSiteTracking()
  } catch (error) {
    console.error('Site tracking cache error, using defaults:', (error as Error).message)
    return resolveTracking(null)
  }
}
