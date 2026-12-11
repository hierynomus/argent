import { Hono } from "hono"
import { and, asc, count, desc, eq, gte, inArray, max, ne, isNull } from "drizzle-orm"
import { db } from "../db"
import { subscriptions, transactions } from "../db/schema"
import {
  detectSubscriptions,
  computeStatsFromTransactions,
} from "../services/subscriptionDetector"
import { expectedDates, normalizeMerchant, recurringState } from "../services/recurrence"
import { addDays, todayIso } from "../lib/dates"
import { groupBy } from "../lib/groupBy"
import { getViewableAccountIds, toAccessContext, canEditAccount, canViewAccount } from "../services/accessControl"
import type { UpdateSubscriptionBody, CreateSubscriptionBody } from "@argent/shared"
import type { AuthUser } from "../middleware/auth"
import { validateJson } from "../middleware/validate"
import { createSubscriptionSchema, updateSubscriptionSchema } from "@argent/shared"

const app = new Hono<{ Variables: { user: AuthUser } }>()

// GET /api/subscriptions — list accessible subscriptions (excluding dismissed)
app.get("/", async (c) => {
  const user = c.get("user")
  const accessibleIds = await getViewableAccountIds(toAccessContext(user))
  if (accessibleIds.length === 0) return c.json([])

  const rows = await db
    .select({
      id: subscriptions.id,
      accountId: subscriptions.accountId,
      name: subscriptions.name,
      counterpartyIban: subscriptions.counterpartyIban,
      counterpartyName: subscriptions.counterpartyName,
      direction: subscriptions.direction,
      medianAmount: subscriptions.medianAmount,
      currency: subscriptions.currency,
      intervalDays: subscriptions.intervalDays,
      intervalLabel: subscriptions.intervalLabel,
      nextExpectedDate: subscriptions.nextExpectedDate,
      lastSeenDate: subscriptions.lastSeenDate,
      isActive: subscriptions.isActive,
      status: subscriptions.status,
      createdAt: subscriptions.createdAt,
      transactionCount: count(transactions.id),
    })
    .from(subscriptions)
    .leftJoin(transactions, eq(transactions.subscriptionId, subscriptions.id))
    .where(
      and(
        inArray(subscriptions.accountId, accessibleIds),
        ne(subscriptions.status, "dismissed"),
      )
    )
    .groupBy(subscriptions.id)
    .orderBy(desc(subscriptions.isActive), asc(subscriptions.counterpartyName))

  const today = todayIso()
  const imported = await db
    .select({ accountId: transactions.accountId, until: max(transactions.bookingDate) })
    .from(transactions)
    .where(inArray(transactions.accountId, accessibleIds))
    .groupBy(transactions.accountId)
  const until = new Map(imported.map((r) => [r.accountId, r.until]))

  const ids = rows.map((r) => r.id)
  const payments = ids.length === 0 ? [] : await db
    .select({ subscriptionId: transactions.subscriptionId, date: transactions.bookingDate, amount: transactions.amount })
    .from(transactions)
    .where(and(inArray(transactions.subscriptionId, ids), gte(transactions.bookingDate, addDays(today, -400))))
    .orderBy(asc(transactions.bookingDate))
  const paymentsOf = groupBy(payments, (p) => p.subscriptionId!)

  return c.json(
    rows.map((r) => {
      const state = recurringState(r, until.get(r.accountId) ?? null, today)
      return {
        ...r,
        state,
        recentPayments: (paymentsOf.get(r.id) ?? []).map(({ date, amount }) => ({ date, amount })),
        expectedDates: expectedDates(r, state, today),
      }
    }),
  )
})

