import { type AnyPgColumn, index, uniqueIndex, pgTable, uuid, text, numeric, date, timestamp, integer, boolean, primaryKey, jsonb } from "drizzle-orm/pg-core"
import { relations } from "drizzle-orm"

export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  iban: text("iban").notNull().unique(),
  name: text("name"),
  currency: text("currency").notNull(),
  type: text("type").notNull().default("checking"),  // "checking" | "savings" | "cash"
  // "import" (created by a CAMT.053 import) | "manual" (created by hand: no bank export, or cash). A manual account
  // without a real IBAN gets the placeholder "manual:<uuid>" so the unique iban column keeps working.
  source: text("source").notNull().default("import"),
  openingBalance: numeric("opening_balance", { precision: 15, scale: 2 }).notNull().default("0"),
  openingBalanceDate: date("opening_balance_date"),   // date from which openingBalance is valid
  // who the account belongs to, for grouping a family's accounts ("Jeroen", "Joint"); a label, not access (that is ownerSub + members)
  holder: text("holder"),
  // closed or no longer followed: kept with its history, tucked away in the lists
  hidden: boolean("hidden").notNull().default(false),
  ownerSub: text("owner_sub"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ accounts_owner_idx: index("accounts_owner_idx").on(t.ownerSub) }))

export const categories = pgTable("categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  color: text("color"),
  parentId: uuid("parent_id").references((): AnyPgColumn => categories.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
})

/** "When <field> <op> <value> on a payment, label it <category>": applied to unlabeled transactions on import and on demand. Per user. */
export const labelRules = pgTable("label_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerSub: text("owner_sub").notNull(),
  categoryId: uuid("category_id").notNull().references(() => categories.id, { onDelete: "cascade" }),
  field: text("field").notNull(), // counterpartyName | counterpartyIban | description
  op: text("op").notNull(), // contains | equals
  value: text("value").notNull(),
  direction: text("direction"), // CRDT | DBIT | null (either)
  /** more conditions that must ALSO hold: { field, op, value, negate } (negate = "and not") */
  extra: jsonb("extra").$type<{ field: string; op: string; value: string; negate: boolean }[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
})

export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => accounts.id),
  name: text("name"),
  /** null for card payments without an IBAN, which are matched on `matchName` */
  counterpartyIban: text("counterparty_iban"),
  matchName: text("match_name"),
  counterpartyName: text("counterparty_name"),
  direction: text("direction").notNull().default("DBIT"), // 'DBIT' (payment) | 'CRDT' (income)
  medianAmount: numeric("median_amount", { precision: 15, scale: 2 }).notNull(),
  currency: text("currency").notNull(),
  intervalDays: integer("interval_days"),
  intervalLabel: text("interval_label"), // weekly | bi-weekly | monthly | quarterly | yearly | custom
  nextExpectedDate: date("next_expected_date"),
  lastSeenDate: date("last_seen_date"),
  isActive: boolean("is_active").default(true).notNull(),
  status: text("status").notNull().default("confirmed"), // 'candidate' | 'confirmed' | 'dismissed'
  createdAt: timestamp("created_at").defaultNow().notNull(),
})

export const transactions = pgTable("transactions", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => accounts.id),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  currency: text("currency").notNull(),
  creditDebitIndicator: text("credit_debit_indicator").notNull(), // CRDT | DBIT
  bookingDate: date("booking_date").notNull(),
  valueDate: date("value_date"),
  description: text("description"),
  counterpartyName: text("counterparty_name"),
  counterpartyIban: text("counterparty_iban"),
  reference: text("reference"),
  categoryId: uuid("category_id").references(() => categories.id),
  // Links the two legs of an internal transfer between own accounts
  transferPeerId: uuid("transfer_peer_id").references((): AnyPgColumn => transactions.id),
  // Links to a detected recurring subscription
  subscriptionId: uuid("subscription_id").references((): AnyPgColumn => subscriptions.id),
  // Used to deduplicate imports; see computeImportHash in services/camt053.ts
  importHash: text("import_hash").notNull().unique(),
  // entered by hand (editable and deletable, unlike bank records); its importHash is "manual:<uuid>"
  isManual: boolean("is_manual").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({
  // Listing/paging per account, newest first
  accountBooking: index("tx_account_booking_idx").on(t.accountId, t.bookingDate.desc()),
  category: index("tx_category_idx").on(t.categoryId),
  subscription: index("tx_subscription_idx").on(t.subscriptionId),
  transferPeer: index("tx_transfer_peer_idx").on(t.transferPeerId),
  // Transfer linker + subscription detector lookups
  counterpartyIban: index("tx_counterparty_iban_idx").on(t.counterpartyIban),
  reference: index("tx_reference_idx").on(t.reference),
}))

