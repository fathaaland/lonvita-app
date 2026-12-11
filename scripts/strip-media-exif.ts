/**
 * One-off: takes EXIF (GPS position, camera, time taken) out of the media originals uploaded before
 * Media re-encoded them (collections/Media upload.resizeOptions). The originals are public on R2.
 *
 *   pnpm tsx scripts/strip-media-exif.ts                                  lists what it would change
 *   pnpm tsx scripts/strip-media-exif.ts --apply --backup-dir <folder>    changes them
 *
 * For every Media original with metadata: downloads it, saves the untouched copy to --backup-dir (on
 * this machine — not in the bucket, which is public), turns it upright by its EXIF orientation, writes
 * it back without metadata under the same key, and updates the row's width/height/filesize. The sized
 * copies (display, card, avatar) were made without metadata already and are left alone.
 *
 * Then purge the printed URLs on Cloudflare (or the media zone's whole cache): the CDN keeps a photo
 * for a year, so the old copy stays served from its cache until then.
 *
 * Uses DATABASE_URI and the S3_* variables of the .env it runs with — both are printed first.
 */
import 'dotenv/config'

import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { getPayload } from 'payload'
import sharp from 'sharp'

import config from '../src/payload.config'
import { getS3Client, mediaFileUrl, mediaPublicUrl, s3Bucket } from '../src/lib/s3/client'

const PREFIX = 'media'
const PAGE = 100
/** Re-encoded close to the original: a visible loss would be worse than the metadata for most photos. */
const QUALITY = 90

const args = process.argv.slice(2)
const apply = args.includes('--apply')
const backupDirArg = args.includes('--backup-dir') ? args[args.indexOf('--backup-dir') + 1] : undefined
if (apply && !backupDirArg) {
  console.error('--apply needs --backup-dir <folder> for the untouched originals.')
  process.exit(1)
}
const backupDir = backupDirArg ? path.resolve(backupDirArg) : null

const hostOf = (value: string | undefined) => {
  try {
    return value ? new URL(value).host : '(unset)'
  } catch {
    return '(unreadable)'
  }
}
console.log(`Database: ${hostOf(process.env.DATABASE_URI)}`)
console.log(
  `Bucket:   ${s3Bucket()} at ${hostOf(process.env.S3_ENDPOINT) === '(unset)' ? 'AWS' : hostOf(process.env.S3_ENDPOINT)}`,
)
console.log(apply ? `Mode:     APPLY (backups in ${backupDir})\n` : 'Mode:     dry run — nothing is changed\n')

// No seed on this boot (payload.config onInit): run from a laptop against production, NODE_ENV isn't
// "production" there, and the seed would add the demo accounts with their known passwords.
process.env.PAYLOAD_MIGRATING = 'true'
const payload = await getPayload({ config })
const s3 = getS3Client()
const publicBase = mediaPublicUrl()

const readObject = async (key: string): Promise<Buffer | null> => {
  try {
    const object = await s3.send(new GetObjectCommand({ Bucket: s3Bucket(), Key: key }))
    return Buffer.from(await object.Body!.transformToByteArray())
  } catch (error) {
    if ((error as { name?: string }).name === 'NoSuchKey') return null
    throw error
  }
}

/** The picture alone: rotated by its orientation, re-encoded in its own format without metadata. */
const strip = async (original: Buffer, mimeType: string) => {
  const image = sharp(original).rotate()
  const encoded =
    mimeType === 'image/png'
      ? image.png()
      : mimeType === 'image/webp'
        ? image.webp({ quality: QUALITY })
        : image.jpeg({ quality: QUALITY, mozjpeg: true })
  const { data, info } = await encoded.toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

let seen = 0
let missing = 0
const changed: string[] = []
const failed: string[] = []

for (let page = 1; ; page++) {
  const result = await payload.find({
    collection: 'media',
    depth: 0,
    limit: PAGE,
    page,
    sort: 'id',
    overrideAccess: true,
    select: { filename: true, mimeType: true },
  })

  for (const doc of result.docs) {
    seen++
    const { filename, mimeType } = doc
    // GIFs carry no EXIF, and re-encoding would flatten an animation.
    if (!filename || !mimeType || mimeType === 'image/gif') continue
    const key = `${PREFIX}/${filename}`
    try {
      const original = await readObject(key)
      if (!original) {
        missing++
        continue
      }
      const meta = await sharp(original).metadata()
      if (!meta.exif && !meta.xmp && !meta.iptc && (meta.orientation ?? 1) === 1) continue

      const what = [
        meta.exif && 'EXIF',
        meta.xmp && 'XMP',
        meta.iptc && 'IPTC',
        (meta.orientation ?? 1) !== 1 && `orientation ${meta.orientation}`,
      ]
        .filter(Boolean)
        .join(', ')
      console.log(`#${doc.id} ${key} — ${what}`)
      changed.push(publicBase ? mediaFileUrl(publicBase, filename, PREFIX) : key)
      if (!apply) continue

      await mkdir(path.dirname(path.join(backupDir!, key)), { recursive: true })
      await writeFile(path.join(backupDir!, key), original)
      const clean = await strip(original, mimeType)
      await s3.send(new PutObjectCommand({ Bucket: s3Bucket(), Key: key, Body: clean.data, ContentType: mimeType }))
      // Straight to the row: no hooks — the upload fields only, as the file now is.
      await payload.db.updateOne({
        collection: 'media',
        id: doc.id,
        data: { width: clean.width, height: clean.height, filesize: clean.data.length },
      })
    } catch (error) {
      failed.push(`#${doc.id} ${key}: ${(error as Error).message}`)
    }
  }

  if (!result.hasNextPage) break
}

console.log(`\nMedia: ${seen}, ${apply ? 'cleaned' : 'to clean'}: ${changed.length}, original missing in the bucket: ${missing}`)
if (failed.length > 0) {
  console.log(`Failed (${failed.length}) — check each: the backup is written first, then the file, then the row:`)
  for (const line of failed) console.log(`  ${line}`)
}
if (apply && changed.length > 0) {
  console.log('\nPurge these on Cloudflare (Caching → Purge Cache → Custom Purge), or the whole media zone:')
  for (const url of changed) console.log(`  ${url}`)
}
process.exit(failed.length > 0 ? 1 : 0)
