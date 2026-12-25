/**
 * Site URL and tracking-code helpers shared by the root layout, robots.txt, sitemap.xml and the
 * admin tracking API. Pure functions only (no database or Next imports) so they are easy to test.
 *
 * Env:
 *   NEXT_PUBLIC_SITE_URL - canonical origin, defaults to https://www.vivk.in
 *   NEXT_PUBLIC_GA_ID    - GA4 Measurement ID used when nothing is saved in the admin panel
 */

export const DEFAULT_SITE_URL = 'https://www.vivk.in'

// GA4 property used before tracking codes moved to the admin panel; keeps tracking on by default
export const FALLBACK_GA_ID = 'G-HLL0TPB32L'

export type TrackingCodeType = 'ga' | 'fb_pixel' | 'gtm' | 'custom'

export interface TrackingCode {
  id: string
  name: string
  type: TrackingCodeType
  code: string
  enabled: boolean
  placement: 'head' | 'body'
}

export interface TrackingSettings {
  codes: TrackingCode[]
  // Content of Search Console's HTML-tag verification (<meta name="google-site-verification">)
  googleSiteVerification: string
}

// What the public site actually renders
export interface ResolvedTracking {
  gaId: string | null
  gtmId: string | null
  googleVerification: string | null
}

/**
 * Canonical site origin without a trailing slash. Falls back to the default when the env var
 * is missing or is not an http(s) URL.
 */
export function getSiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (raw) {
    try {
      const url = new URL(raw)
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        return url.origin
      }
    } catch {
      // fall through to the default
    }
  }
  return DEFAULT_SITE_URL
}

const GA_ID_PATTERN = /\bG-[A-Z0-9]{4,16}\b/i
const GTM_ID_PATTERN = /\bGTM-[A-Z0-9]{4,12}\b/i
const VERIFICATION_PATTERN = /^[A-Za-z0-9_-]{10,100}$/

/**
 * GA4 Measurement ID (G-XXXXXXXXXX) from a bare ID or a pasted gtag snippet, or null.
 */
export function parseGaMeasurementId(input: string | null | undefined): string | null {
  if (!input) return null
  const match = input.match(GA_ID_PATTERN)
  return match ? match[0].toUpperCase() : null
}

/**
 * GTM container ID (GTM-XXXXXXX) from a bare ID or a pasted GTM snippet, or null.
 */
export function parseGtmContainerId(input: string | null | undefined): string | null {
  if (!input) return null
  const match = input.match(GTM_ID_PATTERN)
  return match ? match[0].toUpperCase() : null
}

/**
 * Search Console verification token from the bare token, the whole
 * <meta name="google-site-verification" content="..."> tag, or the DNS-style
 * "google-site-verification=..." string. Returns null when it does not look like a token.
 */
export function parseGoogleVerification(input: string | null | undefined): string | null {
  if (!input) return null
  let value = input.trim()
  const contentMatch = value.match(/content\s*=\s*["']([^"']*)["']/i)
  if (contentMatch) {
    value = contentMatch[1].trim()
  } else if (/^google-site-verification\s*[=:]/i.test(value)) {
    value = value.replace(/^google-site-verification\s*[=:]\s*/i, '').trim()
  }
  return VERIFICATION_PATTERN.test(value) ? value : null
}

function isTrackingCodeType(value: unknown): value is TrackingCodeType {
  return value === 'ga' || value === 'fb_pixel' || value === 'gtm' || value === 'custom'
}

/**
 * Coerce stored JSON into TrackingSettings, dropping malformed entries.
 */
export function normalizeTrackingSettings(raw: unknown): TrackingSettings {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const codes: TrackingCode[] = Array.isArray(data.codes)
    ? data.codes.flatMap((entry): TrackingCode[] => {
        if (!entry || typeof entry !== 'object') return []
        const c = entry as Record<string, unknown>
        if (typeof c.id !== 'string' || !isTrackingCodeType(c.type)) return []
        return [{
          id: c.id,
          name: typeof c.name === 'string' ? c.name : c.id,
          type: c.type,
          code: typeof c.code === 'string' ? c.code : '',
          enabled: c.enabled === true,
          placement: c.placement === 'body' ? 'body' : 'head',
        }]
      })
    : []
  return {
    codes,
    googleSiteVerification: typeof data.googleSiteVerification === 'string' ? data.googleSiteVerification : '',
  }
}

/**
 * Decide what the site renders from the saved settings.
 *
 * - Nothing saved (or the store could not be read): GA4 with NEXT_PUBLIC_GA_ID or FALLBACK_GA_ID.
 * - GTM is loaded when its entry is enabled and holds a GTM- ID.
 * - GA4 is loaded when its entry is enabled. An empty GA4 field keeps the fallback ID, unless GTM
 *   is on (GA4 is then expected to run inside the GTM container, so it is not loaded twice).
 * - A disabled GA4 entry turns GA4 off.
 */
export function resolveTracking(settings: TrackingSettings | null): ResolvedTracking {
  const fallbackGaId = parseGaMeasurementId(process.env.NEXT_PUBLIC_GA_ID) || FALLBACK_GA_ID

  if (!settings) {
    return { gaId: fallbackGaId, gtmId: null, googleVerification: null }
  }

  const gtm = settings.codes.find(c => c.type === 'gtm')
  const gtmId = gtm?.enabled ? parseGtmContainerId(gtm.code) : null

  const ga = settings.codes.find(c => c.type === 'ga')
  let gaId: string | null
  if (!ga) {
    gaId = gtmId ? null : fallbackGaId
  } else if (!ga.enabled) {
    gaId = null
  } else {
    gaId = parseGaMeasurementId(ga.code) ?? (gtmId ? null : fallbackGaId)
  }

  return {
    gaId,
    gtmId,
    googleVerification: parseGoogleVerification(settings.googleSiteVerification),
  }
}
