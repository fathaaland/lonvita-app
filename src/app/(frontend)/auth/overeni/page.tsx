'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'

import { SecondFactorForm } from '@/components/auth/SecondFactorForm'
import { getSafeRedirectPath } from '@/lib/auth/redirect'

/** The second step after a Google sign-in — the challenge is in the cookie the callback set. */
function SecondFactor() {
  const searchParams = useSearchParams()
  return <SecondFactorForm next={getSafeRedirectPath(searchParams.get('next'), '/superadmin')} />
}

export default function SecondFactorPage() {
  return (
    <div className="w-full px-4 py-10 lg:px-0">
      <Suspense fallback={null}>
        <SecondFactor />
      </Suspense>
    </div>
  )
}