// POST /api/subscriptions — manually create a confirmed subscription (or confirm the candidate / dismissed one for the pair)
app.post("/", validateJson(createSubscriptionSchema), async (c) => {
  const user = c.get("user")
  const access = toAccessContext(user)

  const body = c.req.valid("json")
  if (!(await canEditAccount(access, body.accountId))) return c.json({ error: "Forbidden" }, 403)
  const direction = body.direction ?? "DBIT"
  const counterpartyIban = body.counterpartyIban?.trim() || null
  const matchName = counterpartyIban ? null : normalizeMerchant(body.counterpartyName!)

  // Check for an existing record for this account, direction and counterparty
  const [existing] = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.accountId, body.accountId),
        eq(subscriptions.direction, direction),
        counterpartyIban
          ? eq(subscriptions.counterpartyIban, counterpartyIban)
          : and(isNull(subscriptions.counterpartyIban), eq(subscriptions.matchName, matchName!)),
      )
    )
    .limit(1)

  // Only a *confirmed* subscription is a conflict. A detected candidate (or a dismissed one) is promoted
  // to confirmed below — the user asking for this subscription is exactly the confirmation the candidate waits for.
  if (existing?.status === "confirmed") {
    return c.json({ error: "A subscription for this account + counterparty already exists" }, 409)
  }

  // All matching transactions (for stats + linking)
  const matching = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, body.accountId),
        counterpartyIban ? eq(transactions.counterpartyIban, counterpartyIban) : isNull(transactions.counterpartyIban),
        eq(transactions.creditDebitIndicator, direction),
        isNull(transactions.transferPeerId),
      )
    )
    .orderBy(transactions.bookingDate)
  const txs = matchName
    ? matching.filter((t) => t.counterpartyName && normalizeMerchant(t.counterpartyName) === matchName)
    : matching

  const stats = computeStatsFromTransactions(txs)
  // without any payment yet, remember the name that was typed
  stats.counterpartyName ??= body.counterpartyName ?? null

  let subscriptionId: string

  if (existing) {
    // A candidate or a dismissed one: confirm it (keeping its name unless a new one is given)
    const [updated] = await db
      .update(subscriptions)
      .set({
        status: "confirmed",
        name: body.name ?? existing.name,
        ...stats,
      })
      .where(eq(subscriptions.id, existing.id))
      .returning()
    subscriptionId = updated.id
  } else {
    const [inserted] = await db
      .insert(subscriptions)
      .values({
        accountId: body.accountId,
        direction,
        counterpartyIban,
        matchName,
        name: body.name ?? null,
        status: "confirmed",
        ...stats,
      })
      .returning()
    subscriptionId = inserted.id
  }

  // Link all unlinked matching transactions
  const unlinkedIds = txs.filter((t) => t.subscriptionId === null).map((t) => t.id)
  if (unlinkedIds.length > 0) {
    await db
      .update(transactions)
      .set({ subscriptionId })
      .where(inArray(transactions.id, unlinkedIds))
  }

  const [result] = await db.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId))
  return c.json(result, existing ? 200 : 201)
})

// PATCH /api/subscriptions/:id — update name / isActive / status
app.patch("/:id", validateJson(updateSubscriptionSchema), async (c) => {
  const user = c.get("user")
  const access = toAccessContext(user)
  const id = c.req.param("id")

  const sub = await db.query.subscriptions.findFirst({ where: (s, { eq }) => eq(s.id, id) })
  if (!sub || !(await canEditAccount(access, sub.accountId))) return c.json({ error: "Not found" }, 404)

  const body = c.req.valid("json")

  const updates: Partial<typeof subscriptions.$inferInsert> = {}
  if (body.name !== undefined) updates.name = body.name
  if (body.isActive !== undefined) updates.isActive = body.isActive
  if (body.status !== undefined) updates.status = body.status

  if (Object.keys(updates).length === 0) {
    return c.json({ error: "No fields to update" }, 400)
  }

  // Dismissing: unlink all transactions so they're no longer attributed to this subscription
  if (body.status === "dismissed") {
    await db
      .update(transactions)
      .set({ subscriptionId: null })
      .where(eq(transactions.subscriptionId, id))
  }

  const [updated] = await db
    .update(subscriptions)
    .set(updates)
    .where(eq(subscriptions.id, id))
    .returning()

  if (!updated) return c.json({ error: "Not found" }, 404)
  return c.json(updated)
})

// DELETE /api/subscriptions/:id — unlink transactions, then delete
app.delete("/:id", async (c) => {
  const user = c.get("user")
  const access = toAccessContext(user)
  const id = c.req.param("id")

  const sub = await db.query.subscriptions.findFirst({ where: (s, { eq }) => eq(s.id, id) })
  if (!sub || !(await canEditAccount(access, sub.accountId))) return c.json({ error: "Not found" }, 404)

  await db.update(transactions).set({ subscriptionId: null }).where(eq(transactions.subscriptionId, id))
  await db.delete(subscriptions).where(eq(subscriptions.id, id))
  return c.body(null, 204)
})

// POST /api/subscriptions/detect — manual trigger
app.post("/detect", async (c) => {
  const detected = await detectSubscriptions()
  return c.json({ detected })
})

// GET /api/subscriptions/:id/transactions — linked transactions for a subscription
app.get("/:id/transactions", async (c) => {
  const user = c.get("user")
  const access = toAccessContext(user)
  const id = c.req.param("id")

  const sub = await db.query.subscriptions.findFirst({ where: (s, { eq }) => eq(s.id, id) })
  if (!sub || !(await canViewAccount(access, sub.accountId))) return c.json({ error: "Not found" }, 404)

  const rows = await db
    .select({
      id: transactions.id,
      bookingDate: transactions.bookingDate,
      amount: transactions.amount,
      currency: transactions.currency,
      creditDebitIndicator: transactions.creditDebitIndicator,
      description: transactions.description,
    })
    .from(transactions)
    .where(eq(transactions.subscriptionId, id))
    .orderBy(desc(transactions.bookingDate))

  return c.json(rows)
})

export default app
