import type { Subscription } from "@argent/shared"

/** What happens in one month: payments that came in, ones still to come and ones that did not. */
export interface CalendarEntry {
  date: string
  kind: "paid" | "expected" | "missed"
  /** the payment's own amount, or the usual one when still to come */
  amount: string
  sub: Subscription
}

/** The entries of `month` (`YYYY-MM`) for confirmed items, by date. */
export function monthEntries(subs: Subscription[], month: string): CalendarEntry[] {
  const inMonth = (date: string) => date.startsWith(month)
  return subs
    .filter((s) => s.status === "confirmed")
    .flatMap((sub) => [
      ...(sub.recentPayments ?? []).filter((p) => inMonth(p.date)).map((p) => ({ date: p.date, kind: "paid" as const, amount: p.amount, sub })),
      ...(sub.expectedDates ?? []).filter(inMonth).map((date) => ({
        date,
        // only the pending date can have been missed, not the ones after it
        kind: sub.state === "missed" && date === sub.nextExpectedDate ? ("missed" as const) : ("expected" as const),
        amount: sub.medianAmount,
        sub,
      })),
    ])
    .sort((a, b) => a.date.localeCompare(b.date) || a.amount.localeCompare(b.amount))
}

/** In and out of the month per currency, done and still to come (missed ones count in neither). */
export function monthTotals(entries: CalendarEntry[]) {
  const byCurrency = new Map<string, { out: { done: number; toCome: number }; in: { done: number; toCome: number } }>()
  for (const e of entries) {
    if (e.kind === "missed") continue
    const t = byCurrency.get(e.sub.currency) ?? { out: { done: 0, toCome: 0 }, in: { done: 0, toCome: 0 } }
    const side = e.sub.direction === "CRDT" ? t.in : t.out
    side[e.kind === "paid" ? "done" : "toCome"] += Math.round(parseFloat(e.amount) * 100)
    byCurrency.set(e.sub.currency, t)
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
