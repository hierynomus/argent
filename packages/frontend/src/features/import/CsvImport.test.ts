import { describe, expect, test } from "vitest"
import { mockApi } from "../../../test/fakeApi"
import { account } from "../../../test/fixtures"
import { renderApp, screen, waitFor } from "../../../test/render"
import CsvImport from "./CsvImport.vue"

const CSV = 'Datum;Omschrijving;Bedrag\n02-03-2026;Koffie;-4,50\n05-03-2026;Salaris;2.500,00\nkapot;x;1\n'
const setup = async () => {
  const api = mockApi({
    "GET /accounts": [account({ id: "a1", name: "Everyday" }), account({ id: "a2", name: "Savings" })],
    "POST /import/csv": ({ body }: any) => ({ accountIban: "NL01", imported: body.rows.length, skipped: 0 }),
  })
  return { api, ...(await renderApp(CsvImport)) }
}

describe("CsvImport", () => {
  test("guesses the columns, shows what is ready and sends the mapped rows", async () => {
    localStorage.clear()
    const { api, user } = await setup()
    await screen.findByRole("option", { name: "Savings" })
    await user.selectOptions(screen.getByLabelText("Account for the CSV"), "a1")
    await user.upload(screen.getByLabelText("CSV file"), new File([CSV], "bank.csv", { type: "text/csv" }))
    expect(await screen.findByText(/2/, { selector: "span.font-medium" })).toBeInTheDocument()
    expect(screen.getByText(/1 skipped/)).toBeInTheDocument()
    expect(screen.getByText(/Line 4: date/)).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Import 2 rows" }))
    await waitFor(() => expect(api.calls("POST", "/import/csv")).toHaveLength(1))
    expect(api.calls("POST", "/import/csv")[0]!.body).toEqual({
      accountId: "a1",
      rows: [
        { bookingDate: "2026-03-02", amount: "-4.50", description: "Koffie" },
        { bookingDate: "2026-03-05", amount: "2500.00", description: "Salaris" },
      ],
    })
    expect(await screen.findByText("2 imported, 0 already there.")).toBeInTheDocument()
  })

  test("nothing can be sent before an account is chosen", async () => {
    localStorage.clear()
    const { user } = await setup()
    await user.upload(screen.getByLabelText("CSV file"), new File([CSV], "bank.csv", { type: "text/csv" }))
    expect(await screen.findByRole("button", { name: "Import 2 rows" })).toBeDisabled()
  })
})
