import { NextResponse } from 'next/server'

/**
 * Apple App Site Association — what lets iOS trust the app for passkeys (webcredentials) and open
 * the app from a https://app.lonvita.cz/akce/… link (applinks). Apple fetches it over HTTPS with no
 * redirects, which is why it is a Route Handler rather than a file behind any middleware.
 *
 * Requires APPLE_TEAM_ID (Apple Developer → Membership) and IOS_BUNDLE_ID (default cz.lonvita.app).
 * Until they are set the endpoint answers 404 — App Store review and passkey setup need the real file.
 */
export async function GET() {
  const teamId = process.env.APPLE_TEAM_ID?.trim()
  const bundleId = process.env.IOS_BUNDLE_ID?.trim() || 'cz.lonvita.app'

  if (!teamId) {
    return NextResponse.json(
      { error: 'APPLE_TEAM_ID is not configured — the app cannot be associated with this domain yet.' },
      { status: 404 },
    )
  }

  return NextResponse.json(
    {
      applinks: {
        details: [
          {
            appIDs: [`${teamId}.${bundleId}`],
            components: [
              { '/': '/akce/*', comment: 'Detail akce' },
              { '/': '/oznameni/*', comment: 'Oznámení' },
            ],
          },
        ],
      },
      webcredentials: {
        apps: [`${teamId}.${bundleId}`],
      },
    },
    {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=3600',
      },
    },
  )
}
