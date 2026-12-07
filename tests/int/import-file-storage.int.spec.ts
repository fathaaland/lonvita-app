// @vitest-environment node
import { describe, it, expect, afterAll } from 'vitest'

import { IMPORT_LIMITS } from '@/lib/import/contracts'
import { deleteImportFile, downloadImportFile, importFileKey, uploadImportFile } from '@/lib/import/storage'

// Security report 7. 12.: the worker reads an uploaded program again before handing it to the AI —
// a changed object or a forged job carries only a key and a declared type.
describe('an uploaded program is checked again when the worker reads it', () => {
  const keys: string[] = []
  const store = async (body: Buffer, type: string) => {
    const key = importFileKey('zpravodaj.pdf')
    keys.push(key)
    await uploadImportFile(key, body, type)
    return key
  }
  const pdf = Buffer.from('%PDF-1.4\n% test\n')
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

  afterAll(async () => {
    await Promise.all(keys.map((key) => deleteImportFile(key).catch(() => {})))
  })

  it('hands over a file that is what it says', async () => {
    const key = await store(pdf, 'application/pdf')
    expect((await downloadImportFile(key, 'application/pdf')).equals(pdf)).toBe(true)
  })

  it('refuses a file whose bytes are another type than declared', async () => {
    const key = await store(png, 'application/pdf')
    await expect(downloadImportFile(key, 'application/pdf')).rejects.toMatchObject({ code: 'unsupported_type' })
  })

  it('refuses a file over the cap', async () => {
    const big = Buffer.concat([pdf, Buffer.alloc(IMPORT_LIMITS.fileMaxBytes)])
    const key = await store(big, 'application/pdf')
    await expect(downloadImportFile(key, 'application/pdf')).rejects.toMatchObject({ code: 'too_large' })
  })
})
