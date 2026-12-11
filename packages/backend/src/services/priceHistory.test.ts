import { beforeEach, describe, expect, test } from "bun:test"
import { fakeFetch } from "../../test/fakeFetch"
import { get, post } from "../../test/helpers"
import { db } from "../db"
import { priceHistory } from "../db/schema"
import { todayIso } from "../lib/dates"
import { loadPrices, refreshPriceHistory } from "./priceHistory"
import { getDailyPrices } from "./priceService"

beforeEach(() => fakeFetch.reset())

describe("getDailyPrices", () => {
  test("converts each day at that day's rate and skips days without a close", async () => {
    const prices = await getDailyPrices("stock", "AAPL", "2024-01-01", "2024-01-05")
    // 100 USD rising 1% a day, no close on the 3rd; the rate drops from 0.9 to 0.8 on the 4th
    expect(prices.map((p) => [p.date, Math.round(p.price * 100) / 100])).toEqual([
      ["2024-01-01", 90], ["2024-01-02", 90.9], ["2024-01-04", 82.4], ["2024-01-05", 83.2],
    ])
  })

  test("metals are per gram, pence are pounds", async () => {
    expect((await getDailyPrices("metal", "gold", "2024-01-01", "2024-01-01"))[0]!.price).toBeCloseTo((2000 * 0.9) / 31.1035, 6)
    expect((await getDailyPrices("stock", "VOD.L", "2024-01-01", "2024-01-01"))[0]!.price).toBeCloseTo(0.7 * 1.2, 6)
    expect(await getDailyPrices("stock", "NOPE", "2024-01-01", "2024-01-05")).toEqual([])
  })
})

describe("refreshPriceHistory", () => {
  test("stores the closes once, and asks again no sooner than later", async () => {
    const held = [{ kind: "stock" as const, symbol: "VWRL", since: "2024-01-02" }]
    expect(await refreshPriceHistory(held, "2024-01-05")).toBe(4)
    expect((await loadPrices(held)).get("stock|VWRL")!.map((p) => p.price)).toEqual([80, 80.8, 82.4, 83.2])
    fakeFetch.reset()
    expect(await refreshPriceHistory(held, "2024-01-09")).toBe(0)
    expect(fakeFetch.calls).toEqual([])
  })

  test("net worth over time uses the stored price of the day", async () => {
    const portfolio = (await post("/stocks", { name: `History ${crypto.randomUUID()}`, currency: "EUR" })).body
    const symbol = `PH${Date.now()}`
    const today = todayIso()
    const investments = async () => (await get("/net-worth/history")).body.points.at(-1).investments as number
    await post(`/stocks/${portfolio.id}/trades`, { type: "buy", symbol, quantity: "10", amount: "500", tradeDate: today })
    const atCost = await investments()
    await db.insert(priceHistory).values({ kind: "stock", symbol, date: today, price: "75" })
    expect((await investments()) - atCost).toBeCloseTo(10 * 75 - 500, 2)
  })
})
