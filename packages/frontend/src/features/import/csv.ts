/** Reading a bank's CSV export in the browser: split it into cells, guess the columns, turn cells into rows to import. */

/** Splits CSV text into rows of cells. Handles quotes (with "" inside), a BOM, and `,` `;` tab or `|` as separator. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "")
  const first = src.split(/\r?\n/).find((l) => l.trim() !== "") ?? ""
  const delimiter = [";", "\t", "|", ","].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0]
  const rows: string[][] = []
  let row: string[] = [], cell = "", quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === delimiter) { row.push(cell); cell = "" }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++
      row.push(cell); cell = ""
      if (row.some((c) => c.trim() !== "")) rows.push(row)
      row = []
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim() !== "")) rows.push(row)
  return rows
}

export type DateFormat = "ymd" | "dmy" | "mdy" | "yyyymmdd"
export const DATE_FORMATS: { value: DateFormat; label: string }[] = [
  { value: "ymd", label: "2026-03-31" },
  { value: "dmy", label: "31-03-2026 / 31/03/2026" },
  { value: "mdy", label: "03/31/2026" },
  { value: "yyyymmdd", label: "20260331" },
]

/** The cell as an ISO date, or null. A two-digit year counts as 20xx. */
export function parseDate(cell: string, format: DateFormat): string | null {
  const s = cell.trim().split(/[ T]/)[0] ?? ""
  let y: string, m: string, d: string
  if (format === "yyyymmdd") {
    const x = /^(\d{4})(\d{2})(\d{2})$/.exec(s)
    if (!x) return null
    ;[, y, m, d] = x as unknown as string[]
  } else {
    const x = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})$/.exec(s)
    if (!x) return null
    const [, a, b, c] = x as unknown as string[]
    if (format === "ymd") [y, m, d] = [a!, b!, c!]
    else if (format === "dmy") [y, m, d] = [c!, b!, a!]
    else [y, m, d] = [c!, a!, b!]
  }
  if (y!.length === 2) y = `20${y}`
  if (y!.length !== 4) return null
  const iso = `${y}-${m!.padStart(2, "0")}-${d!.padStart(2, "0")}`
  const date = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso
}

/** "1.234,56", "1,234.56", "-12,5", "(12.00)", "€ 12,00", "12,00-" → a signed decimal string with a dot, or null. */
export function parseAmount(cell: string): string | null {
  let s = cell.trim().replace(/[^\d.,()+-]/g, "")
  if (!s) return null
  let negative = false
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1) }
  if (s.endsWith("-")) { negative = true; s = s.slice(0, -1) }
  if (s.startsWith("-")) { negative = !negative || true; s = s.slice(1) }
  s = s.replace(/^\+/, "")
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",")
  const sep = Math.max(lastDot, lastComma)
  let int = s, dec = ""
  if (sep >= 0) {
    const after = s.length - sep - 1
    const other = lastDot > lastComma ? "," : "."
    // "1,234" with a single separator and three digits after it is a thousands group; "12,50" is a decimal
    const single = s.split(s[sep]!).length === 2
    if (after === 3 && single && !s.includes(other)) { int = s } else { int = s.slice(0, sep); dec = s.slice(sep + 1) }
  }
  // thousands groups must be groups of three: "1,2,3" is not a number
  if (!/^\d+$/.test(int) && !/^\d{1,3}([.,]\d{3})+$/.test(int)) return null
  int = int.replace(/[.,]/g, "")
  if (!/^\d+$/.test(int) || !/^\d{0,2}$/.test(dec)) return null
  const value = `${int}${dec ? "." + dec : ""}`
  return negative && Number(value) !== 0 ? `-${value}` : value
}

export type AmountMode = "signed" | "indicator" | "split"
export interface Mapping {
  hasHeader: boolean
  date: number
  dateFormat: DateFormat
  mode: AmountMode
  amount: number // signed amount / amount with an indicator column / money-out column when split
  indicator: number // the Af/Bij, D/C column
  credit: number // money-in column when split
  description: number
  counterpartyName: number
  counterpartyIban: number
  reference: number
}
export const NONE = -1

const KEYWORDS: Record<string, RegExp> = {
  date: /^(date|datum|boekdatum|booking|transactiedatum|rentedatum|buchungstag)/i,
  amount: /^(amount|bedrag|betrag|value)/i,
  indicator: /^(af\s*bij|af\/bij|debit.?credit|d\/c|type|soort)/i,
  description: /^(description|omschrijving|mededeling|details|memo|remittance|verwendungszweck)/i,
  counterpartyName: /^(name|naam|naam \/ omschrijving|payee|counterparty|begunstigde|tegenpartij)/i,
  counterpartyIban: /^(iban|tegenrekening|counterparty (iban|account)|rekening tegenpartij|account)/i,
  reference: /^(reference|kenmerk|referentie|volgnr|id)/i,
}

