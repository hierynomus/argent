import { describe, expect, test } from "bun:test"
import { searchAmount } from "./searchAmount"

describe("searchAmount", () => {
  test.each([
    ["12", "12.00"],
    ["12,5", "12.50"],
    ["12.50", "12.50"],
    ["-12,50", "12.50"],
    ["€ 1.234,56", "1234.56"],
    ["1,234.56", "1234.56"],
    ["1.234", "1234.00"],
    ["1.234.567", "1234567.00"],
    ["1234,5", "1234.50"],
  ])("%s is %s", (text, amount) => expect(searchAmount(text)).toBe(amount))

  test.each(["", "rent", "12 monkeys", "1.23.45", "1,234,5", "NL91ABNA0417164300", "99999999999999"])("%p is not an amount", (text) => expect(searchAmount(text)).toBeNull())
})
