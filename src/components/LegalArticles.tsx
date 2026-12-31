import { afterOf, itemLetter, type LegalArticle } from '@/content/legal-text'

/** The articles of a legal document, numbered as the approved text is; each reachable at `#cl-<n>`. */
export function LegalArticles({ articles }: { articles: LegalArticle[] }) {
  return articles.map((article) => (
    <section
      key={article.number}
      id={`cl-${article.number}`}
      className="scroll-mt-24"
      aria-labelledby={`cl-${article.number}-nadpis`}
    >
      <h3 id={`cl-${article.number}-nadpis`} className="mb-2 mt-6 font-bold">
        {article.number}. {article.title}
      </h3>
      <div className="space-y-3">
        {article.clauses.map((clause, index) => (
          <div key={index}>
            <p>
              {article.number}.{index + 1}. {clause.lead && <strong>{clause.lead}</strong>} {clause.text}
            </p>
            {clause.items && (
              <ol className="mt-1 space-y-1">
                {clause.items.map((item, i) => (
                  <li key={item} className="!ml-0 flex !list-none gap-2 pl-5">
                    <span>{itemLetter(i)})</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ol>
            )}
            {clause.table && (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr>
                      {clause.table.head.map((cell) => (
                        <th key={cell} className="border-b p-2 text-left font-bold">
                          {cell}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {clause.table.rows.map((row) => (
                      <tr key={row[0]}>
                        {row.map((cell, i) => (
                          <td key={i} className="border-b p-2 align-top">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {afterOf(clause).map((text) => (
              <p key={text} className="mt-2">
                {text}
              </p>
            ))}
          </div>
        ))}
      </div>
    </section>
  ))
}
