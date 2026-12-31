import { GetObjectCommand } from '@aws-sdk/client-s3'

import { logger, serializeError } from '@/lib/logger'
import { getS3Client, s3Bucket } from '@/lib/s3/client'

/** An uploaded photo as stored (Media), or null when it can't be read — an export goes on without it. */
export async function loadMediaFile(filename: string, prefix?: string | null): Promise<Buffer | null> {
  const key = [prefix, filename].filter(Boolean).join('/')
  try {
    const object = await getS3Client().send(new GetObjectCommand({ Bucket: s3Bucket(), Key: key }), {
      abortSignal: AbortSignal.timeout(30_000),
    })
    return object.Body ? Buffer.from(await object.Body.transformToByteArray()) : null
  } catch (error) {
    logger.warn('Photo left out of an export', { event: 'export.photo_unreadable', key, ...serializeError(error) })
    return null
  }
}
