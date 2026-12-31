import Link from 'next/link'

import { LegalArticles } from '@/components/LegalArticles'
import { LegalDocument } from '@/components/LegalDocument'
import { TERMS_ANNEX, TERMS_PARTS } from '@/content/terms-of-use'
import { TERMS_EFFECTIVE_FROM, TERMS_VERSION } from '@/lib/legal'

import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Podmínky užívání' }

const link = 'underline underline-offset-2'

/** The terms word for word (content/terms-of-use), numbered as the approved document is. */
export default function TermsPage() {
  return (
    <LegalDocument title="Podmínky užívání platformy Lonvita" version={TERMS_VERSION} effectiveFrom={TERMS_EFFECTIVE_FROM}>
      <p>
        Jak zpracováváme osobní údaje, popisují{' '}
        <Link href="/zasady-ochrany-osobnich-udaju" className={link}>
          Zásady ochrany osobních údajů
        </Link>
        . Formulář pro odstoupení od smlouvy je v{' '}
        <a href="#priloha-1" className={link}>
          příloze č. 1
        </a>
        .
      </p>

      <nav aria-label="Obsah podmínek" className="rounded-xl border p-4 text-sm print:hidden">
        {TERMS_PARTS.map((part) => (
          <div key={part.letter} className="mt-3 first:mt-0">
            <p className="font-bold">
              {part.letter}. {part.title}
            </p>
            <ol className="mt-1 space-y-1">
              {part.articles.map((article) => (
                <li key={article.number} className="!ml-0 !list-none">
                  <a href={`#cl-${article.number}`} className={link}>
                    {article.number}. {article.title}
                  </a>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </nav>

      {TERMS_PARTS.map((part) => (
        <section key={part.letter}>
          <h2>
            {part.letter}. {part.title}
          </h2>
          <LegalArticles articles={part.articles} />
        </section>
      ))}

      <section id="priloha-1" className="scroll-mt-24 print:break-before-page">
        <h2>{TERMS_ANNEX.title}</h2>
        <div className="space-y-3">
          {TERMS_ANNEX.lines.map((line, index) => (
            <p key={index} className="whitespace-pre-line break-words">
              {line}
            </p>
          ))}
        </div>
      </section>
    </LegalDocument>
  )
}
