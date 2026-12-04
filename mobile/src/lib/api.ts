import { Platform } from 'react-native'

/** The server the app talks to. Set EXPO_PUBLIC_API_URL when building — the default is production.
 * A physical phone cannot reach "localhost"; use the computer's LAN IP during development. */
export const API_ORIGIN = (process.env.EXPO_PUBLIC_API_URL || 'https://app.lonvita.cz').replace(/\/+$/, '')

const API_BASE = `${API_ORIGIN}/api`
const REQUEST_TIMEOUT_MS = 30_000

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

let authToken: string | null = null
let unauthorizedHandler: (() => void) | null = null

/** The AuthProvider owns the token's lifecycle; the client only borrows it for requests. */
export function setApiToken(token: string | null) {
  authToken = token
}

/** Headers for native downloads that go straight to the server (File.downloadFileAsync). */
export function authHeaders(): Record<string, string> {
  return authToken ? { Authorization: `JWT ${authToken}` } : {}
}

/** Called once when the server refuses the token (expired session, password reset, sign-out). */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  /** Set to false for public endpoints (event listing, municipalities, sign-in options). */
  auth?: boolean
  timeoutMs?: number
}

type PayloadErrorBody = {
  error?: string
  errors?: { message?: string }[]
  message?: string
}

const NETWORK_MESSAGE = 'Spojení se serverem se nepodařilo. Zkontrolujte připojení a zkuste to znovu.'
const TIMEOUT_MESSAGE = 'Server neodpovídá. Zkuste to prosím za chvíli znovu.'

function errorMessageOf(body: PayloadErrorBody | null, status: number): string {
  const fromServer = body?.errors?.[0]?.message ?? body?.error ?? body?.message
  if (fromServer) return fromServer
  if (status >= 500) return 'Na serveru se něco pokazilo. Zkuste to prosím znovu.'
  if (status === 429) return 'Příliš mnoho požadavků. Zkuste to prosím za chvíli.'
  if (status === 401 || status === 403) return 'Platnost přihlášení vypršela. Přihlaste se prosím znovu.'
  return `Požadavek se nezdařil (${status}).`
}

/** Payload wraps create/update answers as `{ doc, message }`; callers want the document. */
function unwrap<T>(body: unknown): T {
  if (body && typeof body === 'object' && 'doc' in body) {
    return (body as { doc: T }).doc
  }
  return body as T
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = path.startsWith('http') ? path : `${API_BASE}${path}`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS)

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (options.auth !== false && authToken) headers.Authorization = `JWT ${authToken}`

  let response: Response
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    })
  } catch {
    if (controller.signal.aborted) throw new ApiError(TIMEOUT_MESSAGE, 0)
    throw new ApiError(NETWORK_MESSAGE, 0)
  } finally {
    clearTimeout(timeout)
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as PayloadErrorBody | null
    if (response.status === 401 && options.auth !== false) unauthorizedHandler?.()
    throw new ApiError(errorMessageOf(body, response.status), response.status)
  }

  if (response.status === 204) return undefined as T
  const body = await response.json().catch(() => null)
  return unwrap<T>(body)
}

export const api = {
  get: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'POST', body }),
  patch: <T>(path: string, body?: unknown, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'PATCH', body }),
  del: <T>(path: string, options?: Omit<RequestOptions, 'method' | 'body'>) =>
    request<T>(path, { ...options, method: 'DELETE' }),
}

/**
 * Multipart upload straight to a Payload upload collection (media). No Content-Type header — the
 * runtime has to set the boundary itself. Payload's REST convention puts every non-file field into
 * one `_payload` JSON string.
 */
export async function uploadFile<T>(
  collection: string,
  file: { uri: string; name: string; type: string },
  fields?: Record<string, string>,
): Promise<T> {
  const form = new FormData()
  form.append('file', file as unknown as Blob)
  if (fields && Object.keys(fields).length > 0) form.append('_payload', JSON.stringify(fields))

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (authToken) headers.Authorization = `JWT ${authToken}`

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 120_000)
  let response: Response
  try {
    response = await fetch(`${API_BASE}/${collection}`, {
      method: 'POST',
      headers,
      body: form,
      signal: controller.signal,
    })
  } catch {
    throw new ApiError(NETWORK_MESSAGE, 0)
  } finally {
    clearTimeout(timeout)
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as PayloadErrorBody | null
    if (response.status === 401) unauthorizedHandler?.()
    throw new ApiError(errorMessageOf(body, response.status), response.status)
  }
  return unwrap<T>(await response.json().catch(() => null))
}

/** Media URLs from Payload can be relative (`/api/media/file/…`) or absolute (S3/R2). */
export function mediaUrl(url: string | null | undefined): string | null {
  if (!url) return null
  if (/^https?:\/\//i.test(url)) return url
  return `${API_ORIGIN}${url.startsWith('/') ? url : `/${url}`}`
}

/** Payload's REST filters are query params, not JSON. Values are encoded once here. */
export function where(conditions: Record<string, string | number>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(conditions)) {
    params.set(`where[${key}][equals]`, String(value))
  }
  return params.toString()
}

export const platform = Platform.OS === 'ios' ? 'ios' : 'android'
