import { describe, expect, test, vi } from "vitest"
import { mockApi } from "../../../test/fakeApi"
import { renderApp, screen, waitFor } from "../../../test/render"
import ExtraPaymentPreview from "./ExtraPaymentPreview.vue"

const shorten = { effect: "shorten_term", interestTotal: 30000, endDate: "2033-01-01", monthlyPayment: 1000, interestSaved: 4000, monthsSaved: 14 }
const lower = { effect: "lower_payment", interestTotal: 32500, endDate: "2034-03-01", monthlyPayment: 880, interestSaved: 1500, monthsSaved: 0 }
const preview = (outcome: object, alternative: object) => ({
  balanceBefore: 90000, applied: 10000, paysOff: false, current: { interestTotal: 34000, endDate: "2034-03-01", monthlyPayment: 1000 }, outcome, alternative,
})

const URL = "POST /mortgages/:id/parts/:pid/payments/preview"
const setup = async (answer: object, onChoose = vi.fn()) => {
  const api = mockApi({ [URL]: answer })
  const body = { paymentDate: "2027-01-01", amount: "10000", effect: "shorten_term" }
  const r = await renderApp(ExtraPaymentPreview, { props: { kind: "mortgages", debtId: "m1", partId: "p1", currency: "EUR", body, extraCount: 0, onChoose } })
  return { api, onChoose, ...r }
}

describe("ExtraPaymentPreview", () => {
  test("shortening the term: interest saved, months shorter, and the other choice for comparison", async () => {
    const { api, user, onChoose } = await setup(preview(shorten, lower))
    expect(await screen.findByText("1 year 2 months shorter")).toBeInTheDocument()
    expect(screen.getByText(/4[.,]000/, { selector: "p.text-2xl" })).toBeInTheDocument()
    expect(screen.getByText(/Lowering the payment instead/)).toBeInTheDocument()
    expect(api.calls("POST")[0]!.body).toMatchObject({ amount: "10000", effect: "shorten_term" })
    await user.click(screen.getByRole("button", { name: "Use that" }))
    expect(onChoose).toHaveBeenCalledWith("lower_payment")
  })

  test("lowering the payment shows the new monthly amount instead of a term", async () => {
    await setup(preview(lower, shorten))
    await waitFor(() => expect(screen.getByText("Monthly payment")).toBeInTheDocument())
    expect(screen.getByText(/less a month/)).toBeInTheDocument()
    expect(screen.getByText(/Shortening the term instead/)).toHaveTextContent("paid off 1 year 2 months sooner")
  })
})
