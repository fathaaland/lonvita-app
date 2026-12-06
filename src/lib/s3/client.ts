import { S3Client, type S3ClientConfig } from '@aws-sdk/client-s3'

export const s3ClientConfig: S3ClientConfig = {
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  },
  region: process.env.S3_REGION!,
  endpoint: process.env.S3_ENDPOINT,
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
}

let client: S3Client | undefined

/** One client per process for our own reads and writes (the media uploads go through Payload's). */
export const getS3Client = (): S3Client => {
  client ??= new S3Client(s3ClientConfig)
  return client
}

export const s3Bucket = (): string => process.env.S3_BUCKET!

/**
 * Where browsers load the media files from, when the bucket has a public address of its own (R2's
 * custom domain, a CloudFront distribution in front of S3): MEDIA_PUBLIC_URL, no trailing slash, e.g.
 * https://media.lonvita.cz. Every photo then comes from the CDN instead of passing through a function
 * of ours (/api/media/file) and a read from the bucket each time it is shown. The files are public
 * already (Media's read access lets static files through), so nothing is opened that wasn't.
 * The CDN should cache them for long (Cloudflare cache rule: Edge TTL a year) — an upload never
 * changes a file in place, a new photo is a new name. Unset: served through Payload, as before.
 */
export const mediaPublicUrl = (): string | null => {
  const raw = process.env.MEDIA_PUBLIC_URL?.trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' || process.env.NODE_ENV !== 'production' ? url.href.replace(/\/+$/, '') : null
  } catch {
    return null
  }
}

/** The public URL of one stored file — the object key as the storage plugin wrote it. */
export const mediaFileUrl = (base: string, filename: string, prefix?: string): string =>
  `${base}/${[prefix, filename].filter(Boolean).map((part) => String(part).split('/').map(encodeURIComponent).join('/')).join('/')}`
