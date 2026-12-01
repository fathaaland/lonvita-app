/**
 * The look every e-mail of the app shares, after the approved templates ("E-maily", 10. 11. 2026):
 * greeting, text, a box of facts, one button, "Tým Lonvity" and a footer. `composeEmail` builds a
 * whole e-mail where it is written; `renderEmail`, as it goes out, puts a bare fragment (an e-mail
 * without a template, a job queued earlier) into the same frame. Inline styles only (mail clients
 * drop stylesheets), large type for older readers. SMS are the opposite — as short as they get
 * (lib/billing/sms).
 */
/** The brand of the app (globals.css) and of the templates: orchid on ivory, graphite text. */
const C = {
  orchid: '#C175C2', // --brand-purple: the rule of the box, the accent
  button: '#AF4EB1', // --primary: white text on it clears WCAG AA
  plum: '#9B4D9D', // --brand-purple-dark: links
  ivory: '#F9EFE7', // --brand-ivory: the box of facts
  sand: '#F0EBE5', // --brand-sand-pale: around the e-mail
  rule: '#E3D9CF',
  text: '#2E2E2E', // --brand-graphite
  muted: '#5E5E5E',
}
const FONT = "'DM Sans',Arial,Helvetica,sans-serif"
const P = `margin:0 0 16px;font-family:${FONT};font-size:17px;line-height:1.6;color:${C.text};`
const COMPANY = `Lonvita platform s.r.o. · <a href="mailto:info@lonvita.cz" style="color:${C.plum};">info@lonvita.cz</a> · <a href="https://www.lonvita.cz" style="color:${C.plum};">www.lonvita.cz</a>`

export const escapeEmailHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? ''

/** One piece of the text. Everything given as a string is plain text — escaped here. */
export type EmailBlock =
  | string
  /** The box of "label: value" lines; a line without a value is left out. */
  | { facts: [label: string, value: string | null | undefined][] }
  | { list: string[] }
  /** Someone's own words. */
  | { quote: string }
  /** The one thing to do. A path into the app; left out when the app's address isn't configured. */
  | { button: [label: string, path: string] }

export type EmailFooter =
  /** Can be switched off in the profile. `obec` names whose platform it is, when known. */
  | { kind: 'settings'; obec?: string | null }
  /** About an event the reader signed up for — sent whatever their settings say. */
  | { kind: 'critical' }
  | { kind: 'password' }
  | { kind: 'company' }

/** A table, so Outlook draws the button too. */
const buttonHtml = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr>` +
  `<td bgcolor="${C.button}" style="background:${C.button};border-radius:6px;">` +
  `<a href="${href}" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:17px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:6px;">${label}</a>` +
  `</td></tr></table>`

