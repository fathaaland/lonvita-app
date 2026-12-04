import { getPayload } from 'payload'

import config from '@payload-config'
import { escapeEmailHtml } from '@/lib/email/layout'
import { revokeMarketingConsent, UNSUBSCRIBE_PATH, verifyUnsubscribeToken } from '@/lib/email/unsubscribe'
import { logger, serializeError } from '@/lib/logger'

/**
 * Signing off "Novinky a tipy na akce" without signing in (lib/email/unsubscribe).
 *
 * GET  /api/account/unsubscribe?u=<userId>&t=<token> → a page with one button (a link scanner that
 *      opens every link of an e-mail mustn't sign anyone off)
 * POST the same address → revokes the marketing consent. This is also what a mail client's own
 *      button sends (List-Unsubscribe-Post: List-Unsubscribe=One-Click), so it needs nothing else.
 */
const page = (title: string, inner: string, status = 200) =>
  new Response(
    `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeEmailHtml(title)}</title></head>` +
      `<body style="margin:0;background:#F0EBE5;font-family:'DM Sans',Arial,Helvetica,sans-serif;color:#2E2E2E;">` +
      `<main style="max-width:520px;margin:48px auto;padding:28px 32px;background:#fff;border-top:4px solid #C175C2;font-size:17px;line-height:1.6;">` +
      `<p style="margin:0 0 18px;font-size:22px;font-weight:700;">Lonvita</p><h1 style="font-size:20px;margin:0 0 12px;">${escapeEmailHtml(title)}</h1>${inner}</main></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  )

const appLink = (path: string, label: string) => {
  const app = process.env.NEXT_PUBLIC_APP_URL
  return app ? `<a href="${app}${path}" style="color:#9B4D9D;">${label}</a>` : label
}

const invalid = () =>
  page(
    'Odkaz nefunguje',
    `<p>Odkaz pro odhlášení je neúplný nebo neplatný. E-maily s tipy na akce si můžete vypnout v ${appLink('/profil', 'Profilu')}.</p>`,
    400,
  )

const params = (request: Request) => {
  const url = new URL(request.url)
  return { userId: url.searchParams.get('u'), token: url.searchParams.get('t') }
}

export async function GET(request: Request) {
  const { userId, token } = params(request)
  if (!verifyUnsubscribeToken(userId, token)) return invalid()
  const action = `${UNSUBSCRIBE_PATH}?u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token!)}`
  return page(
    'Odhlásit tipy na akce',
    `<p>Opravdu už nechcete dostávat e-maily „Novinky a tipy na akce“? Ostatní e-maily (o akcích, na které jste přihlášeni) vám chodit budou dál.</p>` +
      `<form method="post" action="${escapeEmailHtml(action)}"><button type="submit" style="padding:13px 26px;font-size:17px;font-weight:700;color:#fff;background:#AF4EB1;border:0;border-radius:6px;cursor:pointer;">Odhlásit odběr</button></form>`,
  )
}

export async function POST(request: Request) {
  const { userId, token } = params(request)
  if (!verifyUnsubscribeToken(userId, token)) return invalid()
  try {
    const payload = await getPayload({ config })
    const revoked = await revokeMarketingConsent(payload, userId)
    logger.info('Marketing e-mails unsubscribed', { event: 'email.marketing_unsubscribed', userId, revoked })
  } catch (error) {
    logger.error('Unsubscribe failed', { event: 'email.marketing_unsubscribe_failed', userId, ...serializeError(error) })
    return page('Něco se pokazilo', '<p>Odhlášení se nepovedlo. Zkuste to prosím za chvíli znovu.</p>', 500)
  }
  return page(
    'Odhlášeno',
    `<p>E-maily s tipy na akce vám už posílat nebudeme. Kdybyste si to rozmysleli, zapnete si je v ${appLink('/profil', 'Profilu')}.</p>`,
  )
}
