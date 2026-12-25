import type { Metadata } from 'next'
import Script from 'next/script'
import { SessionProvider } from '@/components/providers/SessionProvider'
import { ErrorBoundary } from '@/components/ui/ErrorBoundary'
import { getSiteTracking } from '@/lib/site-settings'
import { getSiteUrl } from '@/lib/seo'
import './globals.css'

// Re-read tracking codes saved in Admin -> Tracking Codes at least this often
// (matches TRACKING_REVALIDATE_SECONDS in src/lib/site-settings.ts; must be a literal here)
export const revalidate = 300

const SITE_TITLE = 'VIVK — AI Workspace for Work, Business & Creativity'
const SITE_DESCRIPTION = 'VIVK is an intelligent AI workspace for writing, research, coding, business automation and everyday productivity.'
// Wide logo (2138x736). A 1200x630 social image would crop better on Facebook / LinkedIn / X.
const SOCIAL_IMAGE = { url: '/vivk_logo.png', width: 2138, height: 736, alt: 'VIVK' }

const baseMetadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  manifest: '/site.webmanifest',
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    siteName: 'VIVK',
    type: 'website',
    images: [SOCIAL_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [SOCIAL_IMAGE.url],
  },
}

export async function generateMetadata(): Promise<Metadata> {
  const { googleVerification } = await getSiteTracking()
  return googleVerification
    ? { ...baseMetadata, verification: { google: googleVerification } }
    : baseMetadata
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // IDs are validated (G-XXXX / GTM-XXXX) before they get here, so they are safe to inline
  const { gaId, gtmId } = await getSiteTracking()

  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {gtmId && (
          <Script id="google-tag-manager" strategy="afterInteractive">
            {`
              (function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
              new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
              j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
              'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
              })(window,document,'script','dataLayer',${JSON.stringify(gtmId)});
            `}
          </Script>
        )}
        {gaId && (
          <>
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`}
              strategy="afterInteractive"
            />
            <Script id="google-analytics" strategy="afterInteractive">
              {`
                window.dataLayer = window.dataLayer || [];
                function gtag(){dataLayer.push(arguments);}
                gtag('js', new Date());
                gtag('config', ${JSON.stringify(gaId)});
              `}
            </Script>
          </>
        )}
      </head>
      <body className="font-sans antialiased">
        {gtmId && (
          <noscript>
            <iframe
              src={`https://www.googletagmanager.com/ns.html?id=${gtmId}`}
              height="0"
              width="0"
              style={{ display: 'none', visibility: 'hidden' }}
            />
          </noscript>
        )}
        <ErrorBoundary>
          <SessionProvider>
            {children}
          </SessionProvider>
        </ErrorBoundary>
      </body>
    </html>
  )
}