/** First guess of the mapping from the header row (Dutch and English names); the user can correct it. */
export function guessMapping(header: string[]): Mapping {
  const find = (re: RegExp, skip: number[] = []) => header.findIndex((h, i) => !skip.includes(i) && re.test(h.trim()))
  const date = find(KEYWORDS.date!)
  const indicator = find(KEYWORDS.indicator!)
  const amount = find(KEYWORDS.amount!)
  const credit = header.findIndex((h) => /^(credit|bij|ontvangen|inkomsten)/i.test(h.trim()))
  const debit = header.findIndex((h) => /^(debit|af$|uitgegeven|uitgaven)/i.test(h.trim()))
  const split = amount < 0 && debit >= 0 && credit >= 0
  return {
    hasHeader: true,
    date: date,
    dateFormat: "dmy",
    mode: split ? "split" : indicator >= 0 && amount >= 0 ? "indicator" : "signed",
    amount: split ? debit : amount,
    indicator,
    credit: split ? credit : NONE,
    description: find(KEYWORDS.description!),
    counterpartyName: find(KEYWORDS.counterpartyName!),
    counterpartyIban: find(KEYWORDS.counterpartyIban!, [date, amount, indicator]),
    reference: find(KEYWORDS.reference!),
  }
}

/** Guess the date format from the first date cells: ymd / yyyymmdd by their shape, day-first otherwise unless a month > 12 shows. */
export function guessDateFormat(cells: string[]): DateFormat {
  const sample = cells.map((c) => c.trim()).filter(Boolean).slice(0, 50)
  if (sample.some((c) => /^\d{8}$/.test(c))) return "yyyymmdd"
  if (sample.some((c) => /^\d{4}[-/.]/.test(c))) return "ymd"
  const mid = sample.map((c) => Number(c.split(/[-/.]/)[1]))
  const first = sample.map((c) => Number(c.split(/[-/.]/)[0]))
  if (first.some((n) => n > 12)) return "dmy"
  if (mid.some((n) => n > 12)) return "mdy"
  return "dmy"
}

export interface CsvRow {
  bookingDate: string
  amount: string
  description?: string
  counterpartyName?: string
  counterpartyIban?: string
  reference?: string
}
export interface MappedCsv { rows: CsvRow[]; problems: { line: number; message: string }[] }

const cellOf = (row: string[], i: number) => (i >= 0 ? (row[i] ?? "").trim() : "")
const isOut = (s: string) => /^(af|d|db|dbit|debit|debet|s|-)$/i.test(s.trim())
const isIn = (s: string) => /^(bij|c|cr|crdt|credit|h|\+)$/i.test(s.trim())

/** Turns the cells into rows to import; rows that cannot be read are listed with their line number instead. */
export function mapCsv(table: string[][], m: Mapping): MappedCsv {
  const rows: CsvRow[] = [], problems: MappedCsv["problems"] = []
  table.slice(m.hasHeader ? 1 : 0).forEach((row, idx) => {
    const line = idx + (m.hasHeader ? 2 : 1)
    const bookingDate = parseDate(cellOf(row, m.date), m.dateFormat)
    if (!bookingDate) return void problems.push({ line, message: `date “${cellOf(row, m.date)}” is not ${m.dateFormat}` })
    let amount: string | null = null
    if (m.mode === "split") {
      const out = parseAmount(cellOf(row, m.amount)), inn = parseAmount(cellOf(row, m.credit))
      if (out && Number(out) !== 0) amount = out.startsWith("-") ? out : `-${out}`
      else if (inn && Number(inn) !== 0) amount = inn
      else amount = "0"
    } else {
      amount = parseAmount(cellOf(row, m.amount))
      if (amount && m.mode === "indicator") {
        const ind = cellOf(row, m.indicator)
        const abs = amount.replace(/^-/, "")
        if (isOut(ind)) amount = `-${abs}`
        else if (isIn(ind)) amount = abs
        else return void problems.push({ line, message: `“${ind}” is neither money in nor out` })
      }
    }
    if (amount === null) return void problems.push({ line, message: `amount “${cellOf(row, m.amount)}” is not a number` })
    if (Number(amount) === 0) return void problems.push({ line, message: "amount is zero" })
    const out: CsvRow = { bookingDate, amount }
    const description = cellOf(row, m.description), name = cellOf(row, m.counterpartyName), iban = cellOf(row, m.counterpartyIban).replace(/\s+/g, ""), reference = cellOf(row, m.reference)
    if (description) out.description = description
    if (name) out.counterpartyName = name
    if (iban) out.counterpartyIban = iban
    if (reference) out.reference = reference
    rows.push(out)
  })
  return { rows, problems }
}
