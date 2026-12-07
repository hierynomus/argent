import { describe, expect, test } from "bun:test"
import { del, get, patch, post, unique } from "../../test/helpers"

const NIL = "00000000-0000-0000-0000-000000000000"

// Mortgages and loans share one implementation shape, so one suite covers both.
for (const kind of ["mortgages", "loans"] as const) {
  describe(`${kind}`, () => {
    const base = `/${kind}`
    const create = (body: object = {}) => post(base, { name: unique(kind), ...body })
    /** There is no GET /:id — the list endpoint is the read model. */
    const detail = async (id: string) => (await get(base)).body.find((d: any) => d.id === id)
    const part = (over: object = {}) => ({
      name: "Part 1", type: "annuity", principal: "120000", annualInterestRate: "0.06",
      startDate: "2020-01-01", endDate: "2030-01-01", ...over,
    })

    test("create / list / rename / delete", async () => {
      const r = await create({ name: `  ${unique("d")} `, currency: "USD" })
      expect(r.status).toBe(201)
      expect(r.body.currency).toBe("USD")
      expect(r.body.name).toBe(r.body.name.trim())

      const listed = (await get(base)).body.find((d: any) => d.id === r.body.id)
      expect(listed).toMatchObject({ isOwner: true, canEdit: true })
      expect(listed.parts).toEqual([])

      const renamed = await patch(`${base}/${r.body.id}`, { name: "Renamed", currency: "EUR" })
      expect(renamed.body).toMatchObject({ name: "Renamed", currency: "EUR" })

      expect((await del(`${base}/${r.body.id}`)).status).toBe(204)
      expect((await patch(`${base}/${r.body.id}`, { name: "gone" })).status).toBe(404)
    })

    test("create/update validation", async () => {
      expect((await post(base, { name: " " })).status).toBe(400)
      expect((await post(base, { name: "x", currency: "GBP" })).status).toBe(400)
      const d = (await create()).body
      expect((await patch(`${base}/${d.id}`, {})).status).toBe(400) // nothing to update
      expect((await patch(`${base}/${d.id}`, { currency: "CHF" })).status).toBe(400)
      expect((await patch(`${base}/${NIL}`, { name: "x" })).status).toBe(404)
    })

    test("adding a part computes the amortization state", async () => {
      const d = (await create()).body
      const r = await post(`${base}/${d.id}/parts`, part({ startDate: "2020-01-01", endDate: "2030-01-01" }))
      expect(r.status).toBe(201)
      expect(r.body).toMatchObject({ name: "Part 1", type: "annuity" })
      expect(r.body.totalMonths).toBe(120)
      expect(r.body.originalMonthlyPayment).toBeCloseTo(1332.25, 1)
      expect(r.body.extraPayments).toEqual([])
      expect(parseFloat(r.body.principal)).toBe(120000)

      const listed = await detail(d.id)
      expect(listed.parts).toHaveLength(1)
      expect(listed.totalCurrentBalance).toBe(listed.parts[0].currentBalance)
      expect(listed.totalMonthlyPayment).toBe(listed.parts[0].monthlyPayment)
    })

    test("rate changes: add, list, validate, remove; the part reprices from the change", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part({ principal: "100000", annualInterestRate: "0.024", startDate: "2020-01-01", endDate: "2030-01-01" }))).body
      expect(p).toMatchObject({ rates: [], currentRate: { annualInterestRate: "0.024000" }, nextRateChange: null })

      const url = `${base}/${d.id}/parts/${p.id}/rates`
      const added = await post(url, { effectiveDate: "2040-01-01", annualInterestRate: "0.05" })
      expect(added.status).toBe(400) // after the end of the part
      expect((await post(url, { effectiveDate: "2020-01-01", annualInterestRate: "0.05" })).status).toBe(400) // not after the start
      expect((await post(url, { effectiveDate: "2025-01-01", annualInterestRate: "abc" })).status).toBe(400)
      expect((await post(url, { effectiveDate: "2025-01-01", annualInterestRate: "0.06", rateType: "weekly" })).status).toBe(400)

      const before = (await detail(d.id)).parts[0]
      const ok = await post(url, { effectiveDate: "2027-01-01", annualInterestRate: "0.06" })
      expect(ok.status).toBe(201)
      expect(ok.body).toMatchObject({ effectiveDate: "2027-01-01", annualInterestRate: "0.060000", rateType: "nominal" })
      expect((await post(url, { effectiveDate: "2027-01-01", annualInterestRate: "0.07" })).status).toBe(409) // one change per date

      const after = (await detail(d.id)).parts[0]
      expect(after.rates.map((r: any) => r.effectiveDate)).toEqual(["2027-01-01"])
      expect(after.nextRateChange).toMatchObject({ effectiveDate: "2027-01-01", annualInterestRate: "0.060000" })
      expect(after.currentBalance).toBe(before.currentBalance) // today is before the change: nothing is charged differently yet

      expect((await del(`${url}/${ok.body.id}`)).status).toBe(204)
      expect((await del(`${url}/${ok.body.id}`)).status).toBe(404)
      expect((await detail(d.id)).parts[0].rates).toEqual([])
    })

    test("a past rate change moves the balance and the payment", async () => {
      const d = (await create()).body
      const plain = (await post(`${base}/${d.id}/parts`, part({ principal: "100000", annualInterestRate: "0.024", startDate: "2020-01-01", endDate: "2040-01-01" }))).body
      const changed = (await post(`${base}/${d.id}/parts`, part({ principal: "100000", annualInterestRate: "0.024", startDate: "2020-01-01", endDate: "2040-01-01" }))).body
      await post(`${base}/${d.id}/parts/${changed.id}/rates`, { effectiveDate: "2022-01-01", annualInterestRate: "0.08" })
      const parts = (await detail(d.id)).parts
      const [a, b] = [parts.find((x: any) => x.id === plain.id), parts.find((x: any) => x.id === changed.id)]
      expect(b.currentBalance).toBeGreaterThan(a.currentBalance) // paying 8% instead of 2.4% for years
      expect(b.monthlyInterest).toBeGreaterThan(a.monthlyInterest * 2)
      expect(b.currentRate.annualInterestRate).toBe("0.080000")
    })

    test("a part can be created with its rate changes in one request, and previewed with them", async () => {
      const d = (await create()).body
      const body = part({ principal: "100000", annualInterestRate: "0.024", startDate: "2020-01-01", endDate: "2040-01-01", rates: [{ effectiveDate: "2030-01-01", annualInterestRate: "0.05" }, { effectiveDate: "2035-01-01", annualInterestRate: "0.04", rateType: "effective" }] })
      const r = await post(`${base}/${d.id}/parts`, body)
      expect(r.status).toBe(201)
      expect(r.body.rates.map((x: any) => [x.effectiveDate, x.rateType])).toEqual([["2030-01-01", "nominal"], ["2035-01-01", "effective"]])
      expect(r.body.nextRateChange).toMatchObject({ effectiveDate: "2030-01-01" })
      expect((await post(`${base}/${d.id}/parts`, { ...body, rates: [{ effectiveDate: "2030-01-01", annualInterestRate: "0.05" }, { effectiveDate: "2030-01-01", annualInterestRate: "0.06" }] })).status).toBe(400) // one per date
      expect((await post(`${base}/${d.id}/parts`, { ...body, rates: [{ effectiveDate: "2050-01-01", annualInterestRate: "0.05" }] })).status).toBe(400) // outside the term
      const preview = await post(`${base}/preview-part`, { ...body, name: undefined })
      expect(preview.body.nextRateChange).toMatchObject({ effectiveDate: "2030-01-01", annualInterestRate: "0.05" })
    })

    test("how an annuity is recalculated at a reset is an option of the part", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part())).body
      expect(p.resetRecalculation).toBe("contract")
      const r = await patch(`${base}/${d.id}/parts/${p.id}`, { resetRecalculation: "remaining" })
      expect(r.body.resetRecalculation).toBe("remaining")
      expect((await patch(`${base}/${d.id}/parts/${p.id}`, { resetRecalculation: "whenever" })).status).toBe(400)
      expect((await post(`${base}/${d.id}/parts`, part({ resetRecalculation: "remaining" }))).body.resetRecalculation).toBe("remaining")
    })

    describe("closing a part at the end of its fixed-rate period", () => {
      const open = async () => {
        const d = (await create()).body
        const old = (await post(`${base}/${d.id}/parts`, part({ name: "Old", type: "linear", principal: "120000", annualInterestRate: "0.03", startDate: "2020-01-01", endDate: "2030-01-01" }))).body
        return { d, old, url: `${base}/${d.id}/parts/${old.id}` }
      }
      const next = (over: object = {}) => ({ name: "New", type: "annuity", principal: "50000", annualInterestRate: "0.04", endDate: "2035-01-01", ...over })

      test("carry-over says what is left on a day", async () => {
        const { url } = await open()
        const r = await get(`${url}/carry-over?date=2025-01-01`)
        expect(r.status).toBe(200)
        expect(r.body).toEqual({ date: "2025-01-01", balance: 60000 }) // 60 of 120 payments of 1000
        expect((await get(`${url}/carry-over`)).status).toBe(400)
        expect((await get(`${url}/carry-over?date=soon`)).status).toBe(400)
      })

      test("closes the part, starts the new ones that day, and counts the rest as repaid", async () => {
        const { d, old, url } = await open()
        const r = await post(`${url}/close`, { closedOn: "2025-01-01", continuation: [next(), next({ name: "Second", principal: "5000.50", type: "linear" })] })
        expect(r.status).toBe(201)
        expect(r.body).toMatchObject({ carriedOver: 60000, repaid: 4999.5 })
        expect(r.body.closed).toMatchObject({ closedOn: "2025-01-01", currentBalance: 0, monthlyPayment: 0, carriedOver: 60000 })
        expect(r.body.created).toHaveLength(2)
        expect(r.body.created[0]).toMatchObject({ name: "New", startDate: "2025-01-01", continuesPartId: old.id, principal: "50000.00" })

        const parts = (await detail(d.id)).parts
        expect(parts).toHaveLength(3)
        // the old part owes nothing; the new ones owe what is left of them (they started in 2025 and have paid since)
        const owed = r.body.created.reduce((sum: number, x: any) => sum + x.currentBalance, 0)
        expect((await detail(d.id)).totalCurrentBalance).toBeCloseTo(owed, 1)
        expect(owed).toBeGreaterThan(0)
        expect(owed).toBeLessThan(55000.5)
      })

      test("nothing continued: the whole remainder is repaid", async () => {
        const { url } = await open()
        const r = await post(`${url}/close`, { closedOn: "2025-01-01" })
        expect(r.status).toBe(201)
        expect(r.body).toMatchObject({ carriedOver: 60000, repaid: 60000, created: [] })
      })

      test("refuses what does not add up", async () => {
        const { url } = await open()
        const tooMuch = await post(`${url}/close`, { closedOn: "2025-01-01", continuation: [next({ principal: "60000.01" })] })
        expect(tooMuch.status).toBe(400)
        expect(tooMuch.body.error).toContain("60000.00")
        expect((await post(`${url}/close`, { closedOn: "2019-01-01" })).status).toBe(400) // before the start
        expect((await post(`${url}/close`, { closedOn: "2031-01-01" })).status).toBe(400) // after the end
        expect((await post(`${url}/close`, { closedOn: "2025-01-01", continuation: [next({ endDate: "2024-01-01" })] })).status).toBe(400) // ends before it starts
        expect((await post(`${url}/close`, { closedOn: "2025-01-01", continuation: [next({ name: "" })] })).status).toBe(400)
      })

      test("a closed part cannot be closed again; reopening brings its balance back", async () => {
        const { d, url } = await open()
        await post(`${url}/close`, { closedOn: "2025-01-01" })
        expect((await post(`${url}/close`, { closedOn: "2026-01-01" })).status).toBe(409)
        expect((await detail(d.id)).totalCurrentBalance).toBe(0)
        expect((await del(`${url}/close`)).status).toBe(204)
        expect((await detail(d.id)).totalCurrentBalance).toBeGreaterThan(0)
        expect((await del(`${url}/close`)).status).toBe(409) // not closed any more
      })

      test("needs edit access and the right debt", async () => {
        const { old, url } = await open()
        const other = (await create()).body
        expect((await post(`${base}/${NIL}/parts/${old.id}/close`, { closedOn: "2025-01-01" })).status).toBe(404)
        expect((await post(`${base}/${other.id}/parts/${old.id}/close`, { closedOn: "2025-01-01" })).status).toBe(404)
        expect((await get(`${base}/${other.id}/parts/${old.id}/carry-over?date=2025-01-01`)).status).toBe(404)
        expect((await post(`${url}/close`, { closedOn: "2025-01-01", continuation: Array.from({ length: 11 }, () => next({ principal: "1" })) })).status).toBe(400) // at most 10 new parts
      })
    })

    test("rate changes need edit access, and belong to the part of that debt", async () => {
      const d = (await create()).body
      const other = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part())).body
      const rate = { effectiveDate: "2025-01-01", annualInterestRate: "0.05" }
      expect((await post(`${base}/${NIL}/parts/${p.id}/rates`, rate)).status).toBe(404)
      expect((await post(`${base}/${other.id}/parts/${p.id}/rates`, rate)).status).toBe(404) // not that debt's part
      expect((await del(`${base}/${d.id}/parts/${NIL}/rates/${NIL}`)).status).toBe(404)
    })

    test("preview-part computes a part without saving it (and needs no name)", async () => {
      const before = (await get(base)).body.length
      const r = await post(`${base}/preview-part`, { type: "annuity", principal: "250000", annualInterestRate: "0.0315", startDate: "2018-10-09", endDate: "2048-11-01", firstPaymentDate: "2018-12-01" })
      expect(r.status).toBe(200)
      expect(r.body).toMatchObject({ originalMonthlyPayment: 1076.43, totalMonths: 360, capitalizedInterest: 486.9 })
      expect(r.body.currentBalance).toBeGreaterThan(100000)
      expect((await get(base)).body).toHaveLength(before) // nothing was created
      const plain = await post(`${base}/preview-part`, { type: "linear", principal: "12000", annualInterestRate: "0.05", startDate: "2024-01-01", endDate: "2025-01-01" })
      expect(plain.body).toMatchObject({ originalMonthlyPayment: 1000, capitalizedInterest: 0 })
    })

    test("preview-part validates like creating a part", async () => {
      const part = { type: "annuity", principal: "1000", annualInterestRate: "0.05", startDate: "2024-01-01", endDate: "2025-01-01" }
      expect((await post(`${base}/preview-part`, { ...part, endDate: "2023-01-01" })).status).toBe(400)
      expect((await post(`${base}/preview-part`, { ...part, principal: "0" })).status).toBe(400)
      expect((await post(`${base}/preview-part`, { ...part, firstPaymentDate: "2023-12-01" })).status).toBe(400)
      expect((await post(`${base}/preview-part`, {})).status).toBe(400)
    })

    test("an extra payment can shorten the term (default) or lower the payment", async () => {
      const d = (await create()).body
      const make = async () => (await post(`${base}/${d.id}/parts`, part({ principal: "100000", annualInterestRate: "0.024", startDate: "2020-01-01", endDate: "2030-01-01" }))).body
      const [a, b, c] = [await make(), await make(), await make()]
      const pay = (id: string, body: object) => post(`${base}/${d.id}/parts/${id}/payments`, { paymentDate: "2022-06-10", amount: "20000", ...body })
      expect((await pay(a.id, {})).body.effect).toBe("shorten_term")
      expect((await pay(b.id, { effect: "lower_payment" })).body.effect).toBe("lower_payment")
      expect((await pay(c.id, { effect: "sometimes" })).status).toBe(400)

      const parts = (await detail(d.id)).parts
      const [shorter, lower] = [a, b].map((x) => parts.find((p: any) => p.id === x.id))
      expect(lower.extraPayments[0].effect).toBe("lower_payment")
      expect(lower.monthlyPayment).toBeLessThan(shorter.monthlyPayment - 100) // the installment went down...
      expect(lower.projectedEndDate).toBe("2030-01-01") // ...and the end date stayed
      expect(shorter.projectedEndDate < "2030-01-01").toBe(true) // whereas the other ends earlier
    })

    test("a first payment date adds the partial month's interest to the loan", async () => {
      const d = (await post(base, { name: unique("fp") })).body
      const body = part({ principal: "250000", annualInterestRate: "0.0315", startDate: "2018-10-09", endDate: "2048-11-01", firstPaymentDate: "2018-12-01" })
      const r = await post(`${base}/${d.id}/parts`, body)
      expect(r.status).toBe(201)
      expect(r.body).toMatchObject({ firstPaymentDate: "2018-12-01", originalMonthlyPayment: 1076.43, totalMonths: 360 })
      expect((await post(`${base}/${d.id}/parts`, part({ ...body, firstPaymentDate: "2018-10-01" }))).status).toBe(400) // before the payout
      expect((await post(`${base}/${d.id}/parts`, part({ ...body, endDate: "2018-11-01" }))).status).toBe(400) // ends before the first payment
      const plain = (await post(`${base}/${d.id}/parts`, part({ principal: "1000", startDate: "2024-01-01", endDate: "2025-01-01" }))).body
      expect(plain.firstPaymentDate).toBeNull()
    })

    test("the rate type defaults to nominal, can be set to effective on creation, and changed on update", async () => {
      const d = (await create()).body
      const nominal = (await post(`${base}/${d.id}/parts`, part())).body
      expect(nominal.rateType).toBe("nominal")

      const eff = (await post(`${base}/${d.id}/parts`, part({ principal: "28500", annualInterestRate: "0.059", rateType: "effective", startDate: "2024-11-28", endDate: "2027-12-28" }))).body
      expect(eff.rateType).toBe("effective")
      expect(eff.totalMonths).toBe(37)
      expect(eff.originalMonthlyPayment).toBe(842.36)

      const flipped = await patch(`${base}/${d.id}/parts/${eff.id}`, { rateType: "nominal" })
      expect(flipped.status).toBe(200)
      expect(flipped.body.rateType).toBe("nominal")
      expect(flipped.body.originalMonthlyPayment).toBe(844.34)
      expect((await detail(d.id)).parts.find((p: any) => p.id === eff.id).rateType).toBe("nominal")
    })

    test("every part carries its full computed state, including the projected end date, which extra payments pull forward", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part({ principal: "28500", annualInterestRate: "0.059", rateType: "effective", startDate: "2024-11-28", endDate: "2027-12-28" }))).body
      for (const key of ["currentBalance", "monthlyPayment", "monthlyInterest", "monthlyPrincipal", "originalMonthlyPayment", "totalMonths", "monthsElapsed", "monthsRemaining", "projectedEndDate"]) {
        expect(p[key], key).toBeDefined()
      }
      expect(p.projectedEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      const before = (await detail(d.id)).parts[0]
      expect(before.projectedEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)

      // a large extra payment in the past shortens the loan (the payment stays the same)
      expect((await post(`${base}/${d.id}/parts/${p.id}/payments`, { paymentDate: "2025-03-10", amount: "10000" })).status).toBe(201)
      const after = (await detail(d.id)).parts[0]
      expect(after.monthsRemaining).toBeLessThan(before.monthsRemaining)
      expect(after.projectedEndDate < before.projectedEndDate).toBe(true)
      expect(after.originalMonthlyPayment).toBe(before.originalMonthlyPayment)
    })

    test("an unknown rate type is rejected", async () => {
      const d = (await create()).body
      expect((await post(`${base}/${d.id}/parts`, part({ rateType: "weekly" }))).status).toBe(400)
      const p = (await post(`${base}/${d.id}/parts`, part())).body
      expect((await patch(`${base}/${d.id}/parts/${p.id}`, { rateType: "weekly" })).status).toBe(400)
    })

    test("totals add up over several parts", async () => {
      const d = (await create()).body
      await post(`${base}/${d.id}/parts`, part({ type: "interest_only", principal: "100000", annualInterestRate: "0.12", startDate: "2020-01-01", endDate: "2050-01-01" }))
      await post(`${base}/${d.id}/parts`, part({ type: "interest_only", principal: "50000", annualInterestRate: "0.12", startDate: "2020-01-01", endDate: "2050-01-01" }))
      const listed = await detail(d.id)
      expect(listed.parts).toHaveLength(2)
      expect(listed.totalCurrentBalance).toBe(150000)
      expect(listed.totalMonthlyPayment).toBe(1500) // 1% a month on 150k
    })

    test("a part can be deleted", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part())).body
      expect((await del(`${base}/${d.id}/parts/${p.id}`)).status).toBe(204)
      expect((await detail(d.id)).parts).toEqual([])
    })

    test("part validation", async () => {
      const d = (await create()).body
      const url = `${base}/${d.id}/parts`
      expect((await post(url, part({ name: " " }))).status).toBe(400)
      expect((await post(url, part({ type: "balloon" }))).body.error).toContain("type must be linear, annuity, or interest_only")
      expect((await post(url, part({ principal: "0" }))).status).toBe(400)
      expect((await post(url, part({ principal: "lots" }))).status).toBe(400)
      expect((await post(url, part({ annualInterestRate: "-0.01" }))).status).toBe(400)
      expect((await post(url, part({ startDate: "2020-02-30" }))).status).toBe(400)
      const order = await post(url, part({ startDate: "2030-01-01", endDate: "2020-01-01" }))
      expect(order.status).toBe(400)
      expect(order.body.error).toContain("endDate must be after startDate")
      expect((await post(`${base}/${NIL}/parts`, part())).status).toBe(404)
    })

    test("update a part (rate, end date, name); empty update is rejected", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part())).body
      const r = await patch(`${base}/${d.id}/parts/${p.id}`, { name: "Renamed", annualInterestRate: "0.03", endDate: "2035-01-01" })
      expect(r.status).toBe(200)
      expect(r.body.name).toBe("Renamed")
      expect(parseFloat(r.body.annualInterestRate)).toBeCloseTo(0.03)
      expect(r.body.endDate).toBe("2035-01-01")
      expect((await patch(`${base}/${d.id}/parts/${p.id}`, {})).status).toBe(400)
      expect((await patch(`${base}/${d.id}/parts/${p.id}`, { annualInterestRate: "x" })).status).toBe(400)
    })

    test("extra payments lower the balance and can be deleted", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part({ type: "interest_only", startDate: "2020-01-01", endDate: "2040-01-01" }))).body
      expect((await detail(d.id)).parts[0].currentBalance).toBe(120000)

      const pay = await post(`${base}/${d.id}/parts/${p.id}/payments`, { paymentDate: "2021-06-15", amount: "20000", notes: "bonus" })
      expect(pay.status).toBe(201)
      expect(pay.body).toMatchObject({ notes: "bonus" })

      const after = (await detail(d.id)).parts[0]
      expect(after.currentBalance).toBe(100000)
      expect(after.extraPayments).toHaveLength(1)

      const delRes = await del(`${base}/${d.id}/parts/${p.id}/payments/${pay.body.id}`)
      expect(delRes.status).toBe(204)
      expect((await detail(d.id)).parts[0].currentBalance).toBe(120000)
    })

    test("previews what one more extra payment would save, without saving it", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part({ endDate: "2035-01-01" }))).body
      const url = `${base}/${d.id}/parts/${p.id}/payments/preview`
      const body = { paymentDate: "2027-03-01", amount: "10000" }

      const shorten = (await post(url, body)).body
      expect(shorten.outcome.effect).toBe("shorten_term")
      expect(shorten.outcome.interestSaved).toBeGreaterThan(0)
      expect(shorten.outcome.monthsSaved).toBeGreaterThan(0)
      expect(shorten.outcome.endDate < shorten.current.endDate).toBe(true)
      expect(shorten.applied).toBe(10000)

      // lowering the payment keeps the end date and saves less interest
      expect(shorten.alternative.effect).toBe("lower_payment")
      expect(shorten.alternative.endDate).toBe(shorten.current.endDate)
      expect(shorten.alternative.monthlyPayment).toBeLessThan(shorten.current.monthlyPayment)
      expect(shorten.alternative.interestSaved).toBeGreaterThan(0)
      expect(shorten.alternative.interestSaved).toBeLessThan(shorten.outcome.interestSaved)

      const lower = (await post(url, { ...body, effect: "lower_payment" })).body
      expect(lower.outcome).toEqual(shorten.alternative)

      // nothing was stored, and more than the balance only repays the balance
      expect((await detail(d.id)).parts[0].extraPayments).toEqual([])
      const all = (await post(url, { ...body, amount: "9999999" })).body
      expect(all.paysOff).toBe(true)
      expect(all.applied).toBe(all.balanceBefore)

      expect((await post(url, { paymentDate: "x", amount: "1" })).status).toBe(400)
      expect((await post(`${base}/${d.id}/parts/${NIL}/payments/preview`, body)).status).toBe(404)
    })

    test("a part reports what its extra payments saved, and null without any", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part())).body
      expect((await detail(d.id)).parts[0].extraImpact).toBeNull()

      await post(`${base}/${d.id}/parts/${p.id}/payments`, { paymentDate: "2021-03-10", amount: "10000" })
      const impact = (await detail(d.id)).parts[0].extraImpact
      expect(impact).toMatchObject({ count: 1, totalExtra: 10000, endDateWithoutExtra: "2030-01-01" })
      expect(impact.interestSaved).toBeGreaterThan(4000)
      expect(impact.monthsSaved).toBeGreaterThan(10)
      expect(impact.endDate < "2030-01-01").toBe(true)
    })

    test("the schedule gives the balance month by month, with the comparison once there are extra payments", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part())).body
      const plain = (await get(`${base}/${d.id}/schedule`)).body
      expect(plain).toMatchObject({ currency: "EUR", scheduled: null })
      expect(plain.actual[0]).toEqual({ date: "2020-01-01", balance: 120000 })
      expect(plain.actual.at(-1)).toEqual({ date: "2030-01-01", balance: 0 })

      await post(`${base}/${d.id}/parts/${p.id}/payments`, { paymentDate: "2021-03-10", amount: "10000" })
      const withExtra = (await get(`${base}/${d.id}/schedule`)).body
      expect(withExtra.scheduled.at(-1).date).toBe("2030-01-01")
      expect(withExtra.actual.at(-1).date < "2030-01-01").toBe(true)
    })

    test("the schedule of a debt nobody can see is a 404, and a debt without parts has an empty one", async () => {
      const d = (await create()).body
      expect((await get(`${base}/${d.id}/schedule`)).body.actual).toEqual([])
      expect((await get(`${base}/${NIL}/schedule`)).status).toBe(404)
    })

    test("extra payment validation", async () => {
      const d = (await create()).body
      const p = (await post(`${base}/${d.id}/parts`, part())).body
      const url = `${base}/${d.id}/parts/${p.id}/payments`
      expect((await post(url, { paymentDate: "2021-06-15", amount: "0" })).status).toBe(400)
      expect((await post(url, { paymentDate: "2021-06-15", amount: "-5" })).status).toBe(400)
      expect((await post(url, { paymentDate: "someday", amount: "5" })).status).toBe(400)
      expect((await post(url, { amount: "5" })).status).toBe(400)
    })

    test("deleting a mortgage/loan cascades to its parts", async () => {
      const d = (await create()).body
      await post(`${base}/${d.id}/parts`, part())
      expect((await del(`${base}/${d.id}`)).status).toBe(204)
      expect(await detail(d.id)).toBeUndefined()
    })

    test("members: add, upsert and remove", async () => {
      const d = (await create()).body
      expect((await post(`${base}/${d.id}/members`, { groupName: " fam " })).body).toEqual({ groupName: "fam", role: "viewer" })
      expect((await post(`${base}/${d.id}/members`, { groupName: "fam", role: "editor" })).body.role).toBe("editor")
      const listed = (await get(base)).body.find((x: any) => x.id === d.id)
      expect(listed.members).toEqual([{ groupName: "fam", role: "editor" }])
      expect((await del(`${base}/${d.id}/members/fam`)).status).toBe(204)
      expect((await post(`${base}/${d.id}/members`, { groupName: "" })).status).toBe(400)
      expect((await post(`${base}/${d.id}/members`, { groupName: "g", role: "boss" })).status).toBe(400)
      expect((await post(`${base}/${NIL}/members`, { groupName: "g" })).status).toBe(404)
    })
  })
}
