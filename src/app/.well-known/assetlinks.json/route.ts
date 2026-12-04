import { NextResponse } from 'next/server'

/**
 * Digital Asset Links — Android's half of the trust for passkeys and App Links. `get_login_creds`
 * is what Credential Manager checks before it offers a passkey for this domain.
 *
 * ANDROID_SHA256_CERT_FINGERPRINTS is a comma-separated list: the local upload key AND the Play App
 * Signing certificate (Play Console → App integrity). One per line/entry is fine; the format is
 * `AA:BB:…` (uppercase, colon-separated).
 */
export async function GET() {
  const packageName = process.env.ANDROID_PACKAGE_NAME?.trim() || 'cz.lonvita.app'
  const fingerprints = (process.env.ANDROID_SHA256_CERT_FINGERPRINTS ?? '')
    .split(',')
    .map((fingerprint) => fingerprint.trim().toUpperCase())
    .filter(Boolean)

  if (fingerprints.length === 0) {
    return NextResponse.json(
      {
        error:
          'ANDROID_SHA256_CERT_FINGERPRINTS is not configured — Android cannot verify the app for this domain yet.',
      },
      { status: 404 },
    )
  }

  return NextResponse.json(
    [
      {
        relation: [
          'delegate_permission/common.handle_all_urls',
          'delegate_permission/common.get_login_creds',
        ],
        target: {
          namespace: 'android_app',
          package_name: packageName,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ],
    {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=3600',
      },
    },
  )
}
