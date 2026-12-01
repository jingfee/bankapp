import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { SHARE_OPTIONS } from './share-options';

/** Cached list of banks Enable Banking supports, replaced wholesale on every refresh. */
export const banks = sqliteTable('banks', {
  name: text('name').primaryKey(),
  country: text('country').notNull(),
  logoUrl: text('logo_url'),
  beta: integer('beta', { mode: 'boolean' }).notNull().default(false),
  maximumConsentSeconds: integer('maximum_consent_seconds').notNull(),
});

/** The owner's permission to read one bank. A bank has at most one. */
export const connections = sqliteTable('connections', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  bankName: text('bank_name').notNull().unique(),
  sessionId: text('session_id').notNull(),
  validUntil: integer('valid_until', { mode: 'timestamp_ms' }).notNull(),
  /**
   * When the owner removed the bank; null while it is in use. A removed bank is not synced and
   * shows no banners, and its accounts are closed; connecting it again clears this.
   */
  removedAt: integer('removed_at', { mode: 'timestamp_ms' }),
});

export const accounts = sqliteTable('accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  connectionId: integer('connection_id')
    .notNull()
    .references(() => connections.id),
  identificationHash: text('identification_hash').notNull().unique(),
  uid: text('uid').notNull(),
  name: text('name').notNull(),
  type: text('type', { enum: ['payment', 'savings', 'card'] }).notNull(),
  currency: text('currency').notNull(),
  /** Set when a renewal no longer returns the account; it keeps its history but is not synced. */
  closed: integer('closed', { mode: 'boolean' }).notNull().default(false),
  /** The owner hid the account: it is left off the overview and its transactions are not shown. */
  hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
  /**
   * The owner follows the account by its balance only: it keeps syncing, but its transactions are
   * left out of everything a hidden account's are. Never set together with `hidden`.
   */
  savings: integer('savings', { mode: 'boolean' }).notNull().default(false),
  /**
   * Set when the owner continued this savings account manually after removing its bank: its
   * history now lives in that manual account, so the Sparande page leaves this one out. It stays
   * set if the bank is connected again.
   */
  continuedAs: integer('continued_as').references((): AnySQLiteColumn => manualSavingsAccounts.id),
  /**
   * The share the owner bears of the account's transactions (ADR 0007); null when not set, which
   * shows as Jag but lets the subcategory's share apply. Choosing Jag on Banker clears it.
   */
  share: text('share', { enum: SHARE_OPTIONS }),
  /**
   * The day the account was first connected (`YYYY-MM-DD`); only transactions dated on or after
   * it count in the settlement balance (ADR 0008). Null for accounts connected before this was
   * recorded, which count in full.
   */
  connectedOn: text('connected_on'),
  /** The account as Enable Banking last returned it, as JSON; empty until first seen (ADR 0001). */
  raw: text('raw'),
});

