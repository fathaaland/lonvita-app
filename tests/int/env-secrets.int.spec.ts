// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { isDeployedProduction, weakProductionSecrets } from '@/lib/env'

const strong = 'x'.repeat(32)
const short = 'x'.repeat(24)

describe('Production secrets (lib/env)', () => {
  it('a deployed production is Vercel production at runtime, or the Railway production environment', () => {
    expect(isDeployedProduction({ VERCEL_REGION: 'fra1', VERCEL_ENV: 'production' })).toBe(true)
    expect(isDeployedProduction({ RAILWAY_ENVIRONMENT_NAME: 'production' })).toBe(true)
  })

  it('a laptop with `vercel env pull`, a preview or docker-compose is not', () => {
    expect(isDeployedProduction({ VERCEL_ENV: 'production', NODE_ENV: 'production' })).toBe(false)
    expect(isDeployedProduction({ VERCEL_REGION: 'fra1', VERCEL_ENV: 'preview' })).toBe(false)
    expect(isDeployedProduction({ NODE_ENV: 'production' })).toBe(false)
  })

  it('a PAYLOAD_SECRET under 32 characters is reported in production only', () => {
    const prod = { RAILWAY_ENVIRONMENT_NAME: 'production' }
    expect(weakProductionSecrets({ ...prod, PAYLOAD_SECRET: short })).toEqual(['PAYLOAD_SECRET'])
    expect(weakProductionSecrets({ ...prod, PAYLOAD_SECRET: strong })).toEqual([])
    expect(weakProductionSecrets({ NODE_ENV: 'production', PAYLOAD_SECRET: short })).toEqual([])
  })
})
