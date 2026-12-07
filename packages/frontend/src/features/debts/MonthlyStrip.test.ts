import { beforeEach, describe, expect, test } from "vitest"
import { renderApp, screen } from "../../../test/render"
import MonthlyStrip from "./MonthlyStrip.vue"
import { monthlySplit } from "./monthly"

const part = (id: string, name: string, principal: number, interest: number) => ({ id, name, monthlyPrincipal: principal, monthlyInterest: interest, monthlyPayment: principal + interest })
const debt = (...parts: object[]) => ({ parts }) as any

describe("monthlySplit", () => {
  test("adds up the parts that cost something, largest first", () => {
    const s = monthlySplit(debt(part("b", "Linear", 200.1, 50.2), part("a", "Annuity", 600.2, 400.1), part("c", "Closed", 0, 0)))!
    expect(s).toMatchObject({ principal: 800.3, interest: 450.3, payment: 1250.6 })
    expect(s.parts.map((p) => p.name)).toEqual(["Annuity", "Linear"])
  })
  test("is null when nothing is due", () => {
    expect(monthlySplit(debt(part("c", "Closed", 0, 0)))).toBeNull()
  })
})

describe("MonthlyStrip", () => {
  beforeEach(() => localStorage.clear())
  test("shows the totals; the line per part unfolds, and stays unfolded", async () => {
    const { user } = await renderApp(MonthlyStrip, { props: { currency: "EUR", split: monthlySplit(debt(part("a", "Annuity", 600, 400), part("b", "Interest only", 0, 250))) } })
    expect(screen.getByText("Next monthly payment")).toBeInTheDocument()
    expect(screen.getByRole("img", { name: /^All parts: .*600.* repayment and .*650.* interest/ })).toBeInTheDocument()
    expect(screen.queryByRole("list")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Show details: monthly payment" }))
    expect(localStorage.getItem("debt-banner:monthly")).toBe("open")
    expect(screen.getByRole("img", { name: /^Interest only:/ })).toBeInTheDocument()
    expect(screen.getByRole("list", { name: "Monthly payment per part" }).children).toHaveLength(2)
  })
  test("a single part needs no breakdown per part", async () => {
    await renderApp(MonthlyStrip, { props: { currency: "EUR", split: monthlySplit(debt(part("a", "Annuity", 600, 400))) } })
    expect(screen.queryByRole("list")).not.toBeInTheDocument()
  })
})