/** The templates' box: ivory, an orchid rule on the left. */
const boxHtml = (inner: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px;"><tr>` +
  `<td bgcolor="${C.ivory}" style="background:${C.ivory};border-left:4px solid ${C.orchid};padding:14px 18px;font-family:${FONT};font-size:17px;line-height:1.7;color:${C.text};">${inner}</td>` +
  `</tr></table>`

const quoteHtml = `<blockquote style="margin:4px 0 20px;padding:12px 18px;border-left:4px solid ${C.orchid};background:${C.ivory};font-family:${FONT};font-size:17px;line-height:1.6;color:${C.text};">`

const multiline = (text: string) => escapeEmailHtml(text).replace(/\n/g, '<br/>')

export function blockHtml(block: EmailBlock): string {
  if (typeof block === 'string') return block ? `<p style="${P}">${multiline(block)}</p>` : ''
  if ('facts' in block) {
    const rows = block.facts.flatMap(([label, value]) =>
      value ? [`<strong>${escapeEmailHtml(label)}:</strong> ${multiline(value)}`] : [],
    )
    return rows.length > 0 ? boxHtml(rows.join('<br/>')) : ''
  }
  if ('list' in block) {
    return block.list.length > 0
      ? `<ul style="margin:0 0 16px;padding-left:22px;font-family:${FONT};font-size:17px;line-height:1.6;color:${C.text};">${block.list.map((item) => `<li style="margin:0 0 6px;">${escapeEmailHtml(item)}</li>`).join('')}</ul>`
      : ''
  }
  if ('quote' in block) return `${quoteHtml}${multiline(block.quote)}</blockquote>`
  const [label, path] = block.button
  if (/^https?:/.test(path)) return buttonHtml(escapeEmailHtml(path), escapeEmailHtml(label))
  return appUrl() ? buttonHtml(`${appUrl()}${path}`, escapeEmailHtml(label)) : ''
}

function footerHtml(footer: EmailFooter): string {
  const lines: string[] = []
  if (footer.kind === 'settings') {
    const profile = appUrl() ? `<a href="${appUrl()}/profil" style="color:${C.plum};">Profilu</a>` : 'Profilu'
    const whose = footer.obec ? `, komunitní platforma obce ${escapeEmailHtml(footer.obec)}` : ''
    lines.push(`Tento e-mail vám posílá Lonvita${whose}. Které e-maily vám chodí, si nastavíte v aplikaci v ${profile}, část Notifikace.`)
  }
  if (footer.kind === 'critical') {
    lines.push('Tento e-mail posíláme vždy, protože se týká akce, na kterou jste přihlášeni. V nastavení ho vypnout nejde.')
  }
  if (footer.kind === 'password') {
    lines.push('Pokud jste o nové heslo nežádali, e-mail můžete ignorovat. Vaše heslo zůstává beze změny.')
  }
  lines.push(COMPANY)
  return lines.join('<br/>')
}

/** A bare `<p>` (a fragment written before the templates) gets the same type as the rest. */
const styled = (html: string) => html.replace(/<p>/g, `<p style="${P}">`)

function frame({ title, preheader, content, footer }: { title: string; preheader?: string; content: string; footer: EmailFooter }) {
  const hidden = preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeEmailHtml(preheader)}</div>\n`
    : ''
  return `<!doctype html>
<html lang="cs">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeEmailHtml(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700&display=swap" rel="stylesheet"></head>
<body style="margin:0;padding:0;background:${C.sand};">
${hidden}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.sand}" style="background:${C.sand};"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;background:#ffffff;border-top:4px solid ${C.orchid};">
<tr><td style="padding:22px 32px 18px;border-bottom:1px solid ${C.rule};font-family:${FONT};font-size:22px;font-weight:700;letter-spacing:-0.2px;color:${C.text};">Lonvita</td></tr>
<tr><td style="padding:28px 32px 8px;font-family:${FONT};font-size:17px;line-height:1.6;color:${C.text};">
${styled(content)}
<p style="${P}margin-top:24px;">Tým Lonvity</p>
</td></tr>
<tr><td style="padding:18px 32px 24px;border-top:1px solid ${C.rule};font-family:${FONT};font-size:13px;line-height:1.6;color:${C.muted};">${footerHtml(footer)}</td></tr>
</table>
</td></tr></table>
</body>
</html>`
}

/** A whole e-mail after its template. Falsy blocks are left out, so a condition can stand in line. */
export function composeEmail(
  subject: string,
  {
    preheader,
    blocks,
    footer = { kind: 'settings' },
  }: { preheader?: string; blocks: (EmailBlock | false | null | undefined)[]; footer?: EmailFooter },
): { subject: string; body: string } {
  const content = ['Dobrý den,', ...blocks].map((block) => (block ? blockHtml(block) : '')).join('')
  return { subject, body: frame({ title: subject, preheader, content, footer }) }
}

/** `body` with a button to the notification's page — unless it links somewhere on its own. */
export function withAppButton(body: string, link: string | undefined): string {
  if (!appUrl() || !link || body.includes('<a ')) return body
  return `${body}<p><a href="${appUrl()}${link}">Otevřít v Lonvitě</a></p>`
}

/** What goes out: a composed e-mail as it is, a bare fragment inside the same frame. */
export function renderEmail(subject: string, body: string): string {
  if (body.startsWith('<!doctype')) return body
  const content = body
    // A link alone in its paragraph is what the reader is meant to do — a button.
    .replace(/<p><a href="([^"]*)">([^<]*)<\/a><\/p>/g, (_, href, label) => buttonHtml(href, label))
    .replace(/<blockquote>/g, quoteHtml)
  const greeting = content.includes('Dobrý den') ? '' : `<p style="${P}">Dobrý den,</p>`
  return frame({ title: subject.replace(/^Lonvita:\s*/, ''), content: `${greeting}${content}`, footer: { kind: 'settings' } })
}