export const userProfiles = pgTable("user_profiles", {
  sub: text("sub").primaryKey(),
  email: text("email"),
  name: text("name"),
  theme: text("theme").notNull().default("system"), // "light" | "dark" | "system" | "eva" | "lcars"
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
})

export const accountMembers = pgTable("account_members", {
  accountId: uuid("account_id")
    .notNull()
    .references(() => accounts.id),
  groupName: text("group_name").notNull(),
  role: text("role").notNull().default("viewer"), // "viewer" | "editor"
}, (t) => ({ pk: primaryKey({ columns: [t.accountId, t.groupName] }), account_members_group_idx: index("account_members_group_idx").on(t.groupName) }))

export const portfolios = pgTable("portfolios", {
  id: uuid("id").primaryKey().defaultRandom(),
  type: text("type").notNull(), // "crypto" | "metals" | "stocks"
  name: text("name").notNull(),
  ownerSub: text("owner_sub"),
  currency: text("currency").notNull().default("EUR"),
  broker: text("broker"), // stocks only — e.g. "DEGIRO", "Trade Republic"
  // the cash account behind a crypto/stocks portfolio: the money is deposited here before it is exchanged
  accountNumber: text("account_number"), // IBAN or the broker's account id
  openingCash: numeric("opening_cash", { precision: 15, scale: 2 }).notNull().default("0"),
  openingCashDate: date("opening_cash_date"), // cash movements and trades from this date on are added to openingCash
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ portfolios_owner_type_idx: index("portfolios_owner_type_idx").on(t.ownerSub, t.type) }))

export const portfolioMembers = pgTable("portfolio_members", {
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  groupName: text("group_name").notNull(),
  role: text("role").notNull().default("viewer"), // "viewer" | "editor"
}, (t) => ({ pk: primaryKey({ columns: [t.portfolioId, t.groupName] }), portfolio_members_group_idx: index("portfolio_members_group_idx").on(t.groupName) }))

// Money moved in and out of a portfolio's cash account (the rest of the cash follows from its trades and dividends)
export const portfolioCashMovements = pgTable("portfolio_cash_movements", {
  id: uuid("id").primaryKey().defaultRandom(),
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  movementDate: date("movement_date").notNull(),
  type: text("type").notNull(), // "deposit" | "withdrawal" | "fee" | "interest"
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(), // always positive; the type gives the direction
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ portfolio_cash_portfolio_idx: index("portfolio_cash_portfolio_idx").on(t.portfolioId, t.movementDate) }))

// ─── Crypto ────────────────────────────────────────────────────────────────
// Every buy, sell, or swap is one immutable row.
// Buy BTC:  fromSymbol=EUR, fromAmount=10000, toSymbol=BTC, toAmount=0.5
// Sell BTC: fromSymbol=BTC, fromAmount=0.3,  toSymbol=EUR, toAmount=15000
// Swap:     fromSymbol=BTC, fromAmount=0.3,  toSymbol=ETH, toAmount=4.2
// baseCurrencyAmount: always set — the portfolio-currency value of the trade.
//   For buys/sells it equals fromAmount or toAmount respectively.
//   For swaps without user input it is auto-computed as the FIFO cost of the consumed symbol.
export const cryptoTrades = pgTable("crypto_trades", {
  id: uuid("id").primaryKey().defaultRandom(),
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  tradeDate: date("trade_date").notNull(),
  fromSymbol: text("from_symbol").notNull(),
  fromAmount: numeric("from_amount", { precision: 30, scale: 8 }).notNull(),
  toSymbol: text("to_symbol").notNull(),
  toAmount: numeric("to_amount", { precision: 30, scale: 8 }).notNull(),
  baseCurrencyAmount: numeric("base_currency_amount", { precision: 15, scale: 2 }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ crypto_trades_portfolio_idx: index("crypto_trades_portfolio_idx").on(t.portfolioId, t.tradeDate) }))

