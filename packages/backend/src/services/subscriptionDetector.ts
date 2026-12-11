import { and, asc, eq, inArray, isNull, isNotNull, sql } from "drizzle-orm"
import { db } from "../db"
import { subscriptions, transactions } from "../db/schema"
import { addDays, daysBetween, todayIso } from "../lib/dates"
import { counterpartyKey, normalizeMerchant, stepDate, subscriptionKey } from "./recurrence"

export function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

export function computeIntervalLabel(medianDays: number): string {
  if (medianDays >= 6 && medianDays <= 8) return "weekly"
  if (medianDays >= 13 && medianDays <= 17) return "bi-weekly"
  if (medianDays >= 25 && medianDays <= 38) return "monthly"
  if (medianDays >= 85 && medianDays <= 100) return "quarterly"
  if (medianDays >= 350 && medianDays <= 380) return "yearly"
  return "custom"
}

// date arithmetic lives in lib/dates.ts (time-zone independent); re-exported for the detector's callers and tests
export { addDays, daysBetween }

/**
 * Computes subscription stats (medianAmount, intervalDays, etc.) from a sorted
 * list of transactions. Does NOT enforce regularity — that's the detector's job.
 * Used by both the auto-detector and manual subscription creation.
 */
export function computeStatsFromTransactions(txs: Array<{
  bookingDate: string
  amount: string
  currency: string
  counterpartyName: string | null
}>) {
  const amounts = txs.map((t) => parseFloat(t.amount))
  const medianAmt = amounts.length > 0 ? median(amounts) : 0

  const gaps: number[] = []
  for (let i = 1; i < txs.length; i++) {
    gaps.push(daysBetween(txs[i - 1].bookingDate, txs[i].bookingDate))
  }
  const medianGap = gaps.length > 0 ? median(gaps) : null
  const intervalDays = medianGap != null ? Math.round(medianGap) : null
  const intervalLabel = intervalDays != null ? computeIntervalLabel(intervalDays) : null

  const lastTx = txs[txs.length - 1]
  const lastSeenDate = lastTx?.bookingDate ?? null
  const nextExpectedDate =
    lastSeenDate && intervalDays ? stepDate(lastSeenDate, intervalDays, intervalLabel) : null

  const daysSinceLast = lastSeenDate
    ? daysBetween(lastSeenDate, todayIso())
    : Infinity
  const isActive = intervalDays != null ? daysSinceLast <= intervalDays * 2 : true

  const currency = lastTx?.currency ?? "EUR"
  const counterpartyName = txs.find((t) => t.counterpartyName)?.counterpartyName ?? null

  return {
    medianAmount: medianAmt.toFixed(2),
    intervalDays,
    intervalLabel,
    lastSeenDate,
    nextExpectedDate,
    isActive,
    currency,
    counterpartyName,
  }
}

/**
 * Internal transfers are not subscriptions. A pattern can be detected before the receiving
 * account is imported (so the payments look external), and only later be recognised as
 * transfers by the transfer linker. Clean up after that:
 *   - transactions that became transfers are unlinked from any subscription
 *   - 'candidate' subscriptions (system suggestions, never confirmed by the user) left
 *     without any transaction are removed; confirmed ones are kept.
 */
async function dropTransferSubscriptions(): Promise<void> {
  await db
    .update(transactions)
    .set({ subscriptionId: null })
    .where(and(isNotNull(transactions.subscriptionId), isNotNull(transactions.transferPeerId)))

  await db.delete(subscriptions).where(
    and(
      eq(subscriptions.status, "candidate"),
      sql`NOT EXISTS (SELECT 1 FROM ${transactions} WHERE ${transactions.subscriptionId} = ${subscriptions.id})`,
    ),
  )
}

type Tx = typeof transactions.$inferSelect
type Sub = typeof subscriptions.$inferSelect

