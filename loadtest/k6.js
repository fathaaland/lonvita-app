// Load test for a PREVIEW / STAGING deployment — never run against production.
//
//   k6 run -e BASE_URL=https://<preview>.vercel.app -e VERCEL_BYPASS=<secret> -e SCENARIO=browse loadtest/k6.js
//   k6 run -e BASE_URL=... -e SCENARIO=signup -e EVENT_ID=123 \
//          -e USERS_FILE=loadtest/users.json loadtest/k6.js
//
// SCENARIO: browse (default) | signup | login
//   browse  – PEAK_VUS (default 2000) signed-out visitors: the home page and the API calls it makes,
//             then half of them open an event and watch its counts (mostly cacheable, public).
//   signup  – up to 500 users sign in and register for ONE event (EVENT_ID) in a burst.
//   login   – sign-in only.
// USERS_FILE: JSON array of {"email","password"}, one per virtual user (seeded on the preview
//   branch, with consent already accepted). Sign-in is rate-limited per IP (src/lib/security/
//   rate-limit.ts, 150 / 15 min), and so is every write — so signup/login need either several source
//   IPs (k6 cloud, multiple runners) or RATE_LIMIT_MULTIPLIER on the preview; otherwise 429s are expected.
import http from 'k6/http'
import { check, sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { Counter } from 'k6/metrics'

const BASE = __ENV.BASE_URL
if (!BASE) throw new Error('BASE_URL is required')
if (/^https?:\/\/(www\.)?lonvita\.(cz|app)/.test(BASE)) throw new Error('refusing to load-test production')
const EVENT_ID = __ENV.EVENT_ID
const SCENARIO = __ENV.SCENARIO || 'browse'
// Peak of the browse scenario. A single home connection often cannot hold 2000 sockets (connection
// refused is the client's or the platform's edge limit, not the app's) — start lower.
const PEAK_VUS = Number(__ENV.PEAK_VUS || 2000)

// A preview sits behind Vercel Deployment Protection: without the bypass secret every request ends on
// Vercel's login page (a 302 chain, then a 200) — the checks pass and the app has seen nothing.
// Settings → Deployment Protection → Protection Bypass for Automation.
const BYPASS = __ENV.VERCEL_BYPASS
if (!BYPASS) throw new Error('VERCEL_BYPASS is required (Deployment Protection bypass secret of the preview)')
const HEADERS = { 'x-vercel-protection-bypass': BYPASS }

const users = new SharedArray('users', () => (__ENV.USERS_FILE ? JSON.parse(open(__ENV.USERS_FILE)) : []))
const rateLimited = new Counter('rate_limited_429')
const registered = new Counter('registrations_created')

const scenarios = {
  browse: {
    browse: {
      executor: 'ramping-vus',
      stages: [
        { duration: '1m', target: Math.min(500, PEAK_VUS) },
        { duration: '3m', target: PEAK_VUS },
        { duration: '1m', target: 0 },
      ],
      exec: 'browse',
    },
  },
  signup: {
    signup: {
      executor: 'per-vu-iterations',
      vus: Math.min(500, users.length || 500),
      iterations: 1,
      maxDuration: '5m',
      exec: 'signup',
    },
    watchers: { executor: 'constant-vus', vus: 300, duration: '3m', exec: 'watch' },
  },
  login: {
    login: { executor: 'constant-arrival-rate', rate: 20, timeUnit: '1s', duration: '2m', preAllocatedVUs: 100, exec: 'login' },
  },
}

export const options = {
  scenarios: scenarios[SCENARIO],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500'],
    // The public reads the CDN should carry (the SLO of the system design audit: p95 under 400 ms).
    'http_req_duration{name:upcoming}': ['p(95)<400'],
    'http_req_duration{name:reference}': ['p(95)<400'],
    'http_req_duration{name:counts-list}': ['p(95)<400'],
    'http_req_duration{name:counts-detail}': ['p(95)<400'],
  },
}

const get = (path, name) => http.get(`${BASE}${path}`, { headers: HEADERS, redirects: 0, tags: { name } })

/**
 * What a signed-out visitor's browser actually asks for — the home page is a client component, so the
 * HTML alone is a shell and the load is in the API calls it makes (src/app/(frontend)/page.tsx,
 * integrations/payload/queries): reference data, the upcoming listing, the counts of what it shows.
 * Then half of them open one event: its page (rendered with the event's metadata), its public data
 * and the counts it polls.
 */
export function browse() {
  check(get('/', 'home'), { 'home 200': (r) => r.status === 200 })
  check(get('/api/reference', 'reference'), { 'reference 200': (r) => r.status === 200 })
  const upcoming = get('/api/events/upcoming', 'upcoming')
  check(upcoming, { 'upcoming 200': (r) => r.status === 200 })

  let ids = []
  try {
    ids = (upcoming.json('docs') || []).map((e) => e.id).filter(Boolean)
  } catch {
    // not JSON — the check above already failed
  }
  const shown = ids.slice(0, 30)
  if (shown.length) {
    const query = shown.slice().sort((a, b) => a - b).map((id) => `event=${id}`).join('&')
    check(get(`/api/events/registration-counts?${query}`, 'counts-list'), { 'counts 200': (r) => r.status === 200 })
  }
  sleep(3 + Math.random() * 7)

  if (shown.length && Math.random() < 0.5) {
    const id = shown[Math.floor(Math.random() * shown.length)]
    check(get(`/akce/${id}`, 'event-page'), { 'event page 200': (r) => r.status === 200 })
    check(get(`/api/events/${id}/public`, 'event-public'), { 'event public 200': (r) => r.status === 200 })
    for (let i = 0; i < 2; i++) {
      sleep(10 + Math.random() * 5)
      check(get(`/api/events/registration-counts?event=${id}`, 'counts-detail'), { 'counts 200': (r) => r.status === 200 })
    }
  }
  sleep(5 + Math.random() * 10)
}

// What an open event page does: the cached counts, every ~10–15 s (see EventDetail).
export function watch() {
  const r = http.get(`${BASE}/api/events/registration-counts?event=${EVENT_ID}`, { headers: HEADERS, redirects: 0 })
  check(r, { 'counts 200': (x) => x.status === 200 })
  sleep(10 + Math.random() * 5)
}

function signIn(user) {
  const res = http.post(`${BASE}/api/users/login`, JSON.stringify({ email: user.email, password: user.password }), {
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
  })
  if (res.status === 429) rateLimited.add(1)
  check(res, { 'login 200': (r) => r.status === 200 })
  return res.status === 200 ? res.json() : null
}

export function login() {
  if (!users.length) throw new Error('USERS_FILE is required')
  signIn(users[Math.floor(Math.random() * users.length)])
}

export function signup() {
  if (!EVENT_ID || !users.length) throw new Error('EVENT_ID and USERS_FILE are required')
  const user = users[(__VU - 1) % users.length]
  const session = signIn(user)
  if (!session) return
  sleep(Math.random() * 5) // people do not click in the same millisecond
  const res = http.post(
    `${BASE}/api/registrations`,
    JSON.stringify({ event: Number(EVENT_ID), user: session.user.id }),
    { headers: { ...HEADERS, 'Content-Type': 'application/json' } },
  )
  if (res.status === 429) rateLimited.add(1)
  // 201 = registered; 4xx "full" is a correct answer once the capacity is gone, not a failure.
  check(res, { 'register 201 or refused': (r) => r.status === 201 || (r.status >= 400 && r.status < 500) })
  if (res.status === 201) registered.add(1)
}