// Display metadata per (portfolio, symbol)
export const cryptoAssets = pgTable("crypto_assets", {
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  assetForm: text("asset_form"),
}, (t) => ({ pk: primaryKey({ columns: [t.portfolioId, t.symbol] }) }))

// ─── Metals ────────────────────────────────────────────────────────────────
// Physical inventory model: each purchase is a discrete lot of specific items.
// Immutable — create lots and sales, never modify.
export const metalLots = pgTable("metal_lots", {
  id: uuid("id").primaryKey().defaultRandom(),
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  purchaseDate: date("purchase_date").notNull(),
  metal: text("metal").notNull(),             // "gold" | "silver" | "platinum" | "palladium"
  itemName: text("item_name"),                // "1oz Krugerrand", "1/10oz Brumby"
  itemForm: text("item_form"),                // "coin" | "bar" | "other"
  weightPerPiece: numeric("weight_per_piece", { precision: 10, scale: 4 }).notNull(),
  unit: text("unit").notNull().default("g"),  // "g" | "oz"
  quantity: integer("quantity").notNull().default(1),
  pricePerPiece: numeric("price_per_piece", { precision: 15, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ metal_lots_portfolio_idx: index("metal_lots_portfolio_idx").on(t.portfolioId) }))

// Records a sale against a specific lot
export const metalSales = pgTable("metal_sales", {
  id: uuid("id").primaryKey().defaultRandom(),
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  lotId: uuid("lot_id").notNull().references(() => metalLots.id, { onDelete: "cascade" }),
  saleDate: date("sale_date").notNull(),
  quantitySold: integer("quantity_sold").notNull(),
  totalReceived: numeric("total_received", { precision: 15, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ metal_sales_lot_idx: index("metal_sales_lot_idx").on(t.lotId), metal_sales_portfolio_idx: index("metal_sales_portfolio_idx").on(t.portfolioId) }))

// ─── Stocks / ETFs ─────────────────────────────────────────────────────────
// Same immutable ledger + FIFO cost-basis model as crypto. Each portfolio is
// tied to one broker (portfolios.broker); buy/sell only, no swaps.
export const stockTrades = pgTable("stock_trades", {
  id: uuid("id").primaryKey().defaultRandom(),
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  tradeDate: date("trade_date").notNull(),
  fromSymbol: text("from_symbol").notNull(),
  fromAmount: numeric("from_amount", { precision: 20, scale: 6 }).notNull(),
  toSymbol: text("to_symbol").notNull(),
  toAmount: numeric("to_amount", { precision: 20, scale: 6 }).notNull(),
  baseCurrencyAmount: numeric("base_currency_amount", { precision: 15, scale: 2 }),
  // broker fee in the portfolio currency, on top of the amount (buy) or out of it (sell)
  fee: numeric("fee", { precision: 15, scale: 2 }).notNull().default("0"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ stock_trades_portfolio_idx: index("stock_trades_portfolio_idx").on(t.portfolioId, t.tradeDate) }))

// Display metadata per (portfolio, ticker symbol)
export const stockAssets = pgTable("stock_assets", {
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  name: text("name").notNull(),
  assetForm: text("asset_form"), // "stock" | "etf"
}, (t) => ({ pk: primaryKey({ columns: [t.portfolioId, t.symbol] }) }))

// Dividend payments — not part of the FIFO cost-basis chain, tracked separately per symbol
export const stockDividends = pgTable("stock_dividends", {
  id: uuid("id").primaryKey().defaultRandom(),
  portfolioId: uuid("portfolio_id").notNull().references(() => portfolios.id, { onDelete: "cascade" }),
  symbol: text("symbol").notNull(),
  paymentDate: date("payment_date").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ stock_dividends_portfolio_idx: index("stock_dividends_portfolio_idx").on(t.portfolioId) }))

// ─── Mortgages ─────────────────────────────────────────────────────────────
// A mortgage can have multiple parts (common in NL), each with its own type,
// rate, and term. Extra payments reduce the outstanding principal and are
// injected into the month-by-month amortization simulation.
export const mortgages = pgTable("mortgages", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ownerSub: text("owner_sub"),
  currency: text("currency").notNull().default("EUR"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ mortgages_owner_idx: index("mortgages_owner_idx").on(t.ownerSub) }))