const amountOf = (t: Tx) => parseFloat(t.amount)
const within = (amount: number, typical: number, share: number) => Math.abs(amount - typical) <= typical * share

/** Every gap within ±20% of the median (floor: ±5 days); null when irregular. */
function regularGap(dates: string[]): number | null {
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d))
  const gap = median(gaps)
  if (gap <= 0) return null
  const tolerance = Math.max(gap * 0.2, 5)
  return gaps.every((g) => Math.abs(g - gap) <= tolerance) ? gap : null
}

/** A recurring pattern in the (date-sorted) transactions with one counterparty, if there is one. */
function findPattern(txs: Tx[], direction: string, byName: boolean) {
  if (direction === "CRDT") {
    // salary and a bonus in the same week are one occurrence; amounts may differ (holiday pay)
    const occurrences: Array<{ date: string; amount: number }> = []
    for (const t of txs) {
      const last = occurrences.at(-1)
      if (last && daysBetween(last.date, t.bookingDate) <= 5) last.amount = Math.max(last.amount, amountOf(t))
      else occurrences.push({ date: t.bookingDate, amount: amountOf(t) })
    }
    if (occurrences.length < 3) return null
    const amount = median(occurrences.map((o) => o.amount))
    if (occurrences.filter((o) => within(o.amount, amount, 0.25)).length < occurrences.length * 0.6) return null
    const gap = regularGap(occurrences.map((o) => o.date))
    return gap && gap >= 6 ? { linked: txs, amount, gap } : null
  }

  const typical = median(txs.map(amountOf))
  const linked = txs.filter((t) => within(amountOf(t), typical, 0.05))
  // a shop visited now and then must not qualify: a merchant name needs more evidence than an IBAN
  if (linked.length < (byName ? 3 : 2) || (byName && linked.length < txs.length * 0.8)) return null
  const gap = regularGap(linked.map((t) => t.bookingDate))
  if (!gap || (byName && gap < 6)) return null
  return { linked, amount: median(linked.map(amountOf)), gap }
}

const link = (id: string, txs: Tx[]) =>
  txs.length === 0
    ? Promise.resolve()
    : db.update(transactions).set({ subscriptionId: id }).where(inArray(transactions.id, txs.map((t) => t.id)))

/**
 * Attaches new transactions to a subscription that is already known and moves its dates on. An amount
 * within ±5% always counts; a bigger change (a price rise, holiday pay) only when it arrives on time.
 */
async function follow(sub: Sub, candidates: Tx[]): Promise<void> {
  const linked = await db.select().from(transactions).where(eq(transactions.subscriptionId, sub.id)).orderBy(asc(transactions.bookingDate))
  const typical = parseFloat(sub.medianAmount)
  let last = linked.at(-1)?.bookingDate ?? sub.lastSeenDate
  const fresh: Tx[] = []

  for (const t of candidates) {
    const amount = amountOf(t)
    // one added by hand before any payment has no amount yet: whatever this counterparty sends counts
    let matches = typical === 0 || within(amount, typical, 0.05)
    if (!matches && last && sub.intervalDays) {
      const due = stepDate(last, sub.intervalDays, sub.intervalLabel)
      const onTime = Math.abs(daysBetween(due, t.bookingDate)) <= Math.max(5, sub.intervalDays * 0.2)
      matches = onTime && (sub.direction === "CRDT" ? amount >= typical * 0.75 : within(amount, typical, 0.25))
    }
    if (!matches) continue
    fresh.push(t)
    if (!last || t.bookingDate > last) last = t.bookingDate
  }

  await link(sub.id, fresh)
  const all = [...linked, ...fresh].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate))
  if (all.length === 0) return

  const stats = computeStatsFromTransactions(all)
  // the interval follows the latest payments while they are regular; a skipped one leaves it as it was
  const dates = all.map((t) => t.bookingDate).filter((d, i, ds) => i === 0 || daysBetween(ds[i - 1], d) > 5).slice(-3)
  const gap = dates.length === 3 ? regularGap(dates) : null
  const intervalDays = gap ? Math.round(gap) : (sub.intervalDays ?? stats.intervalDays)
  const intervalLabel = gap ? computeIntervalLabel(intervalDays!) : (sub.intervalLabel ?? stats.intervalLabel)
  const lastSeenDate = all[all.length - 1].bookingDate
  await db
    .update(subscriptions)
    .set({
      // the last three, so a new price shows
      medianAmount: median(all.slice(-3).map(amountOf)).toFixed(2),
      currency: stats.currency,
      counterpartyName: all[all.length - 1].counterpartyName ?? sub.counterpartyName,
      intervalDays,
      intervalLabel,
      lastSeenDate,
      nextExpectedDate: intervalDays ? stepDate(lastSeenDate, intervalDays, intervalLabel) : null,
      // a new payment revives it; a lapse never switches it off here (see `recurringState`)
      ...(fresh.length > 0 && intervalDays && daysBetween(lastSeenDate, todayIso()) <= intervalDays * 2 ? { isActive: true } : {}),
    })
    .where(eq(subscriptions.id, sub.id))
}

