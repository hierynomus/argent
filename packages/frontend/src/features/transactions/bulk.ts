import type { TransactionWithDetails } from "@argent/shared"

/**
 * If every selected transaction (transfers aside) is with the same counterparty, in the same direction, on the
 * same account, that is what a recurring item would be created for; otherwise there is no target.
 * Card payments have no IBAN and are matched on the name.
 */
export function subscriptionTargetOf(rows: TransactionWithDetails[], selected: ReadonlySet<string>) {
  const eligible = rows.filter((r) => selected.has(r.id) && (r.counterpartyIban || r.counterpartyName) && !r.transferPeerId)
  const first = eligible[0]
  if (!first) return null
  const who = (r: TransactionWithDetails) => r.counterpartyIban ?? r.counterpartyName!.toLowerCase()
  const same = eligible.every((r) => r.accountId === first.accountId && r.creditDebitIndicator === first.creditDebitIndicator && who(r) === who(first))
  if (!same) return null
  return {
    label: first.counterpartyName ?? first.counterpartyIban!,
    body: {
      accountId: first.accountId,
      ...(first.counterpartyIban ? { counterpartyIban: first.counterpartyIban } : { counterpartyName: first.counterpartyName! }),
      ...(first.creditDebitIndicator === "CRDT" ? { direction: "CRDT" as const } : {}),
    },
  }
}

/** What the selected rows add up to (money out is negative), per currency, with the average of each. */
export function selectionTotals(rows: TransactionWithDetails[]) {
  const byCurrency = new Map<string, { cents: number; count: number }>()
  for (const r of rows) {
    const t = byCurrency.get(r.currency) ?? { cents: 0, count: 0 }
    // a transfer between own accounts is money moved, not spent: it counts as a transaction but adds nothing
    if (!r.transferCollapsed) t.cents += (r.creditDebitIndicator === "CRDT" ? 1 : -1) * Math.round(parseFloat(r.amount) * 100)
    t.count += 1
    byCurrency.set(r.currency, t)
  }
  return [...byCurrency].map(([currency, t]) => ({ currency, count: t.count, total: t.cents / 100, average: Math.round(t.cents / t.count) / 100 }))
}
