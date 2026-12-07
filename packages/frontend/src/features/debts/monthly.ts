import type { Debt } from "../../api"

export interface Split {
  payment: number
  interest: number
  principal: number
}
export interface MonthlySplit extends Split {
  /** the parts that cost something this month, largest payment first */
  parts: (Split & { id: string; name: string })[]
}

const cents = (n: number) => Math.round(n * 100)

/** The next installment of a mortgage/loan split into interest and repayment, in all and per part; null when nothing is due. */
export function monthlySplit(debt: Debt): MonthlySplit | null {
  const parts = debt.parts
    .filter((p) => p.monthlyPayment > 0)
    .map((p) => ({ id: p.id, name: p.name, payment: p.monthlyPayment, interest: p.monthlyInterest, principal: p.monthlyPrincipal }))
    .sort((a, b) => b.payment - a.payment)
  if (parts.length === 0) return null
  const sum = (pick: (p: Split) => number) => parts.reduce((n, p) => n + cents(pick(p)), 0) / 100
  return { payment: sum((p) => p.payment), interest: sum((p) => p.interest), principal: sum((p) => p.principal), parts }
}