/**
 * Detects recurring payments and income. Transactions that are not internal transfers are grouped by
 * account, direction and counterparty (IBAN, else merchant name for card payments).
 *
 * - Known subscriptions ('candidate' or 'confirmed') get their new transactions and dates; status stays.
 * - 'dismissed' ones are left alone.
 * - A new regular pattern becomes a 'candidate' for the user to review.
 *
 * Returns the number of newly created subscriptions.
 */
export async function detectSubscriptions(): Promise<number> {
  await dropTransferSubscriptions()

  const open = await db
    .select()
    .from(transactions)
    .where(and(isNull(transactions.subscriptionId), isNull(transactions.transferPeerId)))
    .orderBy(asc(transactions.bookingDate))

  const groups = new Map<string, Tx[]>()
  for (const t of open) {
    const key = counterpartyKey(t)
    if (!key) continue
    const id = `${t.accountId}|${t.creditDebitIndicator}|${key}`
    const group = groups.get(id)
    if (group) group.push(t)
    else groups.set(id, [t])
  }

  const known = new Set<string>()
  for (const sub of await db.select().from(subscriptions)) {
    const id = `${sub.accountId}|${sub.direction}|${subscriptionKey(sub)}`
    known.add(id)
    if (sub.status !== "dismissed") await follow(sub, groups.get(id) ?? [])
  }

  let created = 0
  for (const [id, txs] of groups) {
    if (known.has(id) || txs.length < 2) continue
    const first = txs[0]
    const direction = first.creditDebitIndicator
    const byName = !first.counterpartyIban
    const pattern = findPattern(txs, direction, byName)
    if (!pattern) continue

    const lastTx = pattern.linked[pattern.linked.length - 1]
    const intervalDays = Math.round(pattern.gap)
    const intervalLabel = computeIntervalLabel(intervalDays)
    const counterpartyName = lastTx.counterpartyName ?? pattern.linked[0].counterpartyName

    const [inserted] = await db
      .insert(subscriptions)
      .values({
        accountId: first.accountId,
        direction,
        counterpartyIban: first.counterpartyIban,
        matchName: byName ? normalizeMerchant(first.counterpartyName!) : null,
        counterpartyName,
        medianAmount: pattern.amount.toFixed(2),
        currency: lastTx.currency,
        intervalDays,
        intervalLabel,
        nextExpectedDate: stepDate(lastTx.bookingDate, intervalDays, intervalLabel),
        lastSeenDate: lastTx.bookingDate,
        isActive: daysBetween(lastTx.bookingDate, todayIso()) <= intervalDays * 2,
        status: "candidate",
      })
      .returning({ id: subscriptions.id })
    await link(inserted.id, pattern.linked)
    created++
  }

  return created
}
