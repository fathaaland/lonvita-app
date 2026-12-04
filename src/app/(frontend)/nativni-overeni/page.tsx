import type { Metadata } from 'next'
import { Suspense } from 'react'

import { NativeTurnstileChallenge } from './NativeTurnstileChallenge'

/**
 * The Turnstile step for the native apps. A phone cannot run Cloudflare's widget inside the app
 * (there is no WebView in the flow and the SDK is web-only), so the app opens this page in the
 * system browser and waits for a redirect back to `lonvita://auth/turnstile?token=…`. The token is
 * still minted by Cloudflare and verified by `/api/auth/register` / Payload's login with the same
 * secret — this page only gives the user a place to solve the challenge.
 */
export const metadata: Metadata = {
  title: 'Ověření aplikace',
  robots: { index: false, follow: false },
}

export default function NativeVerificationPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F8EFE7] px-6 py-12">
      <div className="w-full max-w-sm rounded-2xl border border-[#E6DCD2] bg-white p-6 text-center shadow-sm">
        <h1 className="text-xl font-bold text-[#2F2F2F]">Ověření aplikace</h1>
        <p className="mt-2 text-sm leading-6 text-[#6B6560]">
          Potvrzujeme, že požadavek neposílá robot. Po ověření se vraťte do aplikace Lonvita.
        </p>
        <Suspense fallback={<p className="mt-6 text-sm text-[#6B6560]">Načítám ověření…</p>}>
          <NativeTurnstileChallenge />
        </Suspense>
      </div>
    </main>
  )
}
