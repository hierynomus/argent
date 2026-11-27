import { computeImportHash, type ParsedStatement, type ParsedTransaction } from "./camt053"

/**
 * SWIFT MT940 customer statements (what most banks export besides CAMT.053). A file can hold several
 * statements, one per `:20:` block, possibly wrapped in SWIFT `{1:…}{4: … -}` envelopes.
 *
 * Supported: `:25:` account, `:60F/M:` opening balance, `:61:` lines (value date, optional entry date, C/D and
 * reversals RC/RD, amount with decimal comma) and the `:86:` details in the three styles banks use — the
 * structured `?NN` subfields, the slash tags (`/TRTP/…/IBAN/…/NAME/…/REMI/…`, ING and ABN AMRO) and free text.
 */

const IBAN = /\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/
const SLASH_TAGS = new Set(["TRTP", "CNTP", "IBAN", "BIC", "NAME", "REMI", "EREF", "ORDP", "BENM", "ADDR", "CSID", "MARF", "PREF", "ISDT", "CREF", "SVCL", "ID", "ORDERID", "PURP", "RTRN"])

const toDate = (yymmdd: string) => `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`
const toAmount = (s: string) => {
  const [int, dec = ""] = s.split(",")
  return `${int || "0"}.${(dec + "00").slice(0, 2).padEnd(2, "0")}${dec.length > 2 ? dec.slice(2) : ""}`
}

interface Tag { tag: string; value: string }

/** The `:XX:value` fields of one statement block; lines that do not start with a tag continue the previous value. */
function readTags(block: string): Tag[] {
  const tags: Tag[] = []
  for (const line of block.split(/\r?\n/)) {
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(line)
    if (m) tags.push({ tag: m[1]!, value: m[2]! })
    else if (tags.length > 0 && line.trim() !== "" && line.trim() !== "-" && !line.startsWith("{")) tags[tags.length - 1]!.value += "\n" + line
  }
  return tags
}

