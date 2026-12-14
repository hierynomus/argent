import { describe, expect, test } from "bun:test"
import { camt, get, unique, uniqueIban, upload } from "../../test/helpers"

describe("GET /transactions?collapseTransfers", () => {
  test("lists a transfer between two own accounts once, as its outgoing leg", async () => {
    const a = uniqueIban()
    const b = uniqueIban()
    const tag = unique("tr")
    const ref = `E2E-${tag}`
    await upload("/import", "a.xml", camt({ iban: a, entries: [{ amount: "250.00", ind: "DBIT", date: "2026-03-02", counterpartyIban: b, ref, description: `to ${tag}` }] }))
    await upload("/import", "b.xml", camt({ iban: b, entries: [{ amount: "250.00", ind: "CRDT", date: "2026-03-02", counterpartyIban: a, ref, description: `from ${tag}` }] }))

    const mine = (rows: Array<{ description: string | null }>) => rows.filter((r) => r.description?.endsWith(tag))
    const range = "pageSize=200&from=2026-03-02&to=2026-03-02"
    const both = await get(`/transactions?${range}`)
    expect(mine(both.body.data)).toHaveLength(2)

    const collapsed = await get(`/transactions?${range}&collapseTransfers=true`)
    expect(mine(collapsed.body.data).map((r: any) => [r.creditDebitIndicator, r.transferCollapsed])).toEqual([["DBIT", true]])
    expect(collapsed.body.total).toBe(both.body.total - 1)

    // looking at one of the accounts keeps its own leg
    const accounts = (await get("/accounts")).body
    const idOf = (iban: string) => accounts.find((x: { iban: string }) => x.iban === iban).id
    const single = await get(`/transactions?pageSize=200&accountIds=${idOf(b)}&collapseTransfers=true`)
    expect(mine(single.body.data).map((r: any) => [r.creditDebitIndicator, r.transferCollapsed])).toEqual([["CRDT", undefined]])
  })
})
