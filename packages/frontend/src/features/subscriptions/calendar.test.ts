import { describe, expect, test } from "vitest"
import { subscription } from "../../../test/fixtures"
import { monthEntries, monthTotals, monthWeeks, shiftMonth } from "./calendar"

const rent = subscription({
  id: "rent", status: "confirmed", medianAmount: "1000.00", state: "missed", nextExpectedDate: "2024-07-01",
  recentPayments: [{ date: "2024-06-01", amount: "990.00" }], expectedDates: ["2024-07-01", "2024-08-01"],
})
const pay = subscription({
  id: "pay", status: "confirmed", direction: "CRDT", medianAmount: "3000.00", state: "expected", nextExpectedDate: "2024-07-25",
  recentPayments: [{ date: "2024-06-25", amount: "3100.00" }], expectedDates: ["2024-07-25"],
})

describe("recurring calendar", () => {
  test("past months show what was paid, with its own amount; candidates are left out", () => {
    const entries = monthEntries([rent, pay, { ...rent, id: "c", status: "candidate" }], "2024-06")
    expect(entries.map((e) => [e.date, e.kind, e.amount])).toEqual([["2024-06-01", "paid", "990.00"], ["2024-06-25", "paid", "3100.00"]])
  })

  test("only the pending date is missed, and it counts in no total", () => {
    const july = monthEntries([rent, pay], "2024-07")
    expect(july.map((e) => e.kind)).toEqual(["missed", "expected"])
    expect(monthTotals(july)).toEqual([{ currency: "EUR", out: { done: 0, toCome: 0 }, in: { done: 0, toCome: 3000 } }])
    expect(monthEntries([rent], "2024-08")[0]!.kind).toBe("expected")
  })

  test("installments are listed, done once their day has passed", () => {
    const mortgage = { debtId: "m", name: "House", currency: "EUR", amount: "750.00" }
    const entries = monthEntries([], "2024-07", [{ ...mortgage, date: "2024-07-01" }, { ...mortgage, date: "2024-07-28" }, { ...mortgage, date: "2024-08-01" }], "2024-07-15")
    expect(entries.map((e) => [e.date, e.kind, e.debt])).toEqual([["2024-07-01", "paid", "House"], ["2024-07-28", "expected", "House"]])
  })

  test("an installment that is already there as a recurring payment is not counted twice", () => {
    const mortgage = { debtId: "m", name: "House", currency: "EUR", date: "2024-07-03", amount: "1005.00" }
    const entries = monthEntries([rent], "2024-07", [mortgage])
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ date: "2024-07-01", debt: "House", amount: "1000.00" })
    expect(monthEntries([rent], "2024-07", [{ ...mortgage, amount: "1100.00" }])).toHaveLength(2)
  })

  test("weeks start on Monday and months step across years", () => {
    const weeks = monthWeeks("2024-09") // starts on a Sunday
    expect(weeks[0]).toEqual([null, null, null, null, null, null, "2024-09-01"])
    expect(weeks.flat().filter(Boolean)).toHaveLength(30)
    expect(shiftMonth("2024-12", 1)).toBe("2025-01")
    expect(shiftMonth("2024-01", -1)).toBe("2023-12")
  })
})
