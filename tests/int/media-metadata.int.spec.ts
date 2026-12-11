// @vitest-environment node
// Node environment: Payload's file-type detection rejects jsdom's Uint8Array.
import { getPayload, Payload } from 'payload'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { GetObjectCommand } from '@aws-sdk/client-s3'

import config from '@/payload.config'
import { getS3Client, s3Bucket } from '@/lib/s3/client'

// A photo's EXIF says where and with what it was taken; the original is public on R2. What Payload
// stores has to be the picture alone (collections/Media upload.resizeOptions).

let payload: Payload
const STAMP = Date.now()
const created: number[] = []

describe('Uploaded photos keep no metadata (Media)', () => {
  beforeAll(async () => {
    payload = await getPayload({ config: await config })
  })

  afterAll(async () => {
    for (const id of created) await payload.delete({ collection: 'media', id, overrideAccess: true }).catch(() => undefined)
  })

  it('stores a small JPEG with GPS in its EXIF without it, turned upright', async () => {
    // 40×20 landscape pixels marked "rotate 90°" (orientation 6) — what a phone writes for a portrait shot.
    const photo = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#3a7' } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExif({ IFD0: { Make: 'TestPhone', Model: 'GPS-1' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '49/1 33/1 58/1' } })
      .toBuffer()
    const before = await sharp(photo).metadata()
    expect(before.exif).toBeDefined()

    const media = await payload.create({
      collection: 'media',
      data: { alt: 'Foto s polohou' },
      file: { data: photo, mimetype: 'image/jpeg', name: `exif-${STAMP}.jpg`, size: photo.length },
      overrideAccess: true,
    })
    created.push(media.id as number)

    // The original as it sits in the bucket — what the public R2 URL hands out.
    const object = await getS3Client().send(new GetObjectCommand({ Bucket: s3Bucket(), Key: `media/${media.filename}` }))
    const stored = await sharp(Buffer.from(await object.Body!.transformToByteArray())).metadata()
    expect(stored.exif).toBeUndefined()
    expect(stored.orientation ?? 1).toBe(1)
    // Turned by the orientation it had, not just stripped of it.
    expect({ width: stored.width, height: stored.height }).toEqual({ width: 20, height: 40 })
  })
})