export const mortgageParts = pgTable("mortgage_parts", {
  id: uuid("id").primaryKey().defaultRandom(),
  mortgageId: uuid("mortgage_id").notNull().references(() => mortgages.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  type: text("type").notNull(),  // "linear" | "annuity" | "interest_only"
  principal: numeric("principal", { precision: 15, scale: 2 }).notNull(),
  annualInterestRate: numeric("annual_interest_rate", { precision: 8, scale: 6 }).notNull(),
  // how the rate is quoted: "nominal" (monthly rate = rate/12) or "effective" (monthly rate = (1+rate)^(1/12)-1)
  rateType: text("rate_type").notNull().default("nominal"),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  // set when the first installment is more than a month after the payout: the interest of that partial period is added to the loan
  firstPaymentDate: date("first_payment_date"),
  // at a rate change an annuity is recalculated over the months left in the "contract" (default) or over the "remaining" term (as shortened by extra payments)
  resetRecalculation: text("reset_recalculation").notNull().default("contract"),
  // the day the part stops being a liability: its remaining balance was continued in other parts and/or repaid
  closedOn: date("closed_on"),
  // set on a part that continues the remainder of another one (no foreign key: a restore inserts in any order)
  continuesPartId: uuid("continues_part_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ mortgage_parts_mortgage_idx: index("mortgage_parts_mortgage_idx").on(t.mortgageId) }))

export const mortgageExtraPayments = pgTable("mortgage_extra_payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  partId: uuid("part_id").notNull().references(() => mortgageParts.id, { onDelete: "cascade" }),
  paymentDate: date("payment_date").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  // "shorten_term": the installment stays and the part ends earlier; "lower_payment": the installment goes down, the end date stays
  effect: text("effect").notNull().default("shorten_term"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ mortgage_extra_payments_part_idx: index("mortgage_extra_payments_part_idx").on(t.partId) }))

// The end of a fixed-rate period: from `effectiveDate` on the part runs at this rate (the part's own rate is the first)
export const mortgagePartRates = pgTable("mortgage_part_rates", {
  id: uuid("id").primaryKey().defaultRandom(),
  partId: uuid("part_id").notNull().references(() => mortgageParts.id, { onDelete: "cascade" }),
  effectiveDate: date("effective_date").notNull(),
  annualInterestRate: numeric("annual_interest_rate", { precision: 8, scale: 6 }).notNull(),
  rateType: text("rate_type").notNull().default("nominal"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ mortgage_part_rates_part_date_idx: uniqueIndex("mortgage_part_rates_part_date_idx").on(t.partId, t.effectiveDate) }))

export const mortgageMembers = pgTable("mortgage_members", {
  mortgageId: uuid("mortgage_id").notNull().references(() => mortgages.id, { onDelete: "cascade" }),
  groupName: text("group_name").notNull(),
  role: text("role").notNull().default("viewer"), // "viewer" | "editor"
}, (t) => ({ pk: primaryKey({ columns: [t.mortgageId, t.groupName] }), mortgage_members_group_idx: index("mortgage_members_group_idx").on(t.groupName) }))

// ─── Loans ─────────────────────────────────────────────────────────────────
// Personal loans, car loans, student loans, etc. — separate from mortgages.
// Same amortization model: linear, annuity, or interest_only parts + extra payments.
export const loans = pgTable("loans", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ownerSub: text("owner_sub"),
  currency: text("currency").notNull().default("EUR"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ loans_owner_idx: index("loans_owner_idx").on(t.ownerSub) }))

export const loanParts = pgTable("loan_parts", {
  id: uuid("id").primaryKey().defaultRandom(),
  loanId: uuid("loan_id").notNull().references(() => loans.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  type: text("type").notNull(),  // "linear" | "annuity" | "interest_only"
  principal: numeric("principal", { precision: 15, scale: 2 }).notNull(),
  annualInterestRate: numeric("annual_interest_rate", { precision: 8, scale: 6 }).notNull(),
  // how the rate is quoted: "nominal" (monthly rate = rate/12) or "effective" (monthly rate = (1+rate)^(1/12)-1)
  rateType: text("rate_type").notNull().default("nominal"),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  firstPaymentDate: date("first_payment_date"),
  // at a rate change an annuity is recalculated over the months left in the "contract" (default) or over the "remaining" term (as shortened by extra payments)
  resetRecalculation: text("reset_recalculation").notNull().default("contract"),
  // the day the part stops being a liability: its remaining balance was continued in other parts and/or repaid
  closedOn: date("closed_on"),
  // set on a part that continues the remainder of another one (no foreign key: a restore inserts in any order)
  continuesPartId: uuid("continues_part_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ loan_parts_loan_idx: index("loan_parts_loan_idx").on(t.loanId) }))

export const loanExtraPayments = pgTable("loan_extra_payments", {
  id: uuid("id").primaryKey().defaultRandom(),
  partId: uuid("part_id").notNull().references(() => loanParts.id, { onDelete: "cascade" }),
  paymentDate: date("payment_date").notNull(),
  amount: numeric("amount", { precision: 15, scale: 2 }).notNull(),
  // "shorten_term": the installment stays and the part ends earlier; "lower_payment": the installment goes down, the end date stays
  effect: text("effect").notNull().default("shorten_term"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ loan_extra_payments_part_idx: index("loan_extra_payments_part_idx").on(t.partId) }))

export const loanPartRates = pgTable("loan_part_rates", {
  id: uuid("id").primaryKey().defaultRandom(),
  partId: uuid("part_id").notNull().references(() => loanParts.id, { onDelete: "cascade" }),
  effectiveDate: date("effective_date").notNull(),
  annualInterestRate: numeric("annual_interest_rate", { precision: 8, scale: 6 }).notNull(),
  rateType: text("rate_type").notNull().default("nominal"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ loan_part_rates_part_date_idx: uniqueIndex("loan_part_rates_part_date_idx").on(t.partId, t.effectiveDate) }))

export const loanMembers = pgTable("loan_members", {
  loanId: uuid("loan_id").notNull().references(() => loans.id, { onDelete: "cascade" }),
  groupName: text("group_name").notNull(),
  role: text("role").notNull().default("viewer"), // "viewer" | "editor"
}, (t) => ({ pk: primaryKey({ columns: [t.loanId, t.groupName] }), loan_members_group_idx: index("loan_members_group_idx").on(t.groupName) }))

// ─── Property ──────────────────────────────────────────────────────────────
// Things that have a value but no ledger: a house, a car, a business share. The value is tracked as
// dated, manually entered valuations; the latest one counts (flat until the next). A property can be
// linked to the mortgages/loans that finance it, so equity = value − outstanding debt.
export const properties = pgTable("properties", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  type: text("type").notNull().default("house"), // "house" | "apartment" | "land" | "vehicle" | "business" | "other"
  ownerSub: text("owner_sub"),
  currency: text("currency").notNull().default("EUR"),
  purchasePrice: numeric("purchase_price", { precision: 15, scale: 2 }),
  purchaseDate: date("purchase_date"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ properties_owner_idx: index("properties_owner_idx").on(t.ownerSub) }))

export const propertyValuations = pgTable("property_valuations", {
  id: uuid("id").primaryKey().defaultRandom(),
  propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  valuationDate: date("valuation_date").notNull(),
  value: numeric("value", { precision: 15, scale: 2 }).notNull(),
  note: text("note"), // where the number comes from: "WOZ 2024", "my estimate", "appraisal", …
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ property_valuations_property_idx: index("property_valuations_property_idx").on(t.propertyId, t.valuationDate) }))

export const propertyMembers = pgTable("property_members", {
  propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  groupName: text("group_name").notNull(),
  role: text("role").notNull().default("viewer"), // "viewer" | "editor"
}, (t) => ({ pk: primaryKey({ columns: [t.propertyId, t.groupName] }), property_members_group_idx: index("property_members_group_idx").on(t.groupName) }))

/** Mortgages financing a property (deleting either side removes the link). */
export const propertyMortgages = pgTable("property_mortgages", {
  propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  mortgageId: uuid("mortgage_id").notNull().references(() => mortgages.id, { onDelete: "cascade" }),
}, (t) => ({ pk: primaryKey({ columns: [t.propertyId, t.mortgageId] }), property_mortgages_mortgage_idx: index("property_mortgages_mortgage_idx").on(t.mortgageId) }))

/** Loans financing a property (deleting either side removes the link). */
export const propertyLoans = pgTable("property_loans", {
  propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  loanId: uuid("loan_id").notNull().references(() => loans.id, { onDelete: "cascade" }),
}, (t) => ({ pk: primaryKey({ columns: [t.propertyId, t.loanId] }), property_loans_loan_idx: index("property_loans_loan_idx").on(t.loanId) }))

// ─── Equity compensation (stock options) ──────────────────────────────────
// One plan per company, holding the grants received from it. A grant either vests over time (start,
// cliff, months) or only on an exit event. Share prices are dated, manually entered estimates (a funding
// round, a valuation); the latest one counts. Value per option = max(0, price − strike).
export const equityPlans = pgTable("equity_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(), // the company
  ownerSub: text("owner_sub"),
  currency: text("currency").notNull().default("EUR"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ equity_plans_owner_idx: index("equity_plans_owner_idx").on(t.ownerSub) }))

export const equityGrants = pgTable("equity_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  planId: uuid("plan_id").notNull().references(() => equityPlans.id, { onDelete: "cascade" }),
  label: text("label"), // e.g. "2023 grant", "Retention tranche"
  grantDate: date("grant_date").notNull(),
  options: numeric("options", { precision: 15, scale: 2 }).notNull(),
  strikePrice: numeric("strike_price", { precision: 15, scale: 6 }).notNull(),
  vestingType: text("vesting_type").notNull().default("time"), // "time" | "exit"
  vestStart: date("vest_start"), // time vesting only
  cliffMonths: integer("cliff_months").notNull().default(0),
  vestMonths: integer("vest_months"), // time vesting only: total months until fully vested
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ equity_grants_plan_idx: index("equity_grants_plan_idx").on(t.planId) }))

export const equityPrices = pgTable("equity_prices", {
  id: uuid("id").primaryKey().defaultRandom(),
  planId: uuid("plan_id").notNull().references(() => equityPlans.id, { onDelete: "cascade" }),
  priceDate: date("price_date").notNull(),
  price: numeric("price", { precision: 15, scale: 6 }).notNull(), // per share/option base
  note: text("note"), // "Series A round", "409A valuation", …
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ equity_prices_plan_idx: index("equity_prices_plan_idx").on(t.planId, t.priceDate) }))

