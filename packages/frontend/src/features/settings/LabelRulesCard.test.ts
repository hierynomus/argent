import { describe, expect, test } from "vitest"
import { mockApi } from "../../../test/fakeApi"
import { category } from "../../../test/fixtures"
import { renderApp, screen, waitFor, within } from "../../../test/render"
import LabelRulesCard from "./LabelRulesCard.vue"

const rule = { id: "r1", categoryId: "11111111-1111-4111-8111-111111111111", field: "counterpartyName", op: "contains", value: "albert heijn", direction: null, createdAt: "2026-01-01" }
const setup = async (rules: any[] = [rule]) => {
  const api = mockApi({
    "GET /categories": [category({ id: "11111111-1111-4111-8111-111111111111", name: "Groceries" })],
    "GET /label-rules": rules,
    "POST /label-rules": () => ({ rule, labeled: 3 }),
    "POST /label-rules/apply": () => ({ labeled: 5 }),
    "DELETE /label-rules/:id": () => new Response(null, { status: 204 }),
  })
  return { api, ...(await renderApp(LabelRulesCard)) }
}

describe("LabelRulesCard", () => {
  test("lists the rules in words", async () => {
    await setup()
    expect(await screen.findByText("“albert heijn”")).toBeInTheDocument()
    expect(screen.getByText("Groceries")).toBeInTheDocument()
  })

  test("adds a rule and reports how many transactions it labeled", async () => {
    const { api, user } = await setup([])
    await user.type(await screen.findByLabelText("Rule text"), "jumbo")
    await user.click(screen.getByLabelText("Rule label"))
    await user.click(within(screen.getByRole("listbox")).getByText("Groceries"))
    await user.click(screen.getByRole("button", { name: "Add rule" }))
    await waitFor(() => expect(api.calls("POST", "/label-rules")).toHaveLength(1))
    expect(api.calls("POST", "/label-rules")[0]!.body).toMatchObject({ categoryId: "11111111-1111-4111-8111-111111111111", field: "counterpartyName", op: "contains", value: "jumbo", apply: true })
    expect(await screen.findByText(/3 unlabeled transactions labeled/)).toBeInTheDocument()
  })

  test("applies the rules to existing transactions", async () => {
    const { user } = await setup()
    await user.click(await screen.findByRole("button", { name: "Apply to existing" }))
    expect(await screen.findByText("5 transactions labeled.")).toBeInTheDocument()
  })

  test("extra 'and' / 'and not' conditions are sent with the rule", async () => {
    const { api, user } = await setup([])
    await user.type(await screen.findByLabelText("Rule text"), "albert heijn")
    await user.click(screen.getByRole("button", { name: "+ and not…" }))
    await user.type(screen.getByLabelText("Condition 1 text"), "tabak")
    await user.click(screen.getByLabelText("Rule label"))
    await user.click(within(screen.getByRole("listbox")).getByText("Groceries"))
    await user.click(screen.getByRole("button", { name: "Add rule" }))
    await waitFor(() => expect(api.calls("POST", "/label-rules")).toHaveLength(1))
    expect(api.calls("POST", "/label-rules")[0]!.body.extra).toEqual([{ field: "description", op: "contains", value: "tabak", negate: true }])
  })

  test("a rule's extra conditions are shown in words", async () => {
    await setup([{ ...rule, extra: [{ field: "description", op: "contains", value: "tabak", negate: true }] }])
    expect(await screen.findByText("and not description contains “tabak”")).toBeInTheDocument()
  })
})
