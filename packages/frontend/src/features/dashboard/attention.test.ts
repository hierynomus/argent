import { describe, expect, test } from "vitest"
import { mockApi } from "../../../test/fakeApi"
import { account, debt, equityPlan, page, part, pensionPlan, pensionStatement, property, subscription, transaction } from "../../../test/fixtures"
import { renderApp, screen } from "../../../test/render"
import NeedsAttentionCard from "./NeedsAttentionCard.vue"
import { attentionItems, type AttentionInput } from "./attention"

const TODAY = "2026-06-15"
const run = (over: Partial<AttentionInput> = {}) =>
  attentionItems({ today: TODAY, unlabeled: 0, subscriptions: [], accounts: [], mortgages: [], loans: [], properties: [], pensions: [], equity: [], ...over })
const keys = (over: Partial<AttentionInput>) => run(over).map((i) => i.key)

describe("attentionItems", () => {
  test("nothing to do is an empty list", () => expect(run()).toEqual([]))

  test("unlabeled transactions link to the list of exactly those", () => {
    const [item] = run({ unlabeled: 3 })
    expect(item!.title).toBe("3 transactions without a label")
    expect(item!.to).toContain("categories=uncategorized&from=2026-04-15&to=2026-06-15&excludeTransfers=1")
  })

  test("only candidate subscriptions wait for a decision", () => {
    expect(keys({ subscriptions: [subscription({ status: "confirmed" })] })).toEqual([])
    expect(run({ subscriptions: [subscription()] })[0]!.title).toBe("1 possible recurring item to review")
    expect(run({ subscriptions: [subscription({ status: "confirmed", state: "missed" })] })[0]!.title).toBe("1 recurring payment missed")
  })

  test("a checking account that has been quiet for over 35 days has not been imported", () => {
    const quiet = account({ lastTransactionDate: "2026-05-01" })
    expect(run({ accounts: [quiet] })[0]).toMatchObject({ key: "imports", to: "/accounts/a1" })
    expect(keys({ accounts: [account({ lastTransactionDate: "2026-06-01" })] })).toEqual([])
    // savings are quiet by nature, hand-kept accounts have no import, hidden ones are not followed
    expect(keys({ accounts: [{ ...quiet, type: "savings" }, { ...quiet, source: "manual" }, { ...quiet, hidden: true }] })).toEqual([])
  })

  test("a rate period ending within three months", () => {
    const next = (effectiveDate: string) => debt({ parts: [part({ nextRateChange: { effectiveDate, annualInterestRate: "0.04", rateType: "nominal" } })] })
    expect(keys({ mortgages: [next("2026-08-01")] })).toEqual(["rates"])
    expect(keys({ mortgages: [next("2027-08-01")] })).toEqual([])
  })

  test("values, statements and share prices that are over a year old, only for what the user can edit", () => {
    const old = { currentValueDate: "2024-01-01" }
    expect(keys({ properties: [property(old)] })).toEqual(["property"])
    expect(keys({ properties: [property({ ...old, canEdit: false })] })).toEqual([])
    expect(keys({ properties: [property({ currentValueDate: "2026-01-01" })] })).toEqual([])
    expect(keys({ pensions: [pensionPlan({ latestStatement: pensionStatement({ statementDate: "2024-06-01" }) })] })).toEqual(["pensions"])
    expect(keys({ pensions: [pensionPlan({ latestStatement: null, state: "closed" })] })).toEqual([])
    expect(keys({ equity: [equityPlan({ currentPriceDate: "2024-06-01" })] })).toEqual(["equity"])
    expect(keys({ equity: [equityPlan({ currentPriceDate: "2026-01-01" })] })).toEqual([])
  })
})

describe("NeedsAttentionCard", () => {
  const api = (over: Record<string, unknown> = {}) =>
    mockApi({
      "GET /transactions": page([]), "GET /subscriptions": [], "GET /accounts": [], "GET /mortgages": [], "GET /loans": [],
      "GET /properties": [], "GET /pensions": [], "GET /equity": [], ...over,
    })

  test("lists what is waiting, each line a link", async () => {
    const fake = api({ "GET /transactions": { ...page([transaction()]), total: 12 }, "GET /subscriptions": [subscription()] })
    await renderApp(NeedsAttentionCard)
    expect(await screen.findByRole("link", { name: /12 transactions without a label/ })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /1 possible recurring item to review/ })).toHaveAttribute("href", "/subscriptions")
    expect(fake.unmatched).toEqual([])
  })

  test("says so when there is nothing", async () => {
    api()
    await renderApp(NeedsAttentionCard)
    expect(await screen.findByText("Nothing needs attention")).toBeInTheDocument()
  })
})