export const equityPlanMembers = pgTable("equity_plan_members", {
  planId: uuid("plan_id").notNull().references(() => equityPlans.id, { onDelete: "cascade" }),
  groupName: text("group_name").notNull(),
  role: text("role").notNull().default("viewer"), // "viewer" | "editor"
}, (t) => ({ pk: primaryKey({ columns: [t.planId, t.groupName] }), equity_plan_members_group_idx: index("equity_plan_members_group_idx").on(t.groupName) }))

// ─── Pensions ──────────────────────────────────────────────────────────────
// A plan is one pension arrangement: state pension, an employer's defined-benefit (rights) or
// defined-contribution (pot) scheme, or a personal product. What it is worth comes from dated statements
// entered by hand (providers have no export): a capital balance and/or accrued yearly income. A plan is
// active (still building up), frozen (no new accrual) or closed (`closedOn`: converted, transferred out,
// paid out). Moves between plans (a job change, the Dutch Wtp conversion) are `pension_transfers`.
export const pensionPlans = pgTable("pension_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  provider: text("provider"),
  kind: text("kind").notNull(), // "state" | "occupational_db" | "occupational_dc" | "personal"
  status: text("status").notNull().default("active"), // "active" | "frozen" (closed is `closedOn`)
  closedOn: date("closed_on"),
  ownerSub: text("owner_sub"),
  currency: text("currency").notNull().default("EUR"),
  retirementDate: date("retirement_date"),
  countInNetWorth: boolean("count_in_net_worth").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ pension_plans_owner_idx: index("pension_plans_owner_idx").on(t.ownerSub) }))

