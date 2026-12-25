import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import { z } from 'zod'
import { getAdminSession } from '@/lib/admin'
import {
  ensureSiteSettingsTable,
  readTrackingSettings,
  writeTrackingSettings,
  TRACKING_CACHE_TAG,
} from '@/lib/site-settings'
import {
  parseGaMeasurementId,
  parseGoogleVerification,
  parseGtmContainerId,
  type TrackingCode,
} from '@/lib/seo'

// Tracking codes and the Search Console token are stored in the site_settings table
// (src/lib/site-settings.ts) and rendered by the root layout.

const codeSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  type: z.enum(['ga', 'fb_pixel', 'gtm', 'custom']),
  code: z.string().max(20000),
  enabled: z.boolean(),
  placement: z.enum(['head', 'body']),
})

const bodySchema = z.object({
  codes: z.array(codeSchema).max(50),
  googleSiteVerification: z.string().max(500).optional().default(''),
})

export async function GET(request: NextRequest) {
  try {
    const session = await getAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 })
    }

    await ensureSiteSettingsTable()
    const settings = await readTrackingSettings()
    return NextResponse.json(settings ?? { codes: [], googleSiteVerification: '' })
  } catch (error) {
    console.error('Admin tracking GET error:', error)
    return NextResponse.json({ error: 'Failed to load tracking codes' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getAdminSession()
    if (!session) {
      return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 })
    }

    const parsed = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid tracking settings' }, { status: 400 })
    }

    // GA4 and GTM are stored as validated IDs only, so a pasted snippet never reaches the page
    const codes: TrackingCode[] = []
    for (const code of parsed.data.codes) {
      const value = code.code.trim()
      if (code.type === 'ga' && value) {
        const id = parseGaMeasurementId(value)
        if (!id) {
          return NextResponse.json(
            { error: `${code.name}: enter a GA4 Measurement ID like G-XXXXXXXXXX` },
            { status: 400 }
          )
        }
        codes.push({ ...code, code: id })
      } else if (code.type === 'gtm' && value) {
        const id = parseGtmContainerId(value)
        if (!id) {
          return NextResponse.json(
            { error: `${code.name}: enter a GTM Container ID like GTM-XXXXXXX` },
            { status: 400 }
          )
        }
        codes.push({ ...code, code: id })
      } else {
        codes.push({ ...code, code: code.type === 'ga' || code.type === 'gtm' ? '' : code.code })
      }
    }

    const verificationInput = parsed.data.googleSiteVerification.trim()
    const googleSiteVerification = verificationInput ? parseGoogleVerification(verificationInput) : ''
    if (googleSiteVerification === null) {
      return NextResponse.json(
        { error: 'Search Console: paste the HTML tag or the content="..." value from Search Console' },
        { status: 400 }
      )
    }

    await ensureSiteSettingsTable()
    await writeTrackingSettings({ codes, googleSiteVerification })

    // Show the new codes on the public site without waiting for the cache to expire
    revalidateTag(TRACKING_CACHE_TAG)
    revalidatePath('/', 'layout')

    return NextResponse.json({ success: true, message: 'Tracking codes saved', codes, googleSiteVerification })
  } catch (error) {
    console.error('Admin tracking POST error:', error)
    return NextResponse.json({ error: 'Failed to save tracking codes' }, { status: 500 })
  }
}