function slashFields(text: string): Record<string, string> | null {
  if (!/^\s*\/[A-Z]{3,8}\//.test(text)) return null
  const parts = text.replace(/\n/g, "").split("/")
  const out: Record<string, string> = {}
  let key: string | null = null
  for (const part of parts.slice(1)) {
    if (SLASH_TAGS.has(part) && key !== "REMI") { key = part; out[key] = ""; continue }
    // inside the remittance text a tag name is still text unless it is clearly the next tag; REMI ends at EREF/IBAN-like tags
    if (SLASH_TAGS.has(part) && key === "REMI" && ["EREF", "ORDP", "BENM", "CSID", "MARF", "PREF", "ISDT", "CREF", "SVCL", "ID", "ORDERID", "PURP", "RTRN"].includes(part)) { key = part; out[key] = ""; continue }
    if (key) out[key] = out[key] ? `${out[key]}/${part}` : part
  }
  return out
}

interface Details { description: string | null; counterpartyName: string | null; counterpartyIban: string | null; reference: string | null }

function parseDetails(raw: string): Details {
  const text = raw.trim()
  const none: Details = { description: text.replace(/\s*\n\s*/g, " ") || null, counterpartyName: null, counterpartyIban: null, reference: null }

  // 1. structured: ?00 booking text, ?20-?29 purpose, ?30 BIC, ?31 account, ?32-?33 name
  if (/\?\d{2}/.test(text)) {
    const sub = new Map<string, string>()
    for (const m of text.replace(/\n/g, "").matchAll(/\?(\d{2})([^?]*)/g)) sub.set(m[1]!, (sub.get(m[1]!) ?? "") + m[2])
    const purpose = ["20", "21", "22", "23", "24", "25", "26", "27", "28", "29"].map((k) => sub.get(k) ?? "").filter(Boolean).join(" ").trim()
    const name = ((sub.get("32") ?? "") + (sub.get("33") ?? "")).trim()
    const acct = (sub.get("31") ?? "").trim()
    const iban = IBAN.exec(purpose)?.[0] ?? (IBAN.test(acct) ? acct : null)
    return { description: purpose || (sub.get("00")?.trim() ?? null) || null, counterpartyName: name || null, counterpartyIban: iban, reference: null }
  }

  // 2. slash tags
  const f = slashFields(text)
  if (f) {
    const cn = f.CNTP ? f.CNTP.split("/") : null // ABN AMRO: CNTP/<iban>/<bic>/<name>/...
    const iban = f.IBAN ?? cn?.[0] ?? null
    const name = f.NAME ?? cn?.[2] ?? f.ORDP ?? f.BENM ?? null
    const eref = f.EREF && f.EREF !== "NOTPROVIDED" ? f.EREF : null
    return {
      description: (f.REMI ?? f.TRTP ?? null) || null,
      counterpartyName: name?.trim() || null,
      counterpartyIban: iban && IBAN.test(iban) ? iban : null,
      reference: eref,
    }
  }

  // 3. free text
  return { ...none, counterpartyIban: IBAN.exec(text.replace(/\n/g, " "))?.[0] ?? null }
}

/** The year a day belongs to: the entry date (MMDD) is near the value date (YYMMDD), possibly across New Year. */
function entryDate(valueDate: string, mmdd: string | undefined): string {
  if (!mmdd) return valueDate
  const vy = Number(valueDate.slice(0, 4)), vm = Number(valueDate.slice(5, 7)), em = Number(mmdd.slice(0, 2))
  const year = em - vm > 6 ? vy - 1 : vm - em > 6 ? vy + 1 : vy
  return `${year}-${mmdd.slice(0, 2)}-${mmdd.slice(2, 4)}`
}

function parseBlock(block: string): ParsedStatement {
  const tags = readTags(block)
  const acctTag = tags.find((t) => t.tag === "25")?.value.trim()
  if (!acctTag) throw new Error("A statement has no :25: account field")
  const iban = IBAN.exec(acctTag.replace(/\s/g, ""))?.[0] ?? acctTag
  const bal = (tag: string) => {
    const m = /^([CD])(\d{6})([A-Z]{3})([\d,]+)/.exec(tags.find((t) => t.tag === tag)?.value.trim() ?? "")
    return m ? { isCredit: m[1] === "C", date: toDate(m[2]!), currency: m[3]!, amount: toAmount(m[4]!) } : null
  }
  const opening = bal("60F") ?? bal("60M")
  const currency = opening?.currency ?? bal("62F")?.currency ?? bal("62M")?.currency ?? "EUR"

  const transactions: ParsedTransaction[] = []
  tags.forEach((t, i) => {
    if (t.tag !== "61") return
    const [line, ...supplement] = t.value.split("\n")
    const m = /^(\d{6})(\d{4})?(R?[CD])(?:[A-Z](?=\d))?(\d+(?:,\d*)?)N(\w{3})([^\n]*)$/.exec(line!.trim())
    if (!m) throw new Error(`Cannot read statement line :61:${line}`)
    const [, value, entry, mark, amountText, , refPart] = m
    const [customerRef] = (refPart ?? "").split("//")
    // RC = reversal of a credit (money leaves), RD = reversal of a debit (money returns)
    const credit = mark === "C" || mark === "RD"
    const valueDate = toDate(value!)
    const details = parseDetails(tags[i + 1]?.tag === "86" ? tags[i + 1]!.value : supplement.join("\n"))
    const bookingDate = entryDate(valueDate, entry)
    const ref = details.reference ?? (customerRef && customerRef.trim() !== "NONREF" ? customerRef.trim() : null)
    const tx = {
      amount: toAmount(amountText!),
      currency,
      creditDebitIndicator: credit ? ("CRDT" as const) : ("DBIT" as const),
      bookingDate,
      valueDate,
      description: details.description,
      counterpartyName: details.counterpartyName,
      counterpartyIban: details.counterpartyIban,
      reference: ref,
    }
    transactions.push({ ...tx, importHash: computeImportHash({ ...tx, accountIban: iban }) })
  })

  return {
    account: { iban, currency, ownerName: null },
    transactions,
    openingBalance: opening ? { amount: opening.amount, date: opening.date, isCredit: opening.isCredit } : undefined,
  }
}

export function parseMt940(text: string): ParsedStatement[] {
  // unwrap SWIFT envelopes: keep what is between "{4:" and "-}"
  const bodies = [...text.matchAll(/\{4:\s*([\s\S]*?)\s*-\}/g)].map((m) => m[1]!)
  const sources = bodies.length > 0 ? bodies : [text]
  const statements: ParsedStatement[] = []
  for (const src of sources) {
    // one statement per :20: block
    const blocks = src.split(/^(?=:20:)/m).filter((b) => b.trimStart().startsWith(":20:"))
    for (const block of blocks) statements.push(parseBlock(block))
  }
  if (statements.length === 0) throw new Error("No MT940 statement found (expected :20: and :25: fields)")
  return statements
}