export const pensionStatements = pgTable("pension_statements", {
  id: uuid("id").primaryKey().defaultRandom(),
  planId: uuid("plan_id").notNull().references(() => pensionPlans.id, { onDelete: "cascade" }),
  statementDate: date("statement_date").notNull(),
  capital: numeric("capital", { precision: 15, scale: 2 }), // the pot today (DC, personal)
  accruedIncome: numeric("accrued_income", { precision: 15, scale: 2 }), // yearly income built up so far, payable from retirement (DB, state)
  projectedLow: numeric("projected_low", { precision: 15, scale: 2 }), // yearly income at retirement, three scenarios
  projectedExpected: numeric("projected_expected", { precision: 15, scale: 2 }),
  projectedHigh: numeric("projected_high", { precision: 15, scale: 2 }),
  partnerIncome: numeric("partner_income", { precision: 15, scale: 2 }), // yearly survivor's pension
  inTodaysMoney: boolean("in_todays_money").notNull().default(true), // the incomes are in today's euros (not nominal)
  note: text("note"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ pension_statements_plan_idx: index("pension_statements_plan_idx").on(t.planId, t.statementDate) }))

/** Value or rights moving from one plan to another. No foreign keys (like `continuesPartId`): restore inserts in any order. */
export const pensionTransfers = pgTable("pension_transfers", {
  id: uuid("id").primaryKey().defaultRandom(),
  fromPlanId: uuid("from_plan_id").notNull(),
  toPlanId: uuid("to_plan_id").notNull(),
  transferDate: date("transfer_date").notNull(),
  kind: text("kind").notNull(), // "transfer" (waardeoverdracht) | "conversion" (rights became a pot)
  capital: numeric("capital", { precision: 15, scale: 2 }), // what arrived in the new plan
  incomeGivenUp: numeric("income_given_up", { precision: 15, scale: 2 }), // yearly income the old plan stopped promising
  note: text("note"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({ pension_transfers_from_idx: index("pension_transfers_from_idx").on(t.fromPlanId), pension_transfers_to_idx: index("pension_transfers_to_idx").on(t.toPlanId) }))

export const pensionPlanMembers = pgTable("pension_plan_members", {
  planId: uuid("plan_id").notNull().references(() => pensionPlans.id, { onDelete: "cascade" }),
  groupName: text("group_name").notNull(),
  role: text("role").notNull().default("viewer"), // "viewer" | "editor"
}, (t) => ({ pk: primaryKey({ columns: [t.planId, t.groupName] }), pension_plan_members_group_idx: index("pension_plan_members_group_idx").on(t.groupName) }))

// Relations for Drizzle query builder
export const accountRelations = relations(accounts, ({ many }) => ({
  transactions: many(transactions),
  subscriptions: many(subscriptions),
  members: many(accountMembers),
}))

export const accountMemberRelations = relations(accountMembers, ({ one }) => ({
  account: one(accounts, {
    fields: [accountMembers.accountId],
    references: [accounts.id],
  }),
}))

export const subscriptionRelations = relations(subscriptions, ({ one, many }) => ({
  account: one(accounts, {
    fields: [subscriptions.accountId],
    references: [accounts.id],
  }),
  transactions: many(transactions),
}))

export const categoryRelations = relations(categories, ({ one, many }) => ({
  parent: one(categories, {
    fields: [categories.parentId],
    references: [categories.id],
    relationName: "category_parent",
  }),
  children: many(categories, {
    relationName: "category_parent",
  }),
  transactions: many(transactions),
}))

export const portfolioRelations = relations(portfolios, ({ many }) => ({
  members: many(portfolioMembers),
  cryptoTrades: many(cryptoTrades),
  cryptoAssets: many(cryptoAssets),
  metalLots: many(metalLots),
  stockTrades: many(stockTrades),
  stockAssets: many(stockAssets),
  stockDividends: many(stockDividends),
}))

export const portfolioMemberRelations = relations(portfolioMembers, ({ one }) => ({
  portfolio: one(portfolios, {
    fields: [portfolioMembers.portfolioId],
    references: [portfolios.id],
  }),
}))

export const cryptoTradeRelations = relations(cryptoTrades, ({ one }) => ({
  portfolio: one(portfolios, {
    fields: [cryptoTrades.portfolioId],
    references: [portfolios.id],
  }),
}))

export const cryptoAssetRelations = relations(cryptoAssets, ({ one }) => ({
  portfolio: one(portfolios, {
    fields: [cryptoAssets.portfolioId],
    references: [portfolios.id],
  }),
}))

export const metalLotRelations = relations(metalLots, ({ one, many }) => ({
  portfolio: one(portfolios, {
    fields: [metalLots.portfolioId],
    references: [portfolios.id],
  }),
  sales: many(metalSales),
}))

export const metalSaleRelations = relations(metalSales, ({ one }) => ({
  portfolio: one(portfolios, {
    fields: [metalSales.portfolioId],
    references: [portfolios.id],
  }),
  lot: one(metalLots, {
    fields: [metalSales.lotId],
    references: [metalLots.id],
  }),
}))

export const stockTradeRelations = relations(stockTrades, ({ one }) => ({
  portfolio: one(portfolios, {
    fields: [stockTrades.portfolioId],
    references: [portfolios.id],
  }),
}))

export const stockAssetRelations = relations(stockAssets, ({ one }) => ({
  portfolio: one(portfolios, {
    fields: [stockAssets.portfolioId],
    references: [portfolios.id],
  }),
}))

export const stockDividendRelations = relations(stockDividends, ({ one }) => ({
  portfolio: one(portfolios, {
    fields: [stockDividends.portfolioId],
    references: [portfolios.id],
  }),
}))

export const mortgageRelations = relations(mortgages, ({ many }) => ({
  parts: many(mortgageParts),
  members: many(mortgageMembers),
}))

export const mortgageMemberRelations = relations(mortgageMembers, ({ one }) => ({
  mortgage: one(mortgages, {
    fields: [mortgageMembers.mortgageId],
    references: [mortgages.id],
  }),
}))

export const mortgagePartRelations = relations(mortgageParts, ({ one, many }) => ({
  mortgage: one(mortgages, {
    fields: [mortgageParts.mortgageId],
    references: [mortgages.id],
  }),
  extraPayments: many(mortgageExtraPayments),
}))

export const mortgageExtraPaymentRelations = relations(mortgageExtraPayments, ({ one }) => ({
  part: one(mortgageParts, {
    fields: [mortgageExtraPayments.partId],
    references: [mortgageParts.id],
  }),
}))

export const loanRelations = relations(loans, ({ many }) => ({
  parts: many(loanParts),
  members: many(loanMembers),
}))

export const loanMemberRelations = relations(loanMembers, ({ one }) => ({
  loan: one(loans, {
    fields: [loanMembers.loanId],
    references: [loans.id],
  }),
}))

export const loanPartRelations = relations(loanParts, ({ one, many }) => ({
  loan: one(loans, {
    fields: [loanParts.loanId],
    references: [loans.id],
  }),
  extraPayments: many(loanExtraPayments),
}))

export const loanExtraPaymentRelations = relations(loanExtraPayments, ({ one }) => ({
  part: one(loanParts, {
    fields: [loanExtraPayments.partId],
    references: [loanParts.id],
  }),
}))

export const transactionRelations = relations(transactions, ({ one }) => ({
  account: one(accounts, {
    fields: [transactions.accountId],
    references: [accounts.id],
  }),
  category: one(categories, {
    fields: [transactions.categoryId],
    references: [categories.id],
  }),
  transferPeer: one(transactions, {
    fields: [transactions.transferPeerId],
    references: [transactions.id],
    relationName: "transfer_peer",
  }),
  subscription: one(subscriptions, {
    fields: [transactions.subscriptionId],
    references: [subscriptions.id],
  }),
}))

// ─── Price history ─────────────────────────────────────────────────────────
// Daily closes in EUR of what is held, fetched by services/priceHistory.ts for net worth over time.
export const priceHistory = pgTable("price_history", {
  kind: text("kind").notNull(), // "crypto" | "stock" | "metal"
  symbol: text("symbol").notNull(),
  date: date("date").notNull(),
  price: numeric("price", { precision: 30, scale: 12 }).notNull(), // EUR per unit; per gram for metals
}, (t) => ({ pk: primaryKey({ columns: [t.kind, t.symbol, t.date] }) }))
