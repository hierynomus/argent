import type { TransactionWithDetails } from "@argent/shared"

/**
 * If every selected transaction is a (non-transfer) payment to the same counterparty on the same
 * account, that pair is what a subscription would be created for; otherwise there is no target.
 */
export function subscriptionTargetOf(rows: TransactionWithDetails[], selected: ReadonlySet<string>) {
  const eligible = rows.filter((r) => selected.has(r.id) && r.counterpartyIban && !r.transferPeerId)
  if (eligible.length === 0) return null
  const first = eligible[0]
  const same = eligible.every((r) => r.accountId === first.accountId && r.counterpartyIban === first.counterpartyIban)
  if (!same) return null
  return { accountId: first.accountId, counterpartyIban: first.counterpartyIban!, counterpartyName: first.counterpartyName }
}

/** What the selected rows add up to (money out is negative), per currency, with the average of each. */
export function selectionTotals(rows: TransactionWithDetails[]) {
  const byCurrency = new Map<string, { cents: number; count: number }>()
  for (const r of rows) {
    const t = byCurrency.get(r.currency) ?? { cents: 0, count: 0 }
    t.cents += (r.creditDebitIndicator === "CRDT" ? 1 : -1) * Math.round(parseFloat(r.amount) * 100)
    t.count += 1
    byCurrency.set(r.currency, t)
  }
  return [...byCurrency].map(([currency, t]) => ({ currency, count: t.count, total: t.cents / 100, average: Math.round(t.cents / t.count) / 100 }))
}
