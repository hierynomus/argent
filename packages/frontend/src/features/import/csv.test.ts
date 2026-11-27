import { describe, expect, test } from "vitest"
import { guessDateFormat, guessMapping, mapCsv, parseAmount, parseCsv, parseDate } from "./csv"

describe("parseCsv", () => {
  test("detects the separator, handles quotes, a BOM and CRLF", () => {
    expect(parseCsv('﻿a;b;c\r\n1;"x;y";"say ""hi"""\r\n')).toEqual([["a", "b", "c"], ["1", "x;y", 'say "hi"']])
    expect(parseCsv("a,b\n1,2\n\n3,4")).toEqual([["a", "b"], ["1", "2"], ["3", "4"]])
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]])
  })
})

describe("parseAmount", () => {
  test.each([
    ["12,50", "12.50"], ["-12,50", "-12.50"], ["1.234,56", "1234.56"], ["1,234.56", "1234.56"], ["1,234", "1234"],
    ["€ 12,00", "12.00"], ["(12.00)", "-12.00"], ["12,00-", "-12.00"], ["+5", "5"], ["0,5", "0.5"],
  ])("%s → %s", (input, out) => expect(parseAmount(input)).toBe(out))
  test("rubbish is null", () => { expect(parseAmount("")).toBeNull(); expect(parseAmount("abc")).toBeNull(); expect(parseAmount("1,2,3x")).toBeNull() })
})

describe("parseDate", () => {
  test("understands the formats and rejects impossible days", () => {
    expect(parseDate("2026-03-31", "ymd")).toBe("2026-03-31")
    expect(parseDate("31-03-2026", "dmy")).toBe("2026-03-31")
    expect(parseDate("31/03/26", "dmy")).toBe("2026-03-31")
    expect(parseDate("03/31/2026", "mdy")).toBe("2026-03-31")
    expect(parseDate("20260331", "yyyymmdd")).toBe("2026-03-31")
    expect(parseDate("2026-03-31 14:22", "ymd")).toBe("2026-03-31")
    expect(parseDate("31-02-2026", "dmy")).toBeNull()
  })
  test("guesses the format from the data", () => {
    expect(guessDateFormat(["20260331"])).toBe("yyyymmdd")
    expect(guessDateFormat(["2026-03-31"])).toBe("ymd")
    expect(guessDateFormat(["13/03/2026"])).toBe("dmy")
    expect(guessDateFormat(["03/13/2026"])).toBe("mdy")
  })
})

describe("mapping an ING-style export", () => {
  const csv = '"Datum";"Naam / Omschrijving";"Rekening";"Tegenrekening";"Code";"Af Bij";"Bedrag (EUR)";"Mutatiesoort";"Mededelingen"\n"20260302";"Albert Heijn";"NL69INGB0123456789";"NL91ABNA0417164300";"BA";"Af";"12,50";"Betaalautomaat";"Pas 123"\n"20260305";"Werkgever";"NL69INGB0123456789";"NL02RABO0123456789";"OV";"Bij";"2.500,00";"Overschrijving";"Salaris"\n"kapot";"x";"";"";"";"Af";"1";"";""'
  test("guesses the columns and maps the rows; bad rows are reported", () => {
    const table = parseCsv(csv)
    const m = guessMapping(table[0]!)
    expect(m).toMatchObject({ date: 0, mode: "indicator", amount: 6, indicator: 5, counterpartyName: 1, description: 8, counterpartyIban: 3 })
    m.dateFormat = guessDateFormat(table.slice(1).map((r) => r[0]!))
    const { rows, problems } = mapCsv(table, m)
    expect(rows).toEqual([
      { bookingDate: "2026-03-02", amount: "-12.50", description: "Pas 123", counterpartyName: "Albert Heijn", counterpartyIban: "NL91ABNA0417164300" },
      { bookingDate: "2026-03-05", amount: "2500.00", description: "Salaris", counterpartyName: "Werkgever", counterpartyIban: "NL02RABO0123456789" },
    ])
    expect(problems).toHaveLength(1)
    expect(problems[0]!.line).toBe(4)
  })
})

describe("separate in and out columns", () => {
  test("money out becomes negative, money in positive", () => {
    const table = parseCsv("Date,Description,Debit,Credit\n2026-03-01,Coffee,4.50,\n2026-03-02,Refund,,10.00")
    const m = guessMapping(table[0]!)
    expect(m.mode).toBe("split")
    m.dateFormat = "ymd"
    expect(mapCsv(table, m).rows.map((r) => r.amount)).toEqual(["-4.50", "10.00"])
  })
})
