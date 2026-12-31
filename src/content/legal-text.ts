/** The shape of the legal documents kept as content (terms-of-use, processing-terms) — articles
 * numbered in order, their clauses by their place in the article ("12.2"). */
export type LegalClause = {
  /** The clause's opening — its name, or the term it defines. Empty when it has none. */
  lead: string
  text: string
  /** a), b), c)… */
  items?: string[]
  table?: { head: string[]; rows: string[][] }
  /** What follows the list. */
  after?: string | string[]
}
export type LegalArticle = { number: number; title: string; clauses: LegalClause[] }
export type LegalPart = { letter: string; title: string; articles: LegalArticle[] }

export const afterOf = (clause: LegalClause): string[] =>
  clause.after === undefined ? [] : Array.isArray(clause.after) ? clause.after : [clause.after]

/** "a", "b"… of the n-th item. */
export const itemLetter = (index: number): string => String.fromCharCode(97 + index)
