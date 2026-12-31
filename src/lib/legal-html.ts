import { afterOf, itemLetter, type LegalArticle } from '@/content/legal-text'
import { PROCESSING_TERMS } from '@/content/processing-terms'
import { TERMS_ANNEX, TERMS_PARTS } from '@/content/terms-of-use'

import {
  PROCESSING_TERMS_EFFECTIVE_FROM,
  PROCESSING_TERMS_VERSION,
  TERMS_EFFECTIVE_FROM,
  TERMS_VERSION,
  type LegalAttachment,
} from './legal'

const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const articleHtml = (article: LegalArticle): string =>
  `<h3>${article.number}. ${esc(article.title)}</h3>` +
  article.clauses
    .map(
      (clause, index) =>
        `<p>${article.number}.${index + 1}. ${clause.lead ? `<strong>${esc(clause.lead)}</strong> ` : ''}${esc(clause.text)}</p>` +
        (clause.items ?? []).map((item, i) => `<p class="item">${itemLetter(i)}) ${esc(item)}</p>`).join('') +
        (clause.table
          ? `<table><tr>${clause.table.head.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>` +
            `${clause.table.rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`
          : '') +
        afterOf(clause)
          .map((text) => `<p>${esc(text)}</p>`)
          .join(''),
    )
    .join('')

const page = (title: string, version: string, effectiveFrom: string, body: string): string =>
  `<!doctype html><html lang="cs"><head><meta charset="utf-8"><title>${esc(title)}</title><style>` +
  'body{max-width:44rem;margin:2rem auto;padding:0 1rem;font:16px/1.6 Arial,sans-serif;color:#2e2e2e}' +
  '.item{margin-left:1.5rem}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ccc;padding:.4rem;text-align:left}' +
  `</style></head><body><h1>${esc(title)}</h1><p>Verze ${esc(version)}, účinné od ${esc(effectiveFrom)}</p>${body}</body></html>`

/**
 * A legal document as one self-contained file — what the confirmation e-mail carries, so the person
 * keeps the very text they accepted (§ 1827 občanského zákoníku, Podmínky užívání čl. 4.1).
 */
export function legalAttachment(document: LegalAttachment): { filename: string; html: string } {
  if (document === 'processing_terms') {
    return {
      filename: `lonvita-zpracovatelske-podminky-${PROCESSING_TERMS_VERSION}.html`,
      html: page(
        'Zpracovatelské podmínky platformy Lonvita',
        PROCESSING_TERMS_VERSION,
        PROCESSING_TERMS_EFFECTIVE_FROM,
        PROCESSING_TERMS.map(articleHtml).join(''),
      ),
    }
  }
  return {
    filename: `lonvita-podminky-uzivani-${TERMS_VERSION}.html`,
    html: page(
      'Podmínky užívání platformy Lonvita',
      TERMS_VERSION,
      TERMS_EFFECTIVE_FROM,
      TERMS_PARTS.map((part) => `<h2>${part.letter}. ${esc(part.title)}</h2>${part.articles.map(articleHtml).join('')}`).join(
        '',
      ) + `<h2>${esc(TERMS_ANNEX.title)}</h2>${TERMS_ANNEX.lines.map((l) => `<p>${esc(l).replace(/\n/g, '<br>')}</p>`).join('')}`,
    ),
  }
}
