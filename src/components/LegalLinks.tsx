import Link from 'next/link'

/** The public documents, within reach from every page — not only from the sign-up form. */
export function LegalLinks() {
  return (
    <nav
      aria-label="Právní informace"
      className="flex flex-wrap justify-center gap-x-5 gap-y-1 px-4 py-6 text-sm text-muted-foreground print:hidden"
    >
      <Link href="/podminky" className="underline-offset-2 hover:underline">
        Podmínky užívání
      </Link>
      <Link href="/zasady-ochrany-osobnich-udaju" className="underline-offset-2 hover:underline">
        Zásady ochrany osobních údajů
      </Link>
      <Link href="/zpracovatelske-podminky" className="underline-offset-2 hover:underline">
        Zpracovatelské podmínky
      </Link>
    </nav>
  )
}
