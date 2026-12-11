import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { BlockList, isIP } from 'node:net'

import { Agent, fetch as undiciFetch } from 'undici'

import { logger, serializeError } from '@/lib/logger'

import {
  IMPORT_LIMITS,
  IMPORT_ROBOTS_TOKEN,
  IMPORT_USER_AGENT,
  type ImportFileType,
} from './contracts'

/**
 * Fetching a page somebody typed into the app, from our own servers — a request the app makes on a
 * stranger's say-so. So it only ever reaches the public internet: http(s) on the standard ports, no
 * credentials in the URL, and never an address inside our network or the cloud provider's (the
 * metadata service, the database, Redis). The check runs on the address the connection actually
 * goes to (undici's own DNS lookup), not just on the name, so a name that resolves to something
 * public when checked and private when connected (DNS rebinding) gets nowhere either. Every redirect
 * is checked the same way. The site's robots.txt is respected.
 */

export class ImportFetchError extends Error {
  constructor(
    message: string,
    /** Machine-readable, for logs and tests. */
    readonly code:
      | 'invalid_url'
      | 'blocked_address'
      | 'robots_disallowed'
      | 'robots_unavailable'
      | 'http_error'
      | 'too_large'
      | 'timeout'
      | 'unsupported_type'
      | 'network',
    /** The HTTP status, for an `http_error`. */
    readonly status?: number,
  ) {
    super(message)
    this.name = 'ImportFetchError'
  }
}

const BLOCKED = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv4')
}
// IPv6: only global unicast (2000::/3) reaches the public internet. Everything outside it —
// loopback, unspecified, the deprecated IPv4-compatible ::a.b.c.d (::/96), site-local fec0::/10,
// unique-local, link-local, multicast, local-use NAT64 64:ff9b:1::/48 — is refused without a list.
// Inside it, the ranges that aren't a host on the internet, or that tunnel to an IPv4 address we
// couldn't check (Teredo, 6to4), are refused too.
for (const [network, prefix] of [
  ['2001::', 23], // IETF protocol assignments: Teredo 2001::/32, benchmarking, ORCHID…
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 — carries an IPv4 address, possibly a private one
  ['3fff::', 20], // documentation (RFC 9637)
] as const) {
  BLOCKED.addSubnet(network, prefix, 'ipv6')
}

