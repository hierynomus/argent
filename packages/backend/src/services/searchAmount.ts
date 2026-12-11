/**
 * The amount a search text stands for, if it is one: "12,50", "€ 1.234,56", "1,234.56", "-40". A separator
 * followed by one or two digits is the decimal one, any other separates thousands. Amounts are stored without
 * a sign, so the sign is dropped. Returns a 2-decimal string, or null for anything that is not an amount.
 */
export function searchAmount(text: string): string | null {
  const s = text.replace(/[\s€$£]/g, "").replace(/^[+-]/, "")
  const m = /^(\d{1,3}(?:([.,])\d{3}(?:\2\d{3})*)?|\d+)(?:([.,])(\d{1,2}))?$/.exec(s)
  if (!m) return null
  const [, whole, thousands, decimal, fraction] = m
  if (thousands && thousands === decimal) return null
  const digits = whole!.replace(/[.,]/g, "")
  if (digits.length > 13) return null // larger than the column holds
  return `${digits}.${(fraction ?? "").padEnd(2, "0")}`
}
