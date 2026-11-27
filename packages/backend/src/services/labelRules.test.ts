import { describe, expect, test } from "bun:test"
import { firstMatch, ruleMatches } from "./labelRules"

const tx = { counterpartyName: "Albert Heijn 1234 Utrecht", counterpartyIban: "NL91 ABNA 0417 1643 00", description: "Boodschappen", creditDebitIndicator: "DBIT" }
const rule = (over: object) => ({ field: "counterpartyName", op: "contains", value: "albert heijn", direction: null, ...over })

describe("ruleMatches", () => {
  test("contains is case-insensitive and ignores extra spaces", () => {
    expect(ruleMatches(rule({}), tx)).toBe(true)
    expect(ruleMatches(rule({ value: "ALBERT   HEIJN" }), tx)).toBe(true)
    expect(ruleMatches(rule({ value: "jumbo" }), tx)).toBe(false)
  })
  test("equals needs the whole value", () => {
    expect(ruleMatches(rule({ op: "equals", value: "albert heijn" }), tx)).toBe(false)
    expect(ruleMatches(rule({ op: "equals", value: "albert heijn 1234 utrecht" }), tx)).toBe(true)
  })
  test("IBANs compare without spaces", () => {
    expect(ruleMatches(rule({ field: "counterpartyIban", op: "equals", value: "nl91abna0417164300" }), tx)).toBe(true)
  })
  test("direction restricts, an empty field never matches", () => {
    expect(ruleMatches(rule({ direction: "CRDT" }), tx)).toBe(false)
    expect(ruleMatches(rule({ direction: "DBIT" }), tx)).toBe(true)
    expect(ruleMatches(rule({ field: "description", value: "x" }), { ...tx, description: null })).toBe(false)
  })
  test("the first matching rule wins", () => {
    const a = rule({ value: "albert" }), b = rule({ value: "heijn" })
    expect(firstMatch([a, b], tx)).toBe(a)
  })

  test("extra conditions: all must hold, and a negated one must not", () => {
    const and = rule({ extra: [{ field: "description", op: "contains", value: "boodschappen" }] })
    expect(ruleMatches(and, tx)).toBe(true)
    expect(ruleMatches(rule({ extra: [{ field: "description", op: "contains", value: "benzine" }] }), tx)).toBe(false)
    const not = (value: string) => rule({ extra: [{ field: "description", op: "contains", value, negate: true }] })
    expect(ruleMatches(not("benzine"), tx)).toBe(true)
    expect(ruleMatches(not("boodschappen"), tx)).toBe(false)
    // "and not" on an empty field holds: nothing there to contradict it
    expect(ruleMatches(not("x"), { ...tx, description: null })).toBe(true)
    expect(ruleMatches(rule({ extra: [{ field: "description", op: "contains", value: "x" }, { field: "counterpartyName", op: "contains", value: "jumbo", negate: true }] }), tx)).toBe(false)
  })
})
