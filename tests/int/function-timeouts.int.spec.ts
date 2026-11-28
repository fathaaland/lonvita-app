import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

// Most routes run under the project's default limit (Vercel → Settings → Functions, kept short so a
// stuck request doesn't hold a database connection for minutes). These take longer on purpose and
// say so themselves — read from the source, because Payload regenerates its own route file on an
// upgrade and would silently drop the line.
const LONGER = [
  '(payload)/api/[...slug]',
  'api/import/file',
  'api/import/candidates/approve',
  'api/events/[id]/share-image',
  'api/account/delete',
  'api/superadmin/users/[id]/anonymize',
  'api/superadmin/billing/[id]/snapshot',
  'api/superadmin/billing',
  'api/admin/usage-dashboard',
  'api/superadmin/audit-log',
  'api/seed',
]

describe('Function time limits', () => {
  it.each(LONGER)('%s sets its own maxDuration', (route) => {
    const source = readFileSync(path.join(process.cwd(), 'src/app', route, 'route.ts'), 'utf8')
    expect(source).toMatch(/^export const maxDuration = \d+$/m)
  })
})
