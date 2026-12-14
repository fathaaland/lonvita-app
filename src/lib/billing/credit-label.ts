/** A share of the AI credit as an obec reads it — "4,2 %"; a use too small to show is not shown as none. */
export const creditPercentLabel = (percent: number): string =>
  percent > 0 && percent < 0.1 ? '< 0,1 %' : `${percent.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} %`

/** "$71.37" — for the platform alone. */
export const usd = (amount: number): string => `$${amount.toFixed(2)}`
