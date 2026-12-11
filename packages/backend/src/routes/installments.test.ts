import { describe, expect, test } from "bun:test"
import { clientAs, get, post, user } from "../../test/helpers"

describe("GET /mortgages/installments", () => {
  test("lists what each debt takes per day, the parts together, and only what the caller may see", async () => {
    const debt = (await post("/mortgages", { name: `Installments ${crypto.randomUUID()}`, currency: "EUR" })).body
    const part = { type: "linear", annualInterestRate: "0.00", startDate: "2024-01-01", endDate: "2025-01-01" }
    await post(`/mortgages/${debt.id}/parts`, { ...part, name: "A", principal: "1200.00" })
    await post(`/mortgages/${debt.id}/parts`, { ...part, name: "B", principal: "2400.00" })

    const res = await get("/mortgages/installments")
    expect([res.status, res.body]).toMatchObject([200, expect.any(Array)])
    const mine = res.body.filter((i: { debtId: string }) => i.debtId === debt.id)
    expect(mine).toHaveLength(12)
    expect(mine[0]).toMatchObject({ date: "2024-02-01", amount: "300.00", currency: "EUR", name: debt.name })

    const stranger = await clientAs(user(`stranger-${crypto.randomUUID()}`)).get("/mortgages/installments")
    expect(stranger.body.filter((i: { debtId: string }) => i.debtId === debt.id)).toEqual([])
  })
})
