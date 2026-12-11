import type { RecurringState } from "@argent/shared"
import { addDays, addMonths, daysBetween } from "../lib/dates"

/** Pure rules about recurring payments and income: who it is, when the next one is due, whether it is late. */

const MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, yearly: 12 }

/** The `n`th date after `from`. Monthly and longer patterns keep their day of the month; others count days. */
export function stepDate(from: string, intervalDays: number, intervalLabel: string | null, n = 1): string {
  const months = MONTHS[intervalLabel ?? ""]
  return months ? addMonths(from, months * n) : addDays(from, intervalDays * n)
}

/** A card payment's merchant as it is compared: case, spacing and loose numbers (store, terminal) ignored. */
export function normalizeMerchant(name: string): string {
  const words = name.toLowerCase().split(/\s+/).filter(Boolean)
  const named = words.filter((w) => !/^[#*]?\d+$/.test(w))
  return (named.length > 0 ? named : words).join(" ")
}

/** Who a transaction is with: the IBAN, else the merchant name. Null when neither is known. */
export function counterpartyKey(tx: { counterpartyIban: string | null; counterpartyName: string | null }): string | null {
  if (tx.counterpartyIban) return `iban:${tx.counterpartyIban}`
  return tx.counterpartyName ? `name:${normalizeMerchant(tx.counterpartyName)}` : null
}

export const subscriptionKey = (s: { counterpartyIban: string | null; matchName: string | null }) =>
  s.counterpartyIban ? `iban:${s.counterpartyIban}` : `name:${s.matchName ?? ""}`

/** How many days a payment may be late before it counts as missed (weekends, holidays, collection dates). */
export const graceDays = (intervalDays: number) => Math.min(Math.max(3, Math.round(intervalDays * 0.15)), 14)

interface Schedule {
  isActive: boolean
  intervalDays: number | null
  intervalLabel: string | null
  lastSeenDate: string | null
}

/**
 * Where a recurring item stands on `today`. `importedUntil` is the account's newest transaction: without
 * anything after the due date, a payment is not missed, we just have not heard yet.
 */
export function recurringState(s: Schedule, importedUntil: string | null, today: string): RecurringState {
  if (!s.isActive) return "inactive"
  if (!s.lastSeenDate || !s.intervalDays) return "expected"
  const grace = graceDays(s.intervalDays)
  const latest = addDays(stepDate(s.lastSeenDate, s.intervalDays, s.intervalLabel), grace)
  if (latest >= today || !importedUntil || importedUntil <= latest) return "expected"
  return daysBetween(s.lastSeenDate, importedUntil) > 2 * s.intervalDays + grace ? "stopped" : "missed"
}

const HORIZON_DAYS = 400

/** The next date (even when it has passed) and the later ones still to come, up to about 13 months ahead. */
export function expectedDates(s: Schedule, state: RecurringState, today: string): string[] {
  if (state === "inactive" || state === "stopped" || !s.lastSeenDate || !s.intervalDays || s.intervalDays < 1) return []
  const end = addDays(today, HORIZON_DAYS)
  const dates = [stepDate(s.lastSeenDate, s.intervalDays, s.intervalLabel)]
  for (let n = 2; ; n++) {
    const date = stepDate(s.lastSeenDate, s.intervalDays, s.intervalLabel, n)
    if (date > end) return dates
    if (date >= today) dates.push(date)
  }
}
