import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseJsonBody } from '@/lib/api/body'

import { isResetTokenValid, resetPasswordAction } from '@/lib/actions/auth/reset-password'

/** Lets /reset-password turn away a spent or expired link as soon as it opens. */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get('token')
  const valid = token ? await isResetTokenValid(token) : false
  return NextResponse.json({ valid })
}

export async function POST(request: Request) {
  const parsed = await parseJsonBody(
    request,
    z.object({ token: z.string().min(1).max(512), password: z.string().min(1).max(1024) }),
    { message: 'Token and password are required.' },
  )
  if (!parsed.ok) return parsed.response
  const { token, password } = parsed.data

  const result = await resetPasswordAction({ token, password, requestHeaders: request.headers })
  if (!result.success) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }

  return NextResponse.json({ ok: true })
}
