import { and, eq, inArray, sql } from "drizzle-orm"
import { db } from "../db"
import { cryptoTrades, metalLots, portfolios, priceHistory, stockTrades } from "../db/schema"
import { addDays, daysBetween, todayIso } from "../lib/dates"
import { getDailyPrices } from "./priceService"

/**
 * Keeps the daily EUR price of everything held (or once held) in a EUR portfolio, from the day it was first
 * bought, so that net worth over time can value investments at the market instead of at cost. It is filled
 * from the price providers in the background (`runBackgroundJobs`) and only grows; delisted symbols keep
 * what was stored.
 */
export type PriceKind = "crypto" | "stock" | "metal"

export interface Held {
  kind: PriceKind
  symbol: string
  /** the first day it was owned */
  since: string
}

const RETRY_AFTER_MS = 6 * 60 * 60 * 1000
const attempted = new Map<string, number>()

export const priceKey = (kind: PriceKind, symbol: string) => `${kind}|${symbol}`

/** Every symbol that was ever bought in a EUR portfolio, with the first day. */
export async function heldSymbols(): Promise<Held[]> {
  const eur = (await db.select({ id: portfolios.id }).from(portfolios).where(eq(portfolios.currency, "EUR"))).map((p) => p.id)
  if (eur.length === 0) return []
  const [crypto, stock, lots] = await Promise.all([
    db.select().from(cryptoTrades).where(inArray(cryptoTrades.portfolioId, eur)),
    db.select().from(stockTrades).where(inArray(stockTrades.portfolioId, eur)),
    db.select().from(metalLots).where(inArray(metalLots.portfolioId, eur)),
  ])
  const held = new Map<string, Held>()
  const add = (kind: PriceKind, symbol: string, since: string) => {
    const known = held.get(priceKey(kind, symbol))
    if (!known || since < known.since) held.set(priceKey(kind, symbol), { kind, symbol, since })
  }
  for (const [kind, trades] of [["crypto", crypto], ["stock", stock]] as const) {
    for (const t of trades) if (t.toSymbol !== "EUR") add(kind, t.toSymbol, t.tradeDate)
  }
  for (const l of lots) add("metal", l.metal, l.purchaseDate)
  return [...held.values()]
}

/**
 * Fetches what is missing: everything since the first purchase for a new symbol (or when an earlier purchase
 * was added), else the last week up to today. A symbol is asked at most once per 6 hours; a provider being
 * down only skips that symbol.
 */
export async function refreshPriceHistory(held?: Held[], today: string = todayIso()): Promise<number> {
  let stored = 0
  for (const h of held ?? (await heldSymbols())) {
    const key = priceKey(h.kind, h.symbol)
    const [have] = await db
      .select({ first: sql<string | null>`min(${priceHistory.date})`, last: sql<string | null>`max(${priceHistory.date})` })
      .from(priceHistory)
      .where(and(eq(priceHistory.kind, h.kind), eq(priceHistory.symbol, h.symbol)))
    const backfill = !have?.first || daysBetween(h.since, String(have.first)) > 10
    if (!backfill && String(have.last) >= today) continue
    if (Date.now() - (attempted.get(key) ?? 0) < RETRY_AFTER_MS) continue
    attempted.set(key, Date.now())

    try {
      const prices = await getDailyPrices(h.kind, h.symbol, backfill ? addDays(h.since, -7) : addDays(String(have.last), -7), today)
      // one row per day (a provider may repeat the last one)
      const rows = [...new Map(prices.map((p) => [p.date, { kind: h.kind, symbol: h.symbol, date: p.date, price: p.price.toFixed(12) }])).values()]
      for (let i = 0; i < rows.length; i += 1000) {
        await db
          .insert(priceHistory)
          .values(rows.slice(i, i + 1000))
          .onConflictDoUpdate({ target: [priceHistory.kind, priceHistory.symbol, priceHistory.date], set: { price: sql`excluded.price` } })
      }
      stored += rows.length
    } catch (err) {
      console.warn(`[prices] ${h.kind} ${h.symbol}: ${(err as Error).message}`)
    }
  }
  return stored
}

/** The stored closes of the given symbols, oldest first, by `priceKey`. */
export async function loadPrices(wanted: Array<{ kind: PriceKind; symbol: string }>): Promise<Map<string, Array<{ date: string; price: number }>>> {
  const keys = new Set(wanted.map((w) => priceKey(w.kind, w.symbol)))
  const out = new Map<string, Array<{ date: string; price: number }>>()
  if (keys.size === 0) return out
  const rows = await db.select().from(priceHistory).where(inArray(priceHistory.symbol, [...new Set(wanted.map((w) => w.symbol))])).orderBy(priceHistory.date)
  for (const r of rows) {
    const key = priceKey(r.kind as PriceKind, r.symbol)
    if (!keys.has(key)) continue
    if (!out.has(key)) out.set(key, [])
    out.get(key)!.push({ date: r.date, price: Number(r.price) })
  }
  return out
}
