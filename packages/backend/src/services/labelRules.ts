import { and, eq, inArray, isNull } from "drizzle-orm"
import { db } from "../db"
import { labelRules, transactions } from "../db/schema"

export interface Condition {
  field: string
  op: string
  value: string
}
export interface RuleLike extends Condition {
  direction: string | null
  /** more conditions that must also hold; `negate` turns one into "and not" */
  extra?: (Condition & { negate?: boolean })[]
}
export interface TxLike {
  counterpartyName: string | null
  counterpartyIban: string | null
  description: string | null
  creditDebitIndicator: string
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim()
// IBANs are compared without spaces
const normIban = (s: string) => s.replace(/\s+/g, "").toUpperCase()

/** Does the rule match the transaction? Case-insensitive; an empty field never matches (so "and not" holds for it). */
export function ruleMatches(rule: RuleLike, tx: TxLike): boolean {
  if (rule.direction && rule.direction !== tx.creditDebitIndicator) return false
  if (!conditionMatches(rule, tx)) return false
  return (rule.extra ?? []).every((c) => conditionMatches(c, tx) !== !!c.negate)
}

function conditionMatches(rule: Condition, tx: TxLike): boolean {
  const haystack = tx[rule.field as keyof Pick<TxLike, "counterpartyName" | "counterpartyIban" | "description">]
  if (!haystack) return false
  const [h, v] = rule.field === "counterpartyIban" ? [normIban(haystack), normIban(rule.value)] : [norm(haystack), norm(rule.value)]
  if (!v) return false
  return rule.op === "equals" ? h === v : h.includes(v)
}

/** The first rule (in the order given) that matches. */
export const firstMatch = <R extends RuleLike>(rules: R[], tx: TxLike): R | undefined => rules.find((r) => ruleMatches(r, tx))

/**
 * Labels the unlabeled, non-transfer transactions of `accountIds` with the owner's rules (oldest rule wins).
 * Never changes a transaction that already has a label. Returns how many were labeled.
 */
export async function applyLabelRules(ownerSub: string, accountIds: string[], onlyRuleId?: string): Promise<number> {
  if (accountIds.length === 0) return 0
  const all = await db.query.labelRules.findMany({ where: eq(labelRules.ownerSub, ownerSub), orderBy: (r, { asc }) => [asc(r.createdAt)] })
  const rules = onlyRuleId ? all.filter((r) => r.id === onlyRuleId) : all
  if (rules.length === 0) return 0
  const rows = await db
    .select({
      id: transactions.id,
      counterpartyName: transactions.counterpartyName,
      counterpartyIban: transactions.counterpartyIban,
      description: transactions.description,
      creditDebitIndicator: transactions.creditDebitIndicator,
    })
    .from(transactions)
    .where(and(inArray(transactions.accountId, accountIds), isNull(transactions.categoryId), isNull(transactions.transferPeerId)))

  const byCategory = new Map<string, string[]>()
  for (const row of rows) {
    const rule = firstMatch(rules, row)
    if (rule) byCategory.set(rule.categoryId, [...(byCategory.get(rule.categoryId) ?? []), row.id])
  }
  let labeled = 0
  for (const [categoryId, ids] of byCategory) {
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500)
      await db.update(transactions).set({ categoryId }).where(and(inArray(transactions.id, chunk), isNull(transactions.categoryId)))
    }
    labeled += ids.length
  }
  return labeled
}
