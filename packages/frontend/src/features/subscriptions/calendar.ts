import type { DebtInstallment, Subscription } from "@argent/shared"
import { nameOf } from "./recurring"

/** What happens in one month: payments that came in, ones still to come and ones that did not. */
export interface CalendarEntry {
  date: string
  kind: "paid" | "expected" | "missed"
  /** the payment's own amount, or the usual one when still to come */
  amount: string
  name: string
  direction: "DBIT" | "CRDT"
  currency: string
  /** the mortgage or loan this is the installment of (or pays, for a recurring payment that matches one) */
  debt?: string
}

/** A recurring payment is taken to be a debt's installment when the amounts are this close... */
const SAME_AMOUNT = 0.02
/** ...and the days this near. */
const SAME_DAYS = 7
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000

/**
 * The entries of `month` (`YYYY-MM`) by date: confirmed recurring items, and the installments of mortgages
 * and loans (counted as done once their day has passed). An installment that the bank's own debit already
 * shows as a recurring payment is not listed twice: that entry gets the debt's name instead.
 */
export function monthEntries(subs: Subscription[], month: string, installments: DebtInstallment[] = [], today = ""): CalendarEntry[] {
  const inMonth = (date: string) => date.startsWith(month)
  const entries: CalendarEntry[] = subs
    .filter((s) => s.status === "confirmed")
    .flatMap((sub) => {
      const about = { name: nameOf(sub), direction: sub.direction, currency: sub.currency }
      return [
        ...(sub.recentPayments ?? []).filter((p) => inMonth(p.date)).map((p) => ({ ...about, date: p.date, kind: "paid" as const, amount: p.amount })),
        ...(sub.expectedDates ?? []).filter(inMonth).map((date) => ({
          ...about,
          date,
          // only the pending date can have been missed, not the ones after it
          kind: sub.state === "missed" && date === sub.nextExpectedDate ? ("missed" as const) : ("expected" as const),
          amount: sub.medianAmount,
        })),
      ]
    })

  for (const i of installments.filter((x) => inMonth(x.date))) {
    const amount = parseFloat(i.amount)
    const debit = entries.find(
      (e) =>
        !e.debt && e.direction === "DBIT" && e.currency === i.currency &&
        Math.abs(parseFloat(e.amount) - amount) <= amount * SAME_AMOUNT &&
        Math.abs(dayNumber(e.date) - dayNumber(i.date)) <= SAME_DAYS,
    )
    if (debit) debit.debt = i.name
    else entries.push({ date: i.date, kind: i.date <= today ? "paid" : "expected", amount: i.amount, name: i.name, direction: "DBIT", currency: i.currency, debt: i.name })
  }
  return entries.sort((a, b) => a.date.localeCompare(b.date) || a.amount.localeCompare(b.amount))
}

/** In and out of the month per currency, done and still to come (missed ones count in neither). */
export function monthTotals(entries: CalendarEntry[]) {
  const byCurrency = new Map<string, { out: { done: number; toCome: number }; in: { done: number; toCome: number } }>()
  for (const e of entries) {
    if (e.kind === "missed") continue
    const t = byCurrency.get(e.currency) ?? { out: { done: 0, toCome: 0 }, in: { done: 0, toCome: 0 } }
    const side = e.direction === "CRDT" ? t.in : t.out
    side[e.kind === "paid" ? "done" : "toCome"] += Math.round(parseFloat(e.amount) * 100)
    byCurrency.set(e.currency, t)
  }
  const money = (s: { done: number; toCome: number }) => ({ done: s.done / 100, toCome: s.toCome / 100 })
  return [...byCurrency].map(([currency, t]) => ({ currency, out: money(t.out), in: money(t.in) }))
}

/** The weeks of a month, Monday first; `null` for the days of the neighbouring months. */
export function monthWeeks(month: string): Array<Array<string | null>> {
  const [y, m] = month.split("-").map(Number) as [number, number]
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const days: Array<string | null> = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`),
  ]
  while (days.length % 7) days.push(null)
  return Array.from({ length: days.length / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7))
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number]
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7)
}
