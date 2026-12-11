import { NextResponse } from 'next/server'
import { defaultErrorMap, z, type ZodIssue } from 'zod'

/**
 * Machine-readable reason next to the Czech `error` text — what a client may branch on. Only the
 * body's own problems live here; a route's domain answers keep their own status and text.
 */
export type BodyErrorCode = 'body_too_large' | 'invalid_json' | 'invalid_body'

/** A JSON body of a form or an action is a few kB; the largest (an imported event with its
 * description) stays far below. Photos go through /api/media, never through here. */
export const DEFAULT_MAX_BODY_BYTES = 64 * 1024

export const bodyError = (status: number, error: string, code: BodyErrorCode) =>
  NextResponse.json({ error, code }, { status })

type Options = {
  /** The text for any problem the schema has no message of its own for. */
  message?: string
  maxBytes?: number
  /** An empty body reads as `{}` (a route whose body is optional). */
  allowEmpty?: boolean
}

export type BodyResult<T> = { ok: true; data: T } | { ok: false; response: NextResponse }

/**
 * The request's JSON body, checked by `schema` — or the 4xx to answer with. Replaces
 * `(await request.json().catch(() => null)) as {...}`: a cast that let a number through where the
 * route then called `.trim()` (a 500), and read a body of any size.
 *
 * Messages: a field's own (`z.string({ message })`, `.min(1, '…')`) wins; anything else becomes
 * `options.message`. The first problem is the one reported — a form shows one line.
 */
export async function parseJsonBody<S extends z.ZodTypeAny>(
  request: Request,
  schema: S,
  { message = 'Neplatný požadavek.', maxBytes = DEFAULT_MAX_BODY_BYTES, allowEmpty = false }: Options = {},
): Promise<BodyResult<z.output<S>>> {
  const declared = Number(request.headers.get('content-length'))
  if (declared > maxBytes) return { ok: false, response: bodyError(413, 'Požadavek je příliš velký.', 'body_too_large') }

  let text: string
  try {
    text = await request.text()
  } catch {
    return { ok: false, response: bodyError(400, message, 'invalid_json') }
  }
  // Content-Length can be missing (chunked) or lie; the bytes read are what counts.
  if (Buffer.byteLength(text) > maxBytes) {
    return { ok: false, response: bodyError(413, 'Požadavek je příliš velký.', 'body_too_large') }
  }

  let json: unknown
  if (!text.trim()) {
    if (!allowEmpty) return { ok: false, response: bodyError(400, message, 'invalid_json') }
    json = {}
  } else {
    try {
      json = JSON.parse(text)
    } catch {
      return { ok: false, response: bodyError(400, message, 'invalid_json') }
    }
  }

  const parsed = schema.safeParse(json)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, response: bodyError(400, issue && !isZodDefault(issue) ? issue.message : message, 'invalid_body') }
  }
  return { ok: true, data: parsed.data }
}

/** zod's own English text (no message given by the schema) — never shown to a Czech user. A
 * contextual error map can't do this: in zod 3 it outranks the schema's own messages. */
const isZodDefault = (issue: ZodIssue): boolean =>
  issue.message === defaultErrorMap(issue as Parameters<typeof defaultErrorMap>[0], { defaultError: '', data: undefined }).message

/** A record id sent as a number or a numeric string — a positive integer, or `message`. */
export const positiveId = (message: string) =>
  z.unknown()
    .transform((value) => Number(value))
    .refine((id) => Number.isInteger(id) && id > 0, message)