/** The 16 bytes of an IPv6 address (`isIP` already said it is one), dotted IPv4 tail included. */
function ipv6Bytes(address: string): number[] | null {
  let text = address.toLowerCase().split('%')[0]
  const dotted = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (dotted) {
    const [a, b, c, d] = dotted.slice(1).map(Number)
    if ([a, b, c, d].some((n) => n > 255)) return null
    text = `${text.slice(0, -dotted[0].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null
  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail].map((g) => parseInt(g, 16))
  if (groups.length !== 8 || groups.some((g) => !(g >= 0 && g <= 0xffff))) return null
  return groups.flatMap((g) => [g >> 8, g & 255])
}

/** An IPv4 address carried inside an IPv6 one — mapped (::ffff:a.b.c.d) or NAT64's well-known
 * prefix (64:ff9b::a.b.c.d) — in any spelling: those are the forms that reach an IPv4 host. */
function embeddedIpv4(bytes: number[]): string | null {
  const zeros = (from: number, to: number) => bytes.slice(from, to).every((b) => b === 0)
  const mapped = zeros(0, 10) && bytes[10] === 0xff && bytes[11] === 0xff
  const nat64 = bytes[0] === 0 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && zeros(4, 12)
  return mapped || nat64 ? bytes.slice(12).join('.') : null
}

/** Whether connecting to `address` would reach the public internet. Anything unparseable isn't. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !BLOCKED.check(address, 'ipv4')
  if (family === 6) {
    const bytes = ipv6Bytes(address)
    if (!bytes) return false
    const v4 = embeddedIpv4(bytes)
    if (v4) return isPublicAddress(v4)
    const globalUnicast = (bytes[0] & 0xe0) === 0x20
    return globalUnicast && !BLOCKED.check(address, 'ipv6')
  }
  return false
}

/**
 * The URL as we'll fetch it — or why not. Accepts what people type ("obec.cz/akce"), turns webcal://
 * into https:// (what calendar apps use for a subscribable iCal feed).
 */
export function normalizeSourceUrl(raw: string): URL {
  let value = raw.trim()
  if (/^webcals?:\/\//i.test(value)) value = value.replace(/^webcals?:\/\//i, 'https://')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ImportFetchError('Neplatná adresa.', 'invalid_url')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ImportFetchError('Adresa musí začínat http:// nebo https://.', 'invalid_url')
  }
  if (url.username || url.password)
    throw new ImportFetchError('Adresa nesmí obsahovat přihlašovací údaje.', 'invalid_url')
  if (url.port && url.port !== '80' && url.port !== '443') {
    throw new ImportFetchError('Adresa musí používat standardní port.', 'invalid_url')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && !isPublicAddress(host))
    throw new ImportFetchError('Tahle adresa není veřejná.', 'blocked_address')
  if (
    !isIP(host) &&
    (!host.includes('.') || /\.(local|localhost|internal|lan|home|corp)$/i.test(host))
  ) {
    throw new ImportFetchError('Tahle adresa není veřejná.', 'blocked_address')
  }
  url.hash = ''
  return url
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void

/** undici's DNS lookup, refusing a name that resolves to anything but public addresses. */
function publicOnlyLookup(
  hostname: string,
  options: { all?: boolean } & object,
  callback: LookupCallback,
): void {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, [])
    const list = addresses as LookupAddress[]
    if (list.length === 0 || list.some((a) => !isPublicAddress(a.address))) {
      const blocked = Object.assign(new Error(`Blocked address for ${hostname}`), {
        code: 'EBLOCKED',
      })
      return callback(blocked, [])
    }
    if (options.all) return callback(null, list)
    callback(null, list[0].address, list[0].family)
  })
}

let agent: Agent | undefined
const getAgent = () => {
  agent ??= new Agent({
    connect: { lookup: publicOnlyLookup as never, timeout: 10_000 },
    headersTimeout: 15_000,
    bodyTimeout: 15_000,
  })
  return agent
}

const MAX_REDIRECTS = 5
const REQUEST_TIMEOUT_MS = 25_000

export type FetchedResource = {
  /** Where it ended up, after redirects. */
  url: string
  contentType: string
  body: Buffer
  /** The server's word that the version asked about (`validators`) is still current — no body. */
  notModified?: boolean
  /** What identifies this version — asked back next time (HTTP ETag, Last-Modified). */
  validators?: HttpValidators
}

export type HttpValidators = { etag: string | null; lastModified: string | null }

const isBlockedCause = (error: unknown): boolean => {
  let current: unknown = error
  for (let depth = 0; current && depth < 5; depth++) {
    if ((current as { code?: string }).code === 'EBLOCKED') return true
    current = (current as { cause?: unknown }).cause
  }
  return false
}

async function readCapped(
  response: Awaited<ReturnType<typeof undiciFetch>>,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length'))
  if (declared > maxBytes) throw new ImportFetchError('Stránka je příliš velká.', 'too_large')
  if (!response.body) return Buffer.alloc(0)
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of response.body) {
    total += chunk.length
    if (total > maxBytes) throw new ImportFetchError('Stránka je příliš velká.', 'too_large')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

/** GET over the public internet only (see the module comment), following up to five redirects —
 * each one asked about first (`beforeRedirect`: the robots.txt of where it leads). */
export async function fetchPublic(
  rawUrl: string,
  {
    maxBytes = IMPORT_LIMITS.fetchMaxBytes,
    accept = '*/*',
    validators,
    beforeRedirect,
    timeoutMs = REQUEST_TIMEOUT_MS,
  }: {
    maxBytes?: number
    accept?: string
    validators?: HttpValidators | null
    beforeRedirect?: (url: string) => Promise<void>
    /** Shorter for a request someone waits on in the browser (lib/import/discover). */
    timeoutMs?: number
  } = {},
): Promise<FetchedResource> {
  let url = normalizeSourceUrl(rawUrl)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response: Awaited<ReturnType<typeof undiciFetch>>
    try {
      response = await undiciFetch(url, {
        dispatcher: getAgent(),
        redirect: 'manual',
        headers: {
          'User-Agent': IMPORT_USER_AGENT,
          Accept: accept,
          'Accept-Language': 'cs,en;q=0.5',
          ...(validators?.etag ? { 'If-None-Match': validators.etag } : {}),
          ...(validators?.lastModified ? { 'If-Modified-Since': validators.lastModified } : {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      if (isBlockedCause(error))
        throw new ImportFetchError('Tahle adresa není veřejná.', 'blocked_address')
      if ((error as Error).name === 'TimeoutError')
        throw new ImportFetchError('Stránka neodpověděla včas.', 'timeout')
      // What the owner sees is generic; what actually broke goes to the log.
      logger.warn('Import fetch failed', {
        event: 'import.fetch_failed',
        host: url.host,
        ...serializeError(error),
        cause: (error as { cause?: { code?: string; message?: string } }).cause?.code ??
          (error as { cause?: { message?: string } }).cause?.message,
      })
      throw new ImportFetchError('Stránku se nepodařilo načíst.', 'network')
    }

    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      await response.body?.cancel().catch(() => {})
      url = normalizeSourceUrl(new URL(response.headers.get('location')!, url).toString())
      await beforeRedirect?.(url.toString())
      continue
    }
    const current: HttpValidators = {
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified'),
    }
    if (response.status === 304 && validators) {
      await response.body?.cancel().catch(() => {})
      return {
        url: url.toString(),
        contentType: '',
        body: Buffer.alloc(0),
        notModified: true,
        validators: {
          etag: current.etag ?? validators.etag,
          lastModified: current.lastModified ?? validators.lastModified,
        },
      }
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new ImportFetchError(
        `Stránka vrátila chybu ${response.status}.`,
        'http_error',
        response.status,
      )
    }
    const body = await readCapped(response, maxBytes)
    return {
      url: url.toString(),
      contentType: (response.headers.get('content-type') ?? '').toLowerCase(),
      body,
      validators: current,
    }
  }
  throw new ImportFetchError('Stránka přesměrovává příliš mnohokrát.', 'network')
}

/** A response as the import's browser gets it (lib/import/browser) — redirects not followed: the
 * browser asks for where they lead itself, and that request is checked like any other. */
export type ProxiedResponse = { status: number; headers: Record<string, string>; body: Buffer }

/** Headers a response loses on its way to the browser — undici already decoded the body, and its
 * length is the browser's to count. */
const HOP_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive'])
/** Headers of the browser's own request we don't pass on — ours say who we are. */
const OWN_HEADERS = new Set(['host', 'user-agent', 'connection', 'content-length', 'accept-encoding'])

const PROXIED_METHODS = new Set(['GET', 'HEAD', 'POST'])

/**
 * One request of the import's browser, made by us instead of by the browser — so it goes out only to
 * the public internet (the same checks as fetchPublic, DNS rebinding included), under our User-Agent
 * and within the size cap. Never throws for an HTTP error: the page gets the status it'd get.
 */
export async function fetchForBrowser(
  rawUrl: string,
  {
    method = 'GET',
    headers = {},
    body,
    maxBytes = IMPORT_LIMITS.fetchMaxBytes,
  }: { method?: string; headers?: Record<string, string>; body?: Buffer | null; maxBytes?: number } = {},
): Promise<ProxiedResponse> {
  const url = normalizeSourceUrl(rawUrl)
  // A page reads; it never deletes or overwrites anything through us (browser.ts narrows it further
  // per site).
  if (!PROXIED_METHODS.has(method.toUpperCase())) {
    throw new ImportFetchError('Tenhle druh požadavku import neposílá.', 'blocked_address')
  }
  const forwarded: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (!OWN_HEADERS.has(name.toLowerCase()) && !name.startsWith(':')) forwarded[name] = value
  }
  let response: Awaited<ReturnType<typeof undiciFetch>>
  try {
    response = await undiciFetch(url, {
      dispatcher: getAgent(),
      method,
      redirect: 'manual',
      headers: { ...forwarded, 'User-Agent': IMPORT_USER_AGENT, 'Accept-Language': 'cs,en;q=0.5' },
      body: method === 'GET' || method === 'HEAD' ? undefined : (body ?? undefined),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    if (isBlockedCause(error)) throw new ImportFetchError('Tahle adresa není veřejná.', 'blocked_address')
    if ((error as Error).name === 'TimeoutError') throw new ImportFetchError('Stránka neodpověděla včas.', 'timeout')
    throw new ImportFetchError('Stránku se nepodařilo načíst.', 'network')
  }
  const out: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    if (!HOP_HEADERS.has(name)) out[name] = value
  })
  const isRedirect = response.status >= 300 && response.status < 400
  if (isRedirect) await response.body?.cancel().catch(() => {})
  return {
    status: response.status,
    headers: out,
    body: isRedirect ? Buffer.alloc(0) : await readCapped(response, maxBytes),
  }
}

// --- robots.txt --------------------------------------------------------------------------

type RobotsRule = { allow: boolean; pattern: string }

/** Past these a robots.txt is not evaluated rule by rule but read as "keep out" (see parseRobots).
 * Nothing real comes close; the caps keep the matcher's worst case (rules × path × pattern) small. */
const MAX_ROBOTS_RULES = 500
const MAX_ROBOTS_PATTERN = 256
const MAX_ROBOTS_PATH = 2048

/** The rules that apply to us: the group naming our token, else the "*" group. */
export function parseRobots(text: string, token = IMPORT_ROBOTS_TOKEN): RobotsRule[] {
  const groups: { agents: string[]; rules: RobotsRule[] }[] = []
  let current: { agents: string[]; rules: RobotsRule[] } | null = null
  let lastWasAgent = false
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    const match = line.match(/^([a-z-]+)\s*:\s*(.*)$/i)
    if (!match) continue
    const field = match[1].toLowerCase()
    const value = match[2].trim()
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
      continue
    }
    lastWasAgent = false
    if (!current) continue
    if (field === 'disallow' && value) current.rules.push({ allow: false, pattern: value })
    if (field === 'allow' && value) current.rules.push({ allow: true, pattern: value })
  }
  // A group names us by our product token — "LonvitaBot", "lonvitabot/1.0" — not by any part of it.
  const ours = groups.filter((g) => g.agents.some((a) => a.split('/')[0].trim() === token))
  const chosen = ours.length > 0 ? ours : groups.filter((g) => g.agents.includes('*'))
  const rules = chosen.flatMap((g) => g.rules)
  // Too much to evaluate safely: the site gets the cautious reading, not a partial one.
  if (rules.length > MAX_ROBOTS_RULES || rules.some((r) => r.pattern.length > MAX_ROBOTS_PATTERN)) {
    return [{ allow: false, pattern: '/' }]
  }
  return rules
}

/**
 * RFC 9309 matching: `*` is any run of characters, a trailing `$` anchors the end, otherwise the
 * pattern is a prefix. A two-pointer walk that only ever backtracks to the last `*` — O(path ×
 * pattern) at worst. It replaces a `*` → `.*` regex, which backtracked exponentially on a rule
 * like `/a*a*a*a*b`, and the site whose robots.txt it is decides the rule: one hostile web on an
 * obec's source list froze the worker's only thread.
 */
export function matchesRobotsPattern(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$')
  const p = anchored ? pattern.slice(0, -1) : `${pattern}*`
  let i = 0
  let j = 0
  let star = -1
  let mark = 0
  while (i < path.length) {
    if (j < p.length && p[j] === '*') {
      star = j++
      mark = i
    } else if (j < p.length && p[j] === path[i]) {
      i++
      j++
    } else if (star !== -1) {
      j = star + 1
      i = ++mark
    } else {
      return false
    }
  }
  while (j < p.length && p[j] === '*') j++
  return j === p.length
}

/** Whether `pathWithQuery` may be fetched: the longest matching rule wins, Allow on a tie. */
export function isAllowedByRobots(rules: RobotsRule[], pathWithQuery: string): boolean {
  const path = pathWithQuery.slice(0, MAX_ROBOTS_PATH)
  let best: RobotsRule | null = null
  for (const rule of rules) {
    if (!matchesRobotsPattern(rule.pattern, path)) continue
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow)
    ) {
      best = rule
    }
  }
  return best ? best.allow : true
}

/** robots.txt per origin, for the length of one import run. */
export type RobotsCache = Map<string, RobotsRule[]>

/** What an unreachable robots.txt means (RFC 9309): one that isn't there (4xx) allows everything; a
 * server failing (5xx) or not answering allows nothing — we don't know what it says. */
const DISALLOW_ALL: RobotsRule[] = [{ allow: false, pattern: '/' }]

/** Throws when the site's robots.txt keeps us out of `url` (see DISALLOW_ALL for one that can't be
 * read). */
export async function assertRobotsAllow(
  url: string,
  cache: RobotsCache = new Map(),
): Promise<void> {
  const target = new URL(url)
  let rules = cache.get(target.origin)
  if (!rules) {
    rules = await fetchPublic(`${target.origin}/robots.txt`, {
      maxBytes: 512 * 1024,
      accept: 'text/plain',
    })
      .then((r) => parseRobots(r.body.toString('utf8')))
      .catch((error) =>
        error instanceof ImportFetchError &&
        ((error.code === 'http_error' && error.status! < 500) || error.code === 'too_large')
          ? []
          : DISALLOW_ALL,
      )
    cache.set(target.origin, rules)
  }
  if (rules === DISALLOW_ALL) {
    throw new ImportFetchError(
      'Web teď neodpovídá ani na dotaz na robots.txt — zkusíme to příště.',
      'robots_unavailable',
    )
  }
  if (!isAllowedByRobots(rules, `${target.pathname}${target.search}`)) {
    throw new ImportFetchError(
      'Web stahování téhle stránky zakazuje (robots.txt).',
      'robots_disallowed',
    )
  }
}

/** What a file is by its magic bytes — one of IMPORT_FILE_TYPES, or null. A server's or a browser's
 * declared type isn't proof: plenty of obec webs serve their zpravodaj as application/octet-stream. */
export function sniffFileType(bytes: Buffer): ImportFileType | null {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png'
  if (
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp'
  return null
}

/** The text of a fetched page — in the charset it declares (Czech sites still use windows-1250). */
export function decodeBody(resource: Pick<FetchedResource, 'body' | 'contentType'>): string {
  const fromHeader = resource.contentType.match(/charset=["']?([\w-]+)/i)?.[1]
  const head = resource.body.subarray(0, 4096).toString('latin1')
  const fromMeta =
    head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] ??
    head.match(/<\?xml[^>]+encoding=["']([\w-]+)/i)?.[1]
  const charset = (fromHeader ?? fromMeta ?? 'utf-8').toLowerCase()
  try {
    return new TextDecoder(charset).decode(resource.body)
  } catch {
    return new TextDecoder('utf-8').decode(resource.body)
  }
}
