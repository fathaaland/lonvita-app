import config from '@payload-config'
import { NextResponse } from 'next/server'
import { getPayload } from 'payload'
import { Resend, type WebhookEventPayload } from 'resend'

import { bodyError, DEFAULT_MAX_BODY_BYTES } from '@/lib/api/body'
import { applyDeliverabilityChange, deliverabilityChangeOf } from '@/lib/email/deliverability'
import { logger, serializeError } from '@/lib/logger'

/**
 * POST /api/webhooks/resend — Resend reports an address it stopped (or started again) delivering to
 * (lib/email/deliverability). Set up in Resend → Webhooks for `suppression.added`,
 * `suppression.removed` and `email.suppressed`, with its signing secret in RESEND_WEBHOOK_SECRET.
 *
 * Only what carries a valid signature is read. Anything but a 2xx makes Resend try again for a day,
 * so an event we don't act on is a 200 and only our own failure is a 5xx.
 */
export async function POST(request: Request) {
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET?.trim()
  if (!webhookSecret) {
    logger.error('Resend webhook called without RESEND_WEBHOOK_SECRET', { event: 'email.webhook_not_configured' })
    return NextResponse.json({ error: 'Příjem událostí není nastavený.', code: 'not_configured' }, { status: 503 })
  }

  // Not parseJsonBody: the signature covers the exact bytes, so they are checked before any parsing.
  if (Number(request.headers.get('content-length')) > DEFAULT_MAX_BODY_BYTES) return tooLarge()
  const body = await request.text()
  if (Buffer.byteLength(body) > DEFAULT_MAX_BODY_BYTES) return tooLarge()

  let event: WebhookEventPayload
  try {
    // Checks the timestamp too (five minutes), so a captured request can't be replayed later.
    // The key is never used: verifying makes no call, but the client won't be built without one.
    event = new Resend(process.env.RESEND_API_KEY || 'unused').webhooks.verify({
      payload: body,
      headers: {
        id: request.headers.get('svix-id') ?? '',
        timestamp: request.headers.get('svix-timestamp') ?? '',
        signature: request.headers.get('svix-signature') ?? '',
      },
      webhookSecret,
    })
  } catch {
    logger.warn('Resend webhook signature refused', { event: 'email.webhook_bad_signature' })
    return NextResponse.json({ error: 'Neplatný podpis.', code: 'bad_signature' }, { status: 401 })
  }

  try {
    const change = deliverabilityChangeOf(event)
    if (change) await applyDeliverabilityChange(await getPayload({ config }), change)
  } catch (error) {
    logger.error('Resend webhook not processed', {
      event: 'email.webhook_failed',
      type: event.type,
      ...serializeError(error),
    })
    return NextResponse.json({ error: 'Událost se nepodařilo zpracovat.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

const tooLarge = () => bodyError(413, 'Požadavek je příliš velký.', 'body_too_large')
