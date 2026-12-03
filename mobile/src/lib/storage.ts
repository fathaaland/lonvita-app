import * as SecureStore from 'expo-secure-store'

const SESSION_KEY = 'lonvita.session.v1'
const PUSH_TOKEN_KEY = 'lonvita.pushToken.v1'

export type StoredSession = {
  token: string
  exp: number
  user: { id: string; email: string; role: string }
}

/** SecureStore keeps the token in the Keychain/Keystore — not AsyncStorage, which is plain text. */
export async function loadSession(): Promise<StoredSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredSession
    if (!parsed?.token || !parsed?.user?.id) return null
    return parsed
  } catch {
    return null
  }
}

export async function saveSession(session: StoredSession): Promise<void> {
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session))
}

export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(SESSION_KEY)
}

export async function loadPushToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(PUSH_TOKEN_KEY)
  } catch {
    return null
  }
}

export async function savePushToken(token: string | null): Promise<void> {
  if (token) await SecureStore.setItemAsync(PUSH_TOKEN_KEY, token)
  else await SecureStore.deleteItemAsync(PUSH_TOKEN_KEY)
}
