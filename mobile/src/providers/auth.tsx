import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'

import { api, setApiToken, setUnauthorizedHandler } from '@/lib/api'
import { createPasskey, getPasskey, passkeysSupported } from '@/lib/passkeys'
import {
  loadMunicipalityIdsOpenToOrganizers,
  loadRoleMunicipalityIds,
  loadVolunteerAccessMunicipalityIds,
} from '@/lib/roles'
import { loadPushToken, clearSession, loadSession, saveSession, type StoredSession } from '@/lib/storage'
import { unregisterPushToken } from '@/lib/push'
import type { Gender, PasskeyRow, ProfileRow, SessionUser } from '@/types'

type RawUser = { id: number | string; email: string; role?: string | null }
type LoginResponse = { token?: string; exp?: number; user: RawUser }
type RawProfile = {
  id: number
  fullName: string
  avatar?: { url?: string | null; sizes?: { avatar?: { url?: string | null } } } | number | null
  phone?: string | null
  municipality?: number | { id: number } | null
  onboardingCompleted?: boolean
  dateOfBirth?: string | null
  gender?: Gender | null
  interests?: (number | { id: number })[] | null
  isVolunteer?: boolean
  notifyEmail?: boolean | null
  emailMuted?: string[] | null
  notifySms?: boolean | null
}

const TOKEN_REFRESH_MARGIN_MS = 10 * 60 * 1000

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn'

type RegisterInput = {
  email: string
  password: string
  fullName: string
  municipalityId: string | null
  marketingConsent: boolean
  /** Cloudflare Turnstile token, when the server has the check enabled. */
  turnstileToken?: string
}

