import { describe, expect, test } from "bun:test"
import { api, get, post, unique, upload, uniqueIban } from "../../test/helpers"
import { settleBackgroundJobs } from "../services/backgroundJobs"

const mt940 = (iban: string, amount = "12,50") => `:20:T
:25:${iban}
:60F:C260301EUR100,00
:61:2603020303D${amount}NMSC//
:86:/TRTP/SEPA OVERBOEKING/IBAN/NL91ABNA0417164300/NAME/Albert Heijn/REMI/Boodschappen
:62F:C260303EUR87,50
`

describe("MT940 import", () => {
  test("creates the account, imports the lines and skips them the second time", async () => {
    const iban = uniqueIban()
    const first = await upload("/import/mt940", "a.sta", mt940(iban), "text/plain")
    expect(first.status).toBe(201)
    expect(first.body.results[0]).toMatchObject({ accountIban: iban, imported: 1, skipped: 0 })
    const again = await upload("/import/mt940", "a.sta", mt940(iban), "text/plain")
    expect(again.body.results[0]).toMatchObject({ imported: 0, skipped: 1 })
    await settleBackgroundJobs()
    const acct = (await get("/accounts")).body.find((a: any) => a.iban === iban)
    expect(acct.openingBalance).toBe("100.00")
    const txs = (await get(`/transactions?accountId=${acct.id}`)).body.data
    expect(txs[0]).toMatchObject({ amount: "12.50", creditDebitIndicator: "DBIT", counterpartyName: "Albert Heijn", bookingDate: "2026-03-03" })
  })

  test("labels what comes in with the user's rules", async () => {
    const food = (await post("/categories", { name: unique("Food ") })).body
    await post("/label-rules", { categoryId: food.id, field: "counterpartyName", value: "albert heijn" })
    const iban = uniqueIban()
    await upload("/import/mt940", "a.sta", mt940(iban), "text/plain")
    const acct = (await get("/accounts")).body.find((a: any) => a.iban === iban)
    expect((await get(`/transactions?accountId=${acct.id}`)).body.data[0].categoryId).toBe(food.id)
  })

  test("says so when the file is not MT940", async () => {
    const res = await upload("/import/mt940", "x.txt", "hello", "text/plain")
    expect(res.status).toBe(422)
  })
})

describe("CSV import", () => {
  const rows = [
    { bookingDate: "2026-03-01", amount: "-4.50", description: "Coffee" },
    { bookingDate: "2026-03-01", amount: "-4.50", description: "Coffee" }, // a second, identical coffee
    { bookingDate: "2026-03-02", amount: "1500", description: "Salary", counterpartyName: "Employer" },
  ]
  test("imports mapped rows into a manual account; a second run adds nothing; identical rows both count", async () => {
    const account = (await post("/accounts", { name: unique("Csv "), type: "checking", currency: "EUR" })).body
    const first = await post("/import/csv", { accountId: account.id, rows })
    expect(first.status).toBe(201)
    expect(first.body).toMatchObject({ imported: 3, skipped: 0 })
    const again = await post("/import/csv", { accountId: account.id, rows })
    expect(again.body).toMatchObject({ imported: 0, skipped: 3 })
    const txs = (await get(`/transactions?accountId=${account.id}`)).body.data
    expect(txs).toHaveLength(3)
    expect(txs.find((t: any) => t.description === "Salary")).toMatchObject({ creditDebitIndicator: "CRDT", amount: "1500.00", counterpartyName: "Employer" })
    expect(txs.filter((t: any) => t.creditDebitIndicator === "DBIT")).toHaveLength(2)
  })

  test("validates rows and the account", async () => {
    const account = (await post("/accounts", { name: unique("Csv "), type: "checking", currency: "EUR" })).body
    expect((await post("/import/csv", { accountId: account.id, rows: [] })).status).toBe(400)
    expect((await post("/import/csv", { accountId: account.id, rows: [{ bookingDate: "2026-13-45", amount: "1" }] })).status).toBe(400)
    expect((await post("/import/csv", { accountId: account.id, rows: [{ bookingDate: "2026-03-01", amount: "1,5" }] })).status).toBe(400)
    expect((await post("/import/csv", { accountId: "00000000-0000-4000-8000-000000000000", rows: [{ bookingDate: "2026-03-01", amount: "1" }] })).status).toBe(404)
  })
})
