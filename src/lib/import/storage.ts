import { randomUUID } from 'node:crypto'

import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'

import { getS3Client, s3Bucket } from '@/lib/s3/client'

import { IMPORT_LIMITS, type ImportFileType } from './contracts'
import { ImportFetchError, sniffFileType } from './fetch'

/** Uploaded programs wait here for the worker only — removed once read (import-events processor).
 * The random segment keeps them out of reach of anyone guessing keys on a public bucket. */
const IMPORTS_PREFIX = 'imports'

export const importFileKey = (fileName: string): string =>
  `${IMPORTS_PREFIX}/${randomUUID()}/${fileName.replace(/[^\w.-]+/g, '_').slice(-80) || 'soubor'}`

export async function uploadImportFile(
  key: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  await getS3Client().send(
    new PutObjectCommand({ Bucket: s3Bucket(), Key: key, Body: body, ContentType: contentType }),
  )
}

/**
 * The stored program, checked again on the way out: the upload route already capped its size and
 * read its type from its bytes, but the job only carries the key and a declared type — a changed
 * object or a forged job must not hand the AI something else or something huge.
 */
export async function downloadImportFile(key: string, mimeType: ImportFileType): Promise<Buffer> {
  const result = await getS3Client().send(new GetObjectCommand({ Bucket: s3Bucket(), Key: key }))
  const tooLarge = () => new ImportFetchError('Soubor je větší než 4 MB.', 'too_large')
  if ((result.ContentLength ?? 0) > IMPORT_LIMITS.fileMaxBytes) {
    ;(result.Body as { destroy?: () => void } | undefined)?.destroy?.()
    throw tooLarge()
  }
  const data = Buffer.from(await result.Body!.transformToByteArray())
  if (data.byteLength > IMPORT_LIMITS.fileMaxBytes) throw tooLarge()
  if (sniffFileType(data) !== mimeType) {
    throw new ImportFetchError('Soubor neodpovídá svému typu — nahrajte ho prosím znovu.', 'unsupported_type')
  }
  return data
}

export async function deleteImportFile(key: string): Promise<void> {
  await getS3Client().send(new DeleteObjectCommand({ Bucket: s3Bucket(), Key: key }))
}