type AuthContextValue = {
  status: AuthStatus
  session: StoredSession | null
  user: SessionUser | null
  profile: ProfileRow | null
  roles: string[]
  isSuperAdmin: boolean
  isAdmin: boolean
  isOrganizer: boolean
  administeredMunicipalityIds: string[]
  organizerMunicipalityIds: string[]
  creatableMunicipalityIds: string[]
  volunteerPoolMunicipalityIds: string[]
  emailVerificationNeeded: boolean
  passkeysAvailable: boolean
  signInWithPassword: (email: string, password: string, turnstileToken?: string) => Promise<void>
  signInWithPasskey: () => Promise<'ok' | 'cancelled'>
  register: (input: RegisterInput) => Promise<void>
  signOut: () => Promise<void>
  refreshAccount: () => Promise<void>
  verifyEmailCode: (code: string) => Promise<void>
  resendEmailCode: () => Promise<void>
  listPasskeys: () => Promise<PasskeyRow[]>
  addPasskey: (deviceLabel: string) => Promise<boolean>
  removePasskey: (id: string) => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

const toSessionUser = (user: RawUser): SessionUser => ({
  id: String(user.id),
  email: user.email,
  role: user.role ?? 'user',
})

const mapProfile = (profile: RawProfile): ProfileRow => {
  const avatar =
    profile.avatar && typeof profile.avatar === 'object'
      ? (profile.avatar.sizes?.avatar?.url ?? profile.avatar.url ?? null)
      : null
  const municipality =
    profile.municipality && typeof profile.municipality === 'object'
      ? String(profile.municipality.id)
      : profile.municipality
        ? String(profile.municipality)
        : null

  return {
    id: String(profile.id),
    full_name: profile.fullName,
    avatar_url: avatar,
    phone: profile.phone ?? null,
    municipality_id: municipality,
    onboarding_completed: Boolean(profile.onboardingCompleted),
    date_of_birth: profile.dateOfBirth ?? null,
    gender: profile.gender ?? null,
    interests: (profile.interests ?? [])
      .map((interest) => String(typeof interest === 'object' ? interest.id : interest))
      .filter(Boolean),
    is_volunteer: Boolean(profile.isVolunteer),
    notify_email: profile.notifyEmail ?? true,
    email_muted: profile.emailMuted ?? [],
    notify_sms: profile.notifySms === true,
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading')
  const [session, setSession] = useState<StoredSession | null>(null)
  const [profile, setProfile] = useState<ProfileRow | null>(null)
  const [roles, setRoles] = useState<string[]>([])
  const [administeredMunicipalityIds, setAdministeredMunicipalityIds] = useState<string[]>([])
  const [organizerMunicipalityIds, setOrganizerMunicipalityIds] = useState<string[]>([])
  const [creatableMunicipalityIds, setCreatableMunicipalityIds] = useState<string[]>([])
  const [volunteerPoolMunicipalityIds, setVolunteerPoolMunicipalityIds] = useState<string[]>([])
  const [emailVerificationNeeded, setEmailVerificationNeeded] = useState(false)
  const [passkeysAvailable, setPasskeysAvailable] = useState(false)
  const refreshing = useRef(false)

  const fetchAccount = useCallback(async (userId: string): Promise<void> => {
    const [profileResult, rolesResult, verificationResult, administeredIds, organizerIds, poolIds] =
      await Promise.all([
        api
          .get<{ docs: RawProfile[] }>(
            `/profiles?where[user][equals]=${encodeURIComponent(userId)}&limit=1&depth=1`,
          )
          .catch(() => ({ docs: [] })),
        api
          .get<{ docs: { role?: string | null }[] }>(
            `/user-roles?where[user][equals]=${encodeURIComponent(userId)}&limit=20&depth=0`,
          )
          .catch(() => ({ docs: [] })),
        api
          .get<{ needed: boolean }>('/auth/email-verification')
          .catch(() => ({ needed: false })),
        loadRoleMunicipalityIds(userId, 'municipality_admin').catch(() => [] as string[]),
        loadRoleMunicipalityIds(userId, 'organizer').catch(() => [] as string[]),
        loadVolunteerAccessMunicipalityIds(userId).catch(() => [] as string[]),
      ])

    const openIds = await loadMunicipalityIdsOpenToOrganizers(organizerIds).catch(
      () => organizerIds,
    )

    setProfile(profileResult.docs[0] ? mapProfile(profileResult.docs[0]) : null)
    setRoles(rolesResult.docs.map((role) => role.role).filter((role): role is string => Boolean(role)))
    setAdministeredMunicipalityIds(administeredIds)
    setOrganizerMunicipalityIds(organizerIds)
    setCreatableMunicipalityIds([...new Set([...administeredIds, ...openIds])])
    setVolunteerPoolMunicipalityIds([...new Set([...administeredIds, ...poolIds])])
    setEmailVerificationNeeded(Boolean(verificationResult.needed))
  }, [])

  const applySession = useCallback(
    async (next: StoredSession) => {
      setApiToken(next.token)
      setSession(next)
      setStatus('signedIn')
      await saveSession(next)
      await fetchAccount(next.user.id)
    },
    [fetchAccount],
  )

  const clearAuth = useCallback(async () => {
    setApiToken(null)
    setSession(null)
    setProfile(null)
    setRoles([])
    setAdministeredMunicipalityIds([])
    setOrganizerMunicipalityIds([])
    setCreatableMunicipalityIds([])
    setVolunteerPoolMunicipalityIds([])
    setEmailVerificationNeeded(false)
    setStatus('signedOut')
    await clearSession()
  }, [])

  const refreshToken = useCallback(async (): Promise<void> => {
    if (refreshing.current) return
    refreshing.current = true
    try {
      const result = await api.post<{ refreshedToken?: string; token?: string; exp?: number }>(
        '/users/refresh-token',
      )
      const token = result.refreshedToken ?? result.token
      if (!token) return
      setSession((current) => {
        if (!current) return current
        const next: StoredSession = {
          ...current,
          token,
          exp: result.exp ?? Math.floor(Date.now() / 1000) + 7200,
        }
        setApiToken(token)
        void saveSession(next)
        return next
      })
    } catch {
      // A failed refresh isn't a sign-out; the next real request decides.
    } finally {
      refreshing.current = false
    }
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      void clearAuth()
    })
    return () => setUnauthorizedHandler(null)
  }, [clearAuth])

  useEffect(() => {
    void passkeysSupported().then(setPasskeysAvailable)
  }, [])

  // Restore a stored session and prove it still works before showing the app.
  useEffect(() => {
    let active = true
    ;(async () => {
      const stored = await loadSession()
      if (!active) return
      if (!stored) {
        setStatus('signedOut')
        return
      }

      setApiToken(stored.token)
      try {
        const me = await api.get<{ user: RawUser }>('/users/me')
        if (!active) return
        const next: StoredSession = { ...stored, user: toSessionUser(me.user) }
        setSession(next)
        setStatus('signedIn')
        await saveSession(next)
        await fetchAccount(next.user.id)
        if (next.exp * 1000 - Date.now() < TOKEN_REFRESH_MARGIN_MS) await refreshToken()
      } catch {
        if (active) await clearAuth()
      }
    })()
    return () => {
      active = false
    }
  }, [clearAuth, fetchAccount, refreshToken])

  // Keeping a session alive while the app is used: refresh when it comes back to the foreground
  // and the token is close to its two-hour end.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return
      setSession((current) => {
        if (current && current.exp * 1000 - Date.now() < TOKEN_REFRESH_MARGIN_MS) void refreshToken()
        return current
      })
    })
    return () => subscription.remove()
  }, [refreshToken])

  const signInWithPassword = useCallback(
    async (email: string, password: string, turnstileToken?: string) => {
      const result = await api.post<LoginResponse>(
        '/users/login',
        { email, password, ...(turnstileToken ? { turnstileToken } : {}) },
        { auth: false },
      )
      if (!result.token) throw new Error('Přihlášení se nepodařilo. Zkuste to prosím znovu.')
      await applySession({
        token: result.token,
        exp: result.exp ?? Math.floor(Date.now() / 1000) + 7200,
        user: toSessionUser(result.user),
      })
    },
    [applySession],
  )

  const signInWithPasskey = useCallback(async (): Promise<'ok' | 'cancelled'> => {
    const start = await api.post<{ challengeId: string; options: unknown }>(
      '/auth/passkey/login/options',
      undefined,
      { auth: false },
    )
    let credential
    try {
      credential = await getPasskey(start.options)
    } catch {
      throw new Error('Přihlášení obličejem selhalo. Zkuste to znovu nebo použijte heslo.')
    }
    if (!credential) return 'cancelled'

    const result = await api.post<LoginResponse>(
      '/auth/passkey/login/verify',
      { challengeId: start.challengeId, response: credential },
      { auth: false },
    )
    if (!result.token) throw new Error('Přihlášení obličejem se nepodařilo. Zkuste to znovu.')
    await applySession({
      token: result.token,
      exp: result.exp ?? Math.floor(Date.now() / 1000) + 7200,
      user: toSessionUser(result.user),
    })
    return 'ok'
  }, [applySession])

  const register = useCallback(async (input: RegisterInput) => {
    await api.post(
      '/auth/register',
      {
        email: input.email.trim().toLowerCase(),
        password: input.password,
        passwordConfirm: input.password,
        fullName: input.fullName.trim(),
        municipality: input.municipalityId,
        noMunicipality: !input.municipalityId,
        consentAccepted: true,
        ageConfirmed: true,
        marketingConsent: input.marketingConsent,
        ...(input.turnstileToken ? { turnstileToken: input.turnstileToken } : {}),
      },
      { auth: false },
    )
  }, [])

  const signOut = useCallback(async () => {
    const pushToken = await loadPushToken()
    await unregisterPushToken(pushToken)
    try {
      await api.post('/users/logout')
    } catch {
      // The local session goes either way.
    }
    await clearAuth()
  }, [clearAuth])

  const refreshAccount = useCallback(async () => {
    if (session) await fetchAccount(session.user.id)
  }, [fetchAccount, session])

  const verifyEmailCode = useCallback(async (code: string) => {
    await api.post('/auth/email-verification', { code })
    setEmailVerificationNeeded(false)
  }, [])

  const resendEmailCode = useCallback(async () => {
    await api.post('/auth/email-verification/resend', {})
  }, [])

  const listPasskeys = useCallback(async (): Promise<PasskeyRow[]> => {
    const result = await api.get<{ passkeys: PasskeyRow[] }>('/auth/passkey')
    return result.passkeys
  }, [])

  const addPasskey = useCallback(async (deviceLabel: string): Promise<boolean> => {
    const start = await api.post<{ challengeId: string; options: unknown }>(
      '/auth/passkey/register/options',
    )
    let credential
    try {
      credential = await createPasskey(start.options)
    } catch {
      throw new Error('Přidání passkey se nepodařilo. Zkuste to znovu.')
    }
    if (!credential) return false
    await api.post('/auth/passkey/register/verify', {
      challengeId: start.challengeId,
      response: credential,
      deviceLabel,
    })
    return true
  }, [])

  const removePasskey = useCallback(async (id: string) => {
    await api.del(`/auth/passkey?id=${encodeURIComponent(id)}`)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      session,
      user: session?.user ?? null,
      profile,
      roles,
      isSuperAdmin: session?.user.role === 'admin',
      isAdmin: roles.includes('municipality_admin'),
      isOrganizer: roles.includes('organizer') || roles.includes('municipality_admin'),
      administeredMunicipalityIds,
      organizerMunicipalityIds,
      creatableMunicipalityIds,
      volunteerPoolMunicipalityIds,
      emailVerificationNeeded,
      passkeysAvailable,
      signInWithPassword,
      signInWithPasskey,
      register,
      signOut,
      refreshAccount,
      verifyEmailCode,
      resendEmailCode,
      listPasskeys,
      addPasskey,
      removePasskey,
    }),
    [
      status,
      session,
      profile,
      roles,
      administeredMunicipalityIds,
      organizerMunicipalityIds,
      creatableMunicipalityIds,
      volunteerPoolMunicipalityIds,
      emailVerificationNeeded,
      passkeysAvailable,
      signInWithPassword,
      signInWithPasskey,
      register,
      signOut,
      refreshAccount,
      verifyEmailCode,
      resendEmailCode,
      listPasskeys,
      addPasskey,
      removePasskey,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
