import { withPayload } from '@payloadcms/next/withPayload'
import { withSentryConfig } from '@sentry/nextjs/config'
import { readFileSync } from 'fs'
import type { NextConfig } from 'next'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(__filename)
// package.json is the one place the version lives; release-please raises it (.github/workflows/release.yml).
const { version } = JSON.parse(readFileSync(path.join(dirname, 'package.json'), 'utf8')) as { version: string }

/**
 * Enforced. Next.js and the Payload admin inject inline scripts and styles, so 'unsafe-inline' stays
 * (nonces would make every page dynamic, no CDN cache); what the policy still stops is script, frames,
 * forms and plugins from anywhere else, <base> hijacking and being framed. 'unsafe-eval' only in
 * development (React's dev tooling) — a production build needs none. Map tiles come from
 * NEXT_PUBLIC_MAP_TILE_URL's host when set, else OpenStreetMap; Turnstile from challenges.cloudflare.com;
 * media through Payload (same origin), Sentry through its tunnel (/monitoring).
 */
const tileOrigin = (() => {
  try {
    return new URL((process.env.NEXT_PUBLIC_MAP_TILE_URL ?? '').replace(/\{[a-z]\}/g, 'a')).origin
  } catch {
    return 'https://*.tile.openstreetmap.org https://tile.openstreetmap.org'
  }
})()
/** Violation reports go to Sentry's security endpoint (derived from the public DSN) — what the policy
 * blocked shows up there. Unset DSN = no reporting. */
const cspReportUri = (() => {
  const match = /^https:\/\/([^@]+)@([^/]+)\/(\d+)$/.exec(process.env.NEXT_PUBLIC_SENTRY_DSN?.trim() ?? '')
  if (!match) return null
  const [, key, host, project] = match
  const environment = process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development'
  return `https://${host}/api/${project}/security/?sentry_key=${key}&sentry_environment=${environment}`
})()

/** The media CDN (MEDIA_PUBLIC_URL, lib/s3/client) — photos load from there once it is set. */
const mediaOrigin = (() => {
  try {
    return process.env.MEDIA_PUBLIC_URL?.trim() ? new URL(process.env.MEDIA_PUBLIC_URL.trim()).origin : ''
  } catch {
    return ''
  }
})()

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"} https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${tileOrigin}${mediaOrigin ? ` ${mediaOrigin}` : ''}`,
  "font-src 'self' data:",
  "connect-src 'self' https://challenges.cloudflare.com",
  // Turnstile, and the Google Maps embed on an event's detail (EventDetail.tsx).
  'frame-src https://challenges.cloudflare.com https://www.google.com',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "object-src 'none'",
  ...(cspReportUri ? [`report-uri ${cspReportUri}`] : []),
].join('; ')

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()' },
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  ...(process.env.NODE_ENV === 'production'
    ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }]
    : []),
]

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_VERSION: version },
  // The proxy (src/proxy.ts) skips /admin and static paths, so the headers every response needs
  // — the Payload admin's included — are set here instead.
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]
  },
  // No "X-Powered-By: Next.js" — it tells an attacker which framework's advisories to try first.
  poweredByHeader: false,
  experimental: {
    // The proxy (src/proxy.ts) buffers request bodies and truncates anything over its 10 MB
    // default, which broke photo uploads mid-stream ("Unexpected end of form"). Photos are also
    // downscaled client-side (src/lib/image.ts); this is headroom for anything that isn't.
    proxyClientMaxBodySize: '25mb',
  },
  // The event share images read these from disk at runtime (src/lib/share/eventShareImage.tsx) —
  // no import for the tracer to follow, so the deployment has to be told to keep them.
  outputFileTracingIncludes: {
    '/api/events/[id]/share-image': ['./src/lib/exports/fonts/NotoSans-*.ttf', './src/assets/lonvita-symbol.png'],
  },
  images: {
    localPatterns: [
      {
        pathname: '/api/media/file/**',
      },
    ],
  },
  webpack: (webpackConfig) => {
    webpackConfig.resolve.extensionAlias = {
      '.cjs': ['.cts', '.cjs'],
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    }

    return webpackConfig
  },
  turbopack: {
    root: path.resolve(dirname),
  },
}

export default withSentryConfig(withPayload(nextConfig, { devBundleServerPackages: false }), {
  org: 'dobrovolny',
  project: 'lonvita-app',
  sentryUrl: 'https://de.sentry.io',
  // Source maps are uploaded only when the build has a token (Vercel); local builds skip it.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  widenClientFileUpload: true,
  // Browser events go through our own origin so ad blockers don't drop them.
  tunnelRoute: '/monitoring',
  silent: !process.env.CI,
})
