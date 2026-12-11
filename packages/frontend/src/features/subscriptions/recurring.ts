import type { Subscription } from "@argent/shared"
import { fmtDate, fmtSignedAmount } from "../../lib/format"

export const nameOf = (s: Subscription) => s.name ?? s.counterpartyName ?? s.counterpartyIban ?? "—"
/** what the item is matched on, shown under its name */
export const matchedOn = (s: Subscription) => s.counterpartyIban ?? "No IBAN, matched on name"
export const amountOf = (s: Subscription) => fmtSignedAmount(s.medianAmount, s.direction, s.currency)
export const amountColor = (direction: string) =>
  direction === "CRDT" ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"

/** A warning for an item that did not come when it should have; null otherwise. */
export function lateNote(s: Subscription): string | null {
  if (!s.nextExpectedDate) return null
  if (s.state === "missed") return `Missed: expected ${fmtDate(s.nextExpectedDate)}`
  if (s.state === "stopped") return `Stopped? Nothing since ${fmtDate(s.lastSeenDate ?? s.nextExpectedDate)}`
  return null
}
