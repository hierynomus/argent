import { describe, expect, test } from "bun:test"
import { counterpartyKey, expectedDates, graceDays, normalizeMerchant, recurringState, stepDate } from "./recurrence"

const monthly = { isActive: true, intervalDays: 30, intervalLabel: "monthly", lastSeenDate: "2026-01-31" }

describe("recurrence", () => {
  test("monthly and longer keep the day of the month; others count days", () => {
    expect(stepDate("2026-01-31", 30, "monthly")).toBe("2026-02-28")
    expect(stepDate("2026-01-31", 30, "monthly", 2)).toBe("2026-03-31")
    expect(stepDate("2026-01-15", 91, "quarterly")).toBe("2026-04-15")
    expect(stepDate("2026-01-01", 7, "weekly", 2)).toBe("2026-01-15")
  })

  test("merchant names ignore case, spacing and loose numbers; an IBAN wins over a name", () => {
    expect(normalizeMerchant("  ALBERT  HEIJN 1234 ")).toBe("albert heijn")
    expect(normalizeMerchant("365")).toBe("365")
    expect(counterpartyKey({ counterpartyIban: "NL1", counterpartyName: "X" })).toBe("iban:NL1")
    expect(counterpartyKey({ counterpartyIban: null, counterpartyName: null })).toBeNull()
  })

  test("missed only when the account was imported past the due date and its grace days", () => {
    expect(graceDays(7)).toBe(3)
    expect(graceDays(30)).toBe(5)
    expect(graceDays(365)).toBe(14)
    // due 28 Feb, grace until 5 Mar
    expect(recurringState(monthly, "2026-03-05", "2026-03-20")).toBe("expected")
    expect(recurringState(monthly, "2026-03-06", "2026-03-20")).toBe("missed")
    expect(recurringState(monthly, "2026-02-10", "2026-06-20")).toBe("expected") // nothing imported since
    expect(recurringState(monthly, null, "2026-06-20")).toBe("expected")
    expect(recurringState(monthly, "2026-04-15", "2026-04-20")).toBe("stopped")
    expect(recurringState({ ...monthly, isActive: false }, "2026-04-15", "2026-04-20")).toBe("inactive")
  })

  test("expected dates: the pending one even when overdue, then the coming ones", () => {
    const dates = expectedDates(monthly, "missed", "2026-03-20")
    expect(dates.slice(0, 3)).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"])
    expect(dates.at(-1)! <= "2027-04-24").toBe(true)
    expect(expectedDates(monthly, "stopped", "2026-03-20")).toEqual([])
    expect(expectedDates({ ...monthly, lastSeenDate: null }, "expected", "2026-03-20")).toEqual([])
  })
})
