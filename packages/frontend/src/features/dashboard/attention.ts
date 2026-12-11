import type { Account, EquityPlanWithDetails, PensionPlanWithDetails, PropertyWithDetails, Subscription } from "@argent/shared"
import type { Debt } from "../../api"
import { addMonths } from "../../lib/dates"
import { fmtDate } from "../../lib/format"
import { rateChangeSoon } from "../debts/ratePeriod"

/** How far back unlabeled payments are counted: older ones are history, not a to-do. */
export const UNLABELED_MONTHS = 2
/** A checking account whose newest transaction is older than this has probably not been imported. */
const IMPORT_DAYS = 35
/** Property values and share prices are expected to be refreshed yearly; pension statements arrive once a year. */
const VALUE_MONTHS = 12
const STATEMENT_MONTHS = 14

export interface AttentionItem {
  key: "unlabeled" | "missed" | "subscriptions" | "imports" | "rates" | "property" | "pensions" | "equity"
  title: string
  detail?: string
  to: string
}

export interface AttentionInput {
  today: string
  unlabeled: number
  subscriptions: Subscription[]
  accounts: Account[]
  mortgages: Debt[]
  loans: Debt[]
  properties: PropertyWithDetails[]
  pensions: PensionPlanWithDetails[]
  equity: EquityPlanWithDetails[]
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).join(", ")} and ${list.length - 3} more` : list.join(", "))
const daysBefore = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)

/** The range of the unlabeled count, which the link to the transactions list repeats. */
export const unlabeledSince = (today: string) => addMonths(today, -UNLABELED_MONTHS)

/**
 * What is waiting for the user, in the order it is shown. Everything disappears by doing it; nothing is stored.
 * Only things the user can change are listed (a viewer is not asked to update someone else's value).
 */
export function attentionItems(input: AttentionInput): AttentionItem[] {
  const { today } = input
  const items: AttentionItem[] = []

  if (input.unlabeled > 0) {
    const from = unlabeledSince(today)
    items.push({
      key: "unlabeled",
      title: `${many(input.unlabeled, "transaction")} without a label`,
      detail: `Since ${fmtDate(from)}`,
      to: `/overview?categories=uncategorized&from=${from}&to=${today}&excludeTransfers=1&label=unlabeled%20transactions`,
    })
  }

  const missed = input.subscriptions.filter((s) => s.status === "confirmed" && s.state === "missed")
  if (missed.length > 0) {
    items.push({
      key: "missed",
      title: `${many(missed.length, "recurring payment")} missed`,
      detail: names(missed.map((s) => s.name ?? s.counterpartyName ?? s.counterpartyIban ?? "—")),
      to: "/subscriptions",
    })
  }

  const candidates = input.subscriptions.filter((s) => s.status === "candidate")
  if (candidates.length > 0) {
    items.push({
      key: "subscriptions",
      title: `${many(candidates.length, "possible recurring item")} to review`,
      detail: names(candidates.map((s) => s.name ?? s.counterpartyName ?? s.counterpartyIban ?? "—")),
      to: "/subscriptions",
    })
  }

  // savings and cash can be quiet for months, so only checking accounts say something about a missing import
  const cutoff = daysBefore(today, IMPORT_DAYS)
  const behind = input.accounts.filter((a) => a.source === "import" && a.type === "checking" && !a.hidden && a.lastTransactionDate && a.lastTransactionDate < cutoff)
  if (behind.length > 0) {
    items.push({
      key: "imports",
      title: `${many(behind.length, "account")} not imported lately`,
      detail: names(behind.map((a) => `${a.name ?? a.iban} (up to ${fmtDate(a.lastTransactionDate!)})`)),
      to: behind.length === 1 ? `/accounts/${behind[0]!.id}` : "/settings?tab=import",
    })
  }

  for (const [kind, debts] of [["mortgages", input.mortgages], ["loans", input.loans]] as const) {
    const ending = debts.flatMap((d) => d.parts.filter((p) => rateChangeSoon(p, today)).map((p) => `${d.name}, ${p.name}: ${fmtDate(p.nextRateChange!.effectiveDate)}`))
    if (ending.length > 0) {
      items.push({ key: "rates", title: `${many(ending.length, "rate period")} ending soon`, detail: names(ending), to: `/${kind}` })
    }
  }

  const valueCutoff = addMonths(today, -VALUE_MONTHS)
  const outdated = input.properties.filter((p) => {
    if (!p.canEdit) return false
    if (p.currentValue === null) return true
    const dated = p.currentValueDate ?? p.purchaseDate
    return !!dated && dated < valueCutoff
  })
  if (outdated.length > 0) {
    items.push({ key: "property", title: `${many(outdated.length, "property value")} to update`, detail: names(outdated.map((p) => p.name)), to: "/property" })
  }

  const statementCutoff = addMonths(today, -STATEMENT_MONTHS)
  const unstated = input.pensions.filter((p) => p.canEdit && p.state !== "closed" && (!p.latestStatement || p.latestStatement.statementDate < statementCutoff))
  if (unstated.length > 0) {
    items.push({ key: "pensions", title: `${many(unstated.length, "pension statement")} to add`, detail: names(unstated.map((p) => p.name)), to: "/pensions" })
  }

  const unpriced = input.equity.filter((p) => p.canEdit && p.grants.length > 0 && (!p.currentPriceDate || p.currentPriceDate < valueCutoff))
  if (unpriced.length > 0) {
    items.push({ key: "equity", title: `${many(unpriced.length, "share price")} to update`, detail: names(unpriced.map((p) => p.name)), to: "/equity" })
  }

  return items
}