/** A BankID login that has been started but not yet returned; `state` is the redirect's secret. */
export const authorisations = sqliteTable('authorisations', {
  state: text('state').primaryKey(),
  bankName: text('bank_name').notNull(),
  /** The owner asked to renew a connection that was still active. */
  renewal: integer('renewal', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * Every balance the bank reported, kept for each sync (append-only). `amount` is already
 * normalised so that money owed is negative, also for card accounts.
 */
export const balances = sqliteTable('balances', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  accountId: integer('account_id')
    .notNull()
    .references(() => accounts.id),
  /** ISO 20022 balance type as the bank reports it, e.g. `CLBD`. */
  type: text('type').notNull(),
  amount: real('amount').notNull(),
  currency: text('currency').notNull(),
  /** The day the balance applies to (`YYYY-MM-DD`), when the bank says. */
  referenceDate: text('reference_date'),
  fetchedAt: integer('fetched_at', { mode: 'timestamp_ms' }).notNull(),
});

/** One run of fetching data for the owner's accounts. `finishedAt` is null while it runs. */
export const syncRuns = sqliteTable('sync_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  trigger: text('trigger', { enum: ['initial', 'scheduled', 'manual'] }).notNull(),
  startedAt: integer('started_at', { mode: 'timestamp_ms' }).notNull(),
  finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
});

/** How a sync run went for one account. */
export const syncAccountResults = sqliteTable('sync_account_results', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  syncRunId: integer('sync_run_id')
    .notNull()
    .references(() => syncRuns.id),
  accountId: integer('account_id')
    .notNull()
    .references(() => accounts.id),
  outcome: text('outcome', { enum: ['ok', 'failed', 'rate-limited'] }).notNull(),
  error: text('error'),
  /** Booked transactions this run stored that were not there before. */
  newTransactions: integer('new_transactions').notNull().default(0),
  syncedAt: integer('synced_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * Transactions as the bank reported them, with the raw response kept next to the parsed fields
 * (ADR 0001), and the manual transactions the owner entered, which have no account and an empty
 * raw response (ADR 0009). Booked transactions are never deleted; pending ones are replaced on every sync.
 * The dedup rules are provisional until real data has been observed.
 */
export const transactions = sqliteTable(
  'transactions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** The account it belongs to; null for a manual transaction the owner entered (ADR 0009). */
    accountId: integer('account_id').references(() => accounts.id),
    status: text('status', { enum: ['booked', 'pending'] }).notNull(),
    /** Negative when money leaves the account. */
    amount: real('amount').notNull(),
    currency: text('currency').notNull(),
    bookingDate: text('booking_date'),
    valueDate: text('value_date'),
    /** The day the owner made the transaction (`YYYY-MM-DD`), when the bank says. */
    transactionDate: text('transaction_date'),
    /**
     * The day the transaction is listed under (`YYYY-MM-DD`): transaction date, else value date,
     * else booking date, else the day it was fetched.
     */
    date: text('date').notNull(),
    description: text('description').notNull(),
    entryReference: text('entry_reference'),
    /** Identifies a booked transaction within its account; see `dedupKey` in `sync/reconcile.ts`. */
    dedupKey: text('dedup_key').notNull(),
    /** The transaction as the bank returned it, as JSON. */
    raw: text('raw').notNull(),
    fetchedAt: integer('fetched_at', { mode: 'timestamp_ms' }).notNull(),
    /** What the transaction is categorised as; null when it is uncategorised. */
    subcategoryId: integer('subcategory_id').references(() => subcategories.id),
    /**
     * True when the owner decided the category: chose or accepted a subcategory, or removed it
     * (`subcategoryId` null). The app never changes or guesses it then.
     */
    categoryConfirmed: integer('category_confirmed', { mode: 'boolean' }).notNull().default(false),
    /** When the owner last chose or accepted the category; history reuses the most recent. */
    categoryConfirmedAt: integer('category_confirmed_at', { mode: 'timestamp_ms' }),
    /** The owner's own share for this transaction; null defers to the account and subcategory. */
    share: text('share', { enum: SHARE_OPTIONS }),
    /**
     * Who paid it: always the owner for a bank transaction; a manual one may be paid by the
     * partner, its share still meaning the owner's part (ADR 0009).
     */
    paidBy: text('paid_by', { enum: ['owner', 'partner'] })
      .notNull()
      .default('owner'),
    /**
     * The manual transaction this bank transaction replaces (ADR 0009), or null. The manual one
     * is hidden while a transaction replaces it, and is back when that one is gone.
     */
    replacesTransactionId: integer('replaces_transaction_id').references(
      (): AnySQLiteColumn => transactions.id,
    ),
  },
  (table) => [
    uniqueIndex('transactions_booked_dedup')
      .on(table.accountId, table.dedupKey)
      .where(sql`${table.status} = 'booked'`),
    index('transactions_account_date').on(table.accountId, table.date, table.id),
    index('transactions_subcategory_id').on(table.subcategoryId),
    uniqueIndex('transactions_replaces_transaction_id')
      .on(table.replacesTransactionId)
      .where(sql`${table.replacesTransactionId} IS NOT NULL`),
  ],
);

/**
 * An offset amount (kvittat belopp): the part of a refund offset against one purchase (ADR 0006,
 * 0019). A refund's offset amounts add up to its full amount; each takes its purchase's
 * subcategory, share and, in totals, month. `amount` is positive, like the refund.
 */
export const offsetAmounts = sqliteTable(
  'offset_amounts',
  {
    refundId: integer('refund_id')
      .notNull()
      .references(() => transactions.id),
    purchaseId: integer('purchase_id')
      .notNull()
      .references(() => transactions.id),
    amount: real('amount').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.refundId, table.purchaseId] }),
    index('offset_amounts_purchase_id').on(table.purchaseId),
  ],
);

/** A manual transaction and a bank transaction the owner said are not the same purchase. */
export const replaceRejections = sqliteTable(
  'replace_rejections',
  {
    manualTransactionId: integer('manual_transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    bankTransactionId: integer('bank_transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.manualTransactionId, table.bankTransactionId] })],
);

/**
 * What a transaction is categorised as, at the top level. `colour` is a name from the shared
 * palette and `icon` a name from the shared curated icon set. There is exactly one income and
 * one transfer category, both fixed.
 */
export const categories = sqliteTable(
  'categories',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['expense', 'income', 'transfer'] }).notNull(),
    colour: text('colour').notNull(),
    icon: text('icon').notNull(),
    sortOrder: integer('sort_order').notNull(),
    fixed: integer('fixed', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    uniqueIndex('categories_one_income_or_transfer')
      .on(table.kind)
      .where(sql`kind <> 'expense'`),
  ],
);

/** A second-level grouping; it has its category's colour and kind. */
export const subcategories = sqliteTable(
  'subcategories',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id),
    name: text('name').notNull(),
    icon: text('icon').notNull(),
    sortOrder: integer('sort_order').notNull(),
    /** The share of its transactions the owner bears; null defers to the default, Jag. */
    share: text('share', { enum: SHARE_OPTIONS }),
  },
  (table) => [index('subcategories_category_id').on(table.categoryId)],
);

