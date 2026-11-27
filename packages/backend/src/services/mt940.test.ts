import { describe, expect, test } from "bun:test"
import { parseMt940 } from "./mt940"

const ING = `:20:INGBNL2A
:25:NL69INGB0123456789
:28C:00000
:60F:C260301EUR1000,00
:61:2603020303D12,50NMSCNONREF
:86:/TRTP/SEPA OVERBOEKING/IBAN/NL91ABNA0417164300/BIC/ABNANL2A/NAME/Albert Heijn/REMI/Boodschappen week 9/EREF/NOTPROVIDED
:61:2603050305C2500,00NTRFREF123//BANK9
:86:/TRTP/SEPA OVERBOEKING/IBAN/NL02RABO0123456789/NAME/Werkgever BV/REMI/Salaris maart/EREF/SAL-0326
:62F:C260305EUR3487,50
-
`

describe("parseMt940", () => {
  test("reads an ING-style statement: balances, directions, amounts and the slash tags", () => {
    const [s] = parseMt940(ING)
    expect(s!.account).toMatchObject({ iban: "NL69INGB0123456789", currency: "EUR" })
    expect(s!.openingBalance).toEqual({ amount: "1000.00", date: "2026-03-01", isCredit: true })
    expect(s!.transactions).toHaveLength(2)
    expect(s!.transactions[0]).toMatchObject({
      amount: "12.50", creditDebitIndicator: "DBIT", bookingDate: "2026-03-03", valueDate: "2026-03-02",
      counterpartyName: "Albert Heijn", counterpartyIban: "NL91ABNA0417164300", description: "Boodschappen week 9", reference: null,
    })
    expect(s!.transactions[1]).toMatchObject({ amount: "2500.00", creditDebitIndicator: "CRDT", counterpartyName: "Werkgever BV", reference: "SAL-0326" })
  })

  test("is stable: the same entry gets the same import hash, different entries differ", () => {
    const a = parseMt940(ING)[0]!.transactions, b = parseMt940(ING)[0]!.transactions
    expect(a.map((t) => t.importHash)).toEqual(b.map((t) => t.importHash))
    expect(a[0]!.importHash).not.toBe(a[1]!.importHash)
  })

  test("reads the structured ?NN style and free text", () => {
    const text = `:20:X
:25:NL69INGB0123456789
:60F:D260101EUR50,00
:61:2601150115D9,99NMSC//
:86:166?00GIROBETALING?20Netflix maand januari?21factuur 77?30INGBNL2A?31NL12INGB0000000001?32Netflix International
:61:2601160116C1,5NTRF//
:86:Terugbetaling NL91ABNA0417164300 order 12
`
    const [s] = parseMt940(text)
    expect(s!.openingBalance).toEqual({ amount: "50.00", date: "2026-01-01", isCredit: false })
    expect(s!.transactions[0]).toMatchObject({ amount: "9.99", counterpartyName: "Netflix International", counterpartyIban: "NL12INGB0000000001", description: "Netflix maand januari factuur 77" })
    expect(s!.transactions[1]).toMatchObject({ amount: "1.50", creditDebitIndicator: "CRDT", counterpartyIban: "NL91ABNA0417164300" })
  })

  test("reversals flip the direction, several statements and SWIFT envelopes are split", () => {
    const text = `{1:F01X}{4:
:20:A
:25:NL69INGB0123456789
:60F:C260101EUR0,00
:61:2601020102RC5,00NMSC//
:86:Storno
:62F:C260102EUR5,00
-}{1:F01X}{4:
:20:B
:25:DE89370400440532013000
:60F:C260101EUR0,00
:61:2601020102RD7,00NMSC//
:86:Storno 2
-}`
    const all = parseMt940(text)
    expect(all.map((s) => s.account.iban)).toEqual(["NL69INGB0123456789", "DE89370400440532013000"])
    expect(all[0]!.transactions[0]!.creditDebitIndicator).toBe("DBIT")
    expect(all[1]!.transactions[0]!.creditDebitIndicator).toBe("CRDT")
  })

  test("an entry date after New Year belongs to the next year", () => {
    const [s] = parseMt940(`:20:A\n:25:NL69INGB0123456789\n:61:2612300102D1,00NMSC//\n:86:x\n`)
    expect(s!.transactions[0]).toMatchObject({ valueDate: "2026-12-30", bookingDate: "2027-01-02" })
  })

  test("rejects text that is not MT940", () => {
    expect(() => parseMt940("hello")).toThrow(/No MT940/)
  })
})
