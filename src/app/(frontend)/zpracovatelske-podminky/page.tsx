import { LegalArticles } from '@/components/LegalArticles'
import { LegalDocument } from '@/components/LegalDocument'
import { PROCESSING_TERMS } from '@/content/processing-terms'
import { PROCESSING_TERMS_EFFECTIVE_FROM, PROCESSING_TERMS_VERSION } from '@/lib/legal'

import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Zpracovatelské podmínky' }

/** The processing terms (GDPR čl. 28) word for word (content/processing-terms). */
export default function ProcessingTermsPage() {
  return (
    <LegalDocument
      title="Zpracovatelské podmínky platformy Lonvita"
      version={PROCESSING_TERMS_VERSION}
      effectiveFrom={PROCESSING_TERMS_EFFECTIVE_FROM}
    >
      <p>Platí pro obce a pořadatele, jejichž jménem Lonvita zpracovává osobní údaje.</p>
      <LegalArticles articles={PROCESSING_TERMS} />
    </LegalDocument>
  )
}
