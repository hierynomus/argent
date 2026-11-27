import { describe, expect, test } from "bun:test"
import { clientAs, unique, user } from "../../test/helpers"

async function setup() {
  const me = clientAs(user(unique("rule-")))
  const account = (await me.post("/accounts", { name: unique("R "), type: "checking", currency: "EUR" })).body
  const food = (await me.post("/categories", { name: unique("Food ") })).body
  const fun = (await me.post("/categories", { name: unique("Fun ") })).body
  const tx = (counterpartyName: string, extra: object = {}) =>
    me.post("/transactions", { accountId: account.id, bookingDate: "2026-03-05", direction: "DBIT", amount: "10", counterpartyName, ...extra }).then((r) => r.body)
  return { me, account, food, fun, tx }
}

describe("label rules", () => {
  test("a rule created with apply labels matching unlabeled transactions only", async () => {
    const { me, food, fun, tx } = await setup()
    const a = await tx("Albert Heijn 12")
    const b = await tx("Albert Heijn 99", { categoryId: fun.id }) // already labeled: left alone
    const c = await tx("Shell")
    const res = await me.post("/label-rules", { categoryId: food.id, field: "counterpartyName", op: "contains", value: "albert heijn", apply: true })
    expect(res.status).toBe(201)
    expect(res.body.labeled).toBe(1)
    const list = (await me.get(`/transactions?accountId=${a.accountId}&pageSize=50`)).body.data
    const byId = Object.fromEntries(list.map((t: any) => [t.id, t.categoryId]))
    expect(byId[a.id]).toBe(food.id)
    expect(byId[b.id]).toBe(fun.id)
    expect(byId[c.id]).toBeNull()
  })

  test("apply runs every rule over what is still unlabeled; deleting removes the rule", async () => {
    const { me, food, tx } = await setup()
    await me.post("/label-rules", { categoryId: food.id, field: "counterpartyName", value: "jumbo" })
    const t = await tx("JUMBO Zeist")
    expect((await me.post("/label-rules/apply")).body.labeled).toBe(1)
    expect((await me.get(`/transactions?accountId=${t.accountId}`)).body.data[0].categoryId).toBe(food.id)
    const rules = (await me.get("/label-rules")).body
    expect(rules).toHaveLength(1)
    expect((await me.del(`/label-rules/${rules[0].id}`)).status).toBe(204)
    expect((await me.get("/label-rules")).body).toHaveLength(0)
  })

  test("rules are private to their owner and only touch the owner's accounts", async () => {
    const { me, food, tx } = await setup()
    await me.post("/label-rules", { categoryId: food.id, field: "counterpartyName", value: "ikea" })
    const other = clientAs(user(unique("rule-other-")))
    expect((await other.get("/label-rules")).body).toEqual([])
    await tx("IKEA")
    expect((await other.post("/label-rules/apply")).body.labeled).toBe(0)
  })

  test("'and' / 'and not' conditions narrow what a rule labels", async () => {
    const { me, food, tx } = await setup()
    const keep = await tx("Albert Heijn", { description: "boodschappen" })
    const skip = await tx("Albert Heijn", { description: "tabak" })
    const res = await me.post("/label-rules", {
      categoryId: food.id, field: "counterpartyName", value: "albert heijn", apply: true,
      extra: [{ field: "description", op: "contains", value: "tabak", negate: true }],
    })
    expect(res.body.labeled).toBe(1)
    expect(res.body.rule.extra).toEqual([{ field: "description", op: "contains", value: "tabak", negate: true }])
    const byId = Object.fromEntries((await me.get(`/transactions?accountId=${keep.accountId}`)).body.data.map((t: any) => [t.id, t.categoryId]))
    expect(byId[keep.id]).toBe(food.id)
    expect(byId[skip.id]).toBeNull()
  })

  test("validates the body and the label", async () => {
    const { me } = await setup()
    expect((await me.post("/label-rules", { categoryId: "nope", field: "description", value: "x" })).status).toBe(400)
    expect((await me.post("/label-rules", { categoryId: "00000000-0000-4000-8000-000000000000", field: "description", value: "x" })).status).toBe(400)
  })
})
