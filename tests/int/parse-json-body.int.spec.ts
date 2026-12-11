// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { parseJsonBody } from '@/lib/api/body'

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/x', { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } })

const schema = z.object({
  name: z.string({ message: 'Zadejte jméno.' }).trim().min(2, 'Zadejte jméno.'),
  count: z.number().int().optional(),
})

const failure = async (result: Awaited<ReturnType<typeof parseJsonBody>>) => {
  expect(result.ok).toBe(false)
  if (result.ok) throw new Error('unreachable')
  return { status: result.response.status, body: await result.response.json() }
}

describe('JSON body of an API route (lib/api/body)', () => {
  it('a valid body comes back typed and transformed', async () => {
    const result = await parseJsonBody(post('{"name":"  Eva ","count":3}'), schema)
    expect(result).toEqual({ ok: true, data: { name: 'Eva', count: 3 } })
  })

  it("a wrong type is a 400 with the field's own message — not a crash on .trim()", async () => {
    expect(await failure(await parseJsonBody(post('{"name":123}'), schema))).toEqual({
      status: 400,
      body: { error: 'Zadejte jméno.', code: 'invalid_body' },
    })
  })

  it("a problem without a message of its own gets the route's text, never zod's English", async () => {
    expect(await failure(await parseJsonBody(post('{"name":"Eva","count":1.5}'), schema, { message: 'Neplatný počet.' }))).toEqual({
      status: 400,
      body: { error: 'Neplatný počet.', code: 'invalid_body' },
    })
  })

  it('broken JSON and an empty body are a 400; an empty one is {} where the route allows it', async () => {
    expect((await failure(await parseJsonBody(post('{"name":'), schema))).body.code).toBe('invalid_json')
    expect((await failure(await parseJsonBody(post(''), schema))).body.code).toBe('invalid_json')
    expect(await parseJsonBody(post(''), z.object({ a: z.string().optional() }), { allowEmpty: true })).toEqual({ ok: true, data: {} })
  })

  it('a body over the limit is a 413 — by its Content-Length, or by the bytes when that lies', async () => {
    const big = JSON.stringify({ name: 'x'.repeat(200) })
    expect((await failure(await parseJsonBody(post(big), schema, { maxBytes: 100 }))).status).toBe(413)
    expect((await failure(await parseJsonBody(post('{}', { 'content-length': '999999' }), schema))).status).toBe(413)
  })
})
