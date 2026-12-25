import type { MetadataRoute } from 'next'
import { getSiteUrl } from '@/lib/seo'

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl()
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // Signed-in and admin areas; nothing there is useful in search results
        disallow: [
          '/admin',
          '/api/',
          '/chat',
          '/dashboard',
          '/billing',
          '/invoice/',
          '/reset-password',
          '/maintenance',
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  }
}
