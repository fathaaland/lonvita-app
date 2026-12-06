/* THIS FILE WAS GENERATED AUTOMATICALLY BY PAYLOAD. */
/* DO NOT MODIFY IT BECAUSE IT COULD BE REWRITTEN AT ANY TIME. */
import config from '@payload-config'
import '@payloadcms/next/css'
import {
  REST_DELETE,
  REST_GET,
  REST_OPTIONS,
  REST_PATCH,
  REST_POST,
  REST_PUT,
} from '@payloadcms/next/routes'

import { withIdempotency } from '@/lib/idempotency'

/** Longer than the project's default (Vercel → Settings → Functions): Payload's REST API, uploads included: a phone uploading a photo that is then resized (Media sizes). */
export const maxDuration = 60

export const GET = REST_GET(config)
const restPost = REST_POST(config)
/** Edited by hand (keep when Payload regenerates this file): a create sent twice with the same
 * Idempotency-Key answers once (lib/idempotency). Without the header it's Payload's own handler. */
export const POST: typeof restPost = (request, context) => withIdempotency(request, () => restPost(request, context))
export const DELETE = REST_DELETE(config)
export const PATCH = REST_PATCH(config)
export const PUT = REST_PUT(config)
export const OPTIONS = REST_OPTIONS(config)
