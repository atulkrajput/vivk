/** @jest-environment node */
// Tracking IDs saved in Admin -> Tracking Codes are validated before the root layout inlines them,
// and the site keeps a GA4 tag when nothing (or nothing usable) is saved.
import {
  FALLBACK_GA_ID,
  getSiteUrl,
  normalizeTrackingSettings,
  parseGaMeasurementId,
  parseGoogleVerification,
  parseGtmContainerId,
  resolveTracking,
  type TrackingCode,
} from '../seo'

const entry = (type: TrackingCode['type'], code: string, enabled = true): TrackingCode => ({
  id: type, name: type, type, code, enabled, placement: 'head',
})

describe('tracking ID parsing', () => {
  it('accepts bare IDs and pasted snippets', () => {
    expect(parseGaMeasurementId('g-abc123def4')).toBe('G-ABC123DEF4')
    expect(parseGaMeasurementId('<script async src="https://www.googletagmanager.com/gtag/js?id=G-HLL0TPB32L"></script>')).toBe('G-HLL0TPB32L')
    expect(parseGtmContainerId(" 'dataLayer','GTM-AB12CD3');")).toBe('GTM-AB12CD3')
  })

  it('rejects anything that is not an ID', () => {
    expect(parseGaMeasurementId('UA-12345-1')).toBeNull()
    expect(parseGaMeasurementId('GTM-AB12CD3')).toBeNull()
    expect(parseGaMeasurementId("G-ABCD');alert(1)//")).toBe('G-ABCD')
    expect(parseGtmContainerId('G-ABC123DEF4')).toBeNull()
    expect(parseGtmContainerId('')).toBeNull()
  })

  it('reads the Search Console token from the tag, the value or the DNS form', () => {
    const token = 'AbCdEfGhIjKlMnOp_123-xyz'
    expect(parseGoogleVerification(`<meta name="google-site-verification" content="${token}" />`)).toBe(token)
    expect(parseGoogleVerification(token)).toBe(token)
    expect(parseGoogleVerification(`google-site-verification=${token}`)).toBe(token)
    expect(parseGoogleVerification('"><script>alert(1)</script>')).toBeNull()
    expect(parseGoogleVerification('short')).toBeNull()
  })
})

describe('resolveTracking', () => {
  const env = process.env

  beforeEach(() => {
    process.env = { ...env }
    delete process.env.NEXT_PUBLIC_GA_ID
  })
  afterAll(() => {
    process.env = env
  })

  it('keeps the default GA4 tag when nothing is saved', () => {
    expect(resolveTracking(null)).toEqual({ gaId: FALLBACK_GA_ID, gtmId: null, googleVerification: null })
    process.env.NEXT_PUBLIC_GA_ID = 'G-ENVID12345'
    expect(resolveTracking(null).gaId).toBe('G-ENVID12345')
  })

  it('uses the saved GA4 ID, and the default when the field is empty', () => {
    expect(resolveTracking({ codes: [entry('ga', 'G-SAVED12345')], googleSiteVerification: '' }).gaId).toBe('G-SAVED12345')
    expect(resolveTracking({ codes: [entry('ga', '')], googleSiteVerification: '' }).gaId).toBe(FALLBACK_GA_ID)
  })

  it('turns GA4 off when its entry is disabled', () => {
    expect(resolveTracking({ codes: [entry('ga', 'G-SAVED12345', false)], googleSiteVerification: '' }).gaId).toBeNull()
  })

  it('does not add the default GA4 tag on top of GTM', () => {
    const result = resolveTracking({ codes: [entry('ga', ''), entry('gtm', 'GTM-AB12CD3')], googleSiteVerification: '' })
    expect(result).toEqual({ gaId: null, gtmId: 'GTM-AB12CD3', googleVerification: null })
  })

  it('follows the admin when both GA4 and GTM are filled in', () => {
    const result = resolveTracking({ codes: [entry('ga', 'G-SAVED12345'), entry('gtm', 'GTM-AB12CD3')], googleSiteVerification: '' })
    expect(result.gaId).toBe('G-SAVED12345')
    expect(result.gtmId).toBe('GTM-AB12CD3')
  })

  it('ignores a disabled GTM entry and passes the verification token through', () => {
    const result = resolveTracking({
      codes: [entry('ga', ''), entry('gtm', 'GTM-AB12CD3', false)],
      googleSiteVerification: 'AbCdEfGhIjKlMnOp_123-xyz',
    })
    expect(result).toEqual({ gaId: FALLBACK_GA_ID, gtmId: null, googleVerification: 'AbCdEfGhIjKlMnOp_123-xyz' })
  })
})

describe('normalizeTrackingSettings', () => {
  it('drops malformed entries from stored JSON', () => {
    const result = normalizeTrackingSettings({ codes: [entry('ga', 'G-SAVED12345'), { id: 'x', type: 'bogus' }, null], googleSiteVerification: 42 })
    expect(result).toEqual({ codes: [entry('ga', 'G-SAVED12345')], googleSiteVerification: '' })
    expect(normalizeTrackingSettings(null)).toEqual({ codes: [], googleSiteVerification: '' })
  })
})

describe('getSiteUrl', () => {
  const env = process.env
  afterEach(() => {
    process.env = env
  })

  it('defaults to https://www.vivk.in and strips paths from the env var', () => {
    process.env = { ...env }
    delete process.env.NEXT_PUBLIC_SITE_URL
    expect(getSiteUrl()).toBe('https://www.vivk.in')
    process.env = { ...env, NEXT_PUBLIC_SITE_URL: 'https://staging.vivk.in/' }
    expect(getSiteUrl()).toBe('https://staging.vivk.in')
    process.env = { ...env, NEXT_PUBLIC_SITE_URL: 'not a url' }
    expect(getSiteUrl()).toBe('https://www.vivk.in')
  })
})