/**
 * The household ratio (ADR 0011): the owner's whole percentage of costs shared as Hushåll, in
 * force from `from` (`YYYY-MM-DD`) until the next entry.
 */
export const householdRatios = sqliteTable('household_ratios', {
  from: text('from').primaryKey(),
  percent: integer('percent').notNull(),
});

/**
 * The owner stating that the settlement balance was `amount` as of `asOf` (`YYYY-MM-DD`); the
 * latest as-of day wins, and a later setting for the same day wins over an earlier one (ADR 0008).
 */
export const balanceSettings = sqliteTable('balance_settings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  amount: real('amount').notNull(),
  asOf: text('as_of').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * A settlement period: a named month (`YYYY-MM`, strictly increasing) the owner closes by hand.
 * `closedThrough` is the last day belonging to it; null for the one open period, which is always
 * the latest (ADR 0014).
 */
export const settlementMonths = sqliteTable('settlement_months', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  month: text('month').notNull().unique(),
  closedThrough: text('closed_through'),
});

/**
 * A savings account the app cannot reach through Enable Banking, such as an ISK, kept up to date
 * by the owner with balance entries. It belongs to no connection. `closedOn` is the day the
 * owner closed it (`YYYY-MM-DD`), or null while it is open.
 */
export const manualSavingsAccounts = sqliteTable('manual_savings_accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  institution: text('institution'),
  closedOn: text('closed_on'),
});

/**
 * The owner stating that a manual savings account held `balance` and, optionally, `netDeposits`
 * on `date` (`YYYY-MM-DD`). At most one per account per day; null net deposits mean unchanged.
 */
export const balanceEntries = sqliteTable(
  'balance_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    accountId: integer('account_id')
      .notNull()
      .references(() => manualSavingsAccounts.id),
    date: text('date').notNull(),
    balance: real('balance').notNull(),
    netDeposits: real('net_deposits'),
  },
  (table) => [uniqueIndex('balance_entries_account_date').on(table.accountId, table.date)],
);

/**
 * One part of the owner's mortgage. There is no mortgage row: the mortgage is its parts. An
 * ended part (`endedOn`, `YYYY-MM-DD`) counts as 0 from that day. The two recurring days are
 * stored as the latest date the owner set; the next one is worked out on read.
 */
export const loanParts = sqliteTable('loan_parts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  startedOn: text('started_on').notNull(),
  endedOn: text('ended_on'),
  rateAdjustmentDate: text('rate_adjustment_date').notNull(),
  rateAdjustmentIntervalMonths: integer('rate_adjustment_interval_months').notNull(),
  termsChangeDate: text('terms_change_date').notNull(),
  termsChangeIntervalMonths: integer('terms_change_interval_months').notNull(),
});

/** A loan part's interest rate (%) in force from `fromDate` until the next change. */
export const interestRateChanges = sqliteTable(
  'interest_rate_changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    partId: integer('part_id')
      .notNull()
      .references(() => loanParts.id),
    fromDate: text('from_date').notNull(),
    rate: real('rate').notNull(),
  },
  (table) => [uniqueIndex('interest_rate_changes_part_from').on(table.partId, table.fromDate)],
);

/** A loan part's amortisation (kr per month) in force from `fromDate` until the next change. */
export const amortisationChanges = sqliteTable(
  'amortisation_changes',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    partId: integer('part_id')
      .notNull()
      .references(() => loanParts.id),
    fromDate: text('from_date').notNull(),
    amount: real('amount').notNull(),
  },
  (table) => [uniqueIndex('amortisation_changes_part_from').on(table.partId, table.fromDate)],
);

/** The owner stating the loan parts' remaining debt on `date`. At most one per day. */
export const mortgageEntries = sqliteTable('mortgage_entries', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  date: text('date').notNull().unique(),
});

/** One loan part's remaining debt in a mortgage entry. */
export const mortgageEntryDebts = sqliteTable(
  'mortgage_entry_debts',
  {
    entryId: integer('entry_id')
      .notNull()
      .references(() => mortgageEntries.id),
    partId: integer('part_id')
      .notNull()
      .references(() => loanParts.id),
    debt: real('debt').notNull(),
  },
  (table) => [primaryKey({ columns: [table.entryId, table.partId] })],
);

/** One-off jobs the app runs once at startup, such as guessing categories for stored history. */
export const startupTasks = sqliteTable('startup_tasks', {
  name: text('name').primaryKey(),
  completedAt: integer('completed_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * A signed-in browser. Only a hash of the session id is stored, so a leaked database cannot be
 * used to sign in; the id itself lives in the owner's cookie.
 */
export const sessions = sqliteTable('sessions', {
  idHash: text('id_hash').primaryKey(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});
