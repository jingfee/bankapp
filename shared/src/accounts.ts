import type { Subcategory } from './categories';
import type { CategoryColour } from './category-palette';
import type { EffectiveShare, ShareOption } from './shares';

export type AccountType = 'payment' | 'savings' | 'card';

/** An amount of money, negative when money is owed. */
export interface Money {
  amount: number;
  currency: string;
}

export interface ConnectedAccount {
  id: number;
  name: string;
  type: AccountType;
  /** The owner hid it: it is left off the overview and its transactions are not shown. */
  hidden: boolean;
  /** The owner follows it by balance only: it is synced, but its transactions are not shown. */
  savings: boolean;
  /** The share the owner bears of the account's transactions. */
  share: ShareOption;
  /** The balance shown on the overview, or null when none has been fetched yet. */
  balance: Money | null;
  /** When the account was last synced successfully (ISO 8601), or null if it never was. */
  lastSyncedAt: string | null;
}

/**
 * Whether the owner's permission to read a bank is still good: `expiring` within 14 days of
 * running out, `expired` once it has; an expired connection is not synced.
 */
export type ConnectionStatus = 'active' | 'expiring' | 'expired';

/** The accounts of one connected bank. */
export interface BankAccounts {
  bank: string;
  status: ConnectionStatus;
  /** When the connection's permission runs out (ISO 8601). */
  validUntil: string;
  accounts: ConnectedAccount[];
  /** Accounts a renewal no longer returned; they keep their history but are not synced. */
  closedAccounts: ConnectedAccount[];
}

/** A bank the owner removed (_Borttagen bank_): every one of its accounts is closed. */
export interface RemovedBank {
  bank: string;
  /** All of its accounts, hidden ones included and still hidden. */
  accounts: ConnectedAccount[];
}

/** How the most recent finished sync went. */
export interface SyncSummary {
  /** When it finished (ISO 8601). */
  finishedAt: string;
  /** Booked transactions it stored that were not there before. */
  newTransactions: number;
  /** Accounts the bank could not deliver, other than because of a rate limit. */
  failedAccounts: number;
  /** True if a bank refused because it was asked too often; the data shown is then older. */
  rateLimited: boolean;
}

/** What started a sync: a new or renewed connection, the schedule, or the owner. */
export type SyncTrigger = 'initial' | 'scheduled' | 'manual';

/** Response body of `GET /api/accounts`, banks sorted by name and accounts by name. */
export interface AccountsResponse {
  banks: BankAccounts[];
  /** Banks the owner removed, sorted by name; they are not synced and raise no banners. */
  removedBanks: RemovedBank[];
  /** What started the sync that is running, or null when none is; the overview refreshes until it is null. */
  syncing: SyncTrigger | null;
  /** The most recent finished sync, or null if none has finished yet. */
  lastSync: SyncSummary | null;
}

/** Response body of `POST /api/sync`. */
export interface StartSyncResponse {
  /** False when a sync was already running, in which case no second one was started. */
  started: boolean;
}

/** The account a transaction belongs to. */
export interface TransactionAccount {
  id: number;
  name: string;
  bank: string;
  type: AccountType;
}

/** A transaction as listed. `amount` is negative when money left the account. */
export interface Transaction {
  id: number;
  /** Pending transactions may still change or disappear before they are booked. */
  status: 'booked' | 'pending';
  amount: Money;
  /** The day it is listed under (`YYYY-MM-DD`). */
  date: string;
  description: string;
  /** The account it belongs to; null for a manual transaction, shown as _Manuell_. */
  account: TransactionAccount | null;
  /** The assigned subcategory, or null when the transaction is uncategorised. */
  category: TransactionCategory | null;
  /** The share the owner bears of it, and where that comes from. */
  share: EffectiveShare;
  /** What the owner bears of `amount`: its share's percentage, rounded half away from zero to whole öre. */
  ownerPart: number;
  /** Who paid it; always the owner for a bank transaction (ADR 0009). */
  paidBy: PaidBy;
  /**
   * How many purchases this refund is offset against (kvittad); 0 when it is not. A refund
   * offset against several has no category of its own and shows as _Flera kategorier_ (ADR 0019).
   */
  offsetCount: number;
}

/** Who paid a manual transaction: the owner (_Jag_) or the partner (_Partner_). */
export type PaidBy = 'owner' | 'partner';

/** The subcategory a transaction is assigned, with its category's name and colour. */
export interface TransactionCategory {
  category: { id: number; name: string; colour: CategoryColour };
  subcategory: Subcategory;
  /** True when the owner chose or accepted it; false for a guessed category. */
  confirmed: boolean;
}

/** Request body of `PUT /api/transactions/:id/category`; null makes the transaction uncategorised. */
export interface SetTransactionCategoryRequest {
  subcategoryId: number | null;
}

/** Response body of `PUT /api/transactions/:id/category`. */
export interface TransactionCategoryResponse {
  category: TransactionCategory | null;
  /**
   * How many other, unconfirmed transactions with the same normalised description were
   * re-guessed to match a newly chosen category; 0 when it was removed.
   */
  updatedSimilar: number;
  /**
   * The other transactions whose category changed with it: the re-guessed similar ones and the
   * offset refunds that follow it, with the category each has now. Lets a listed page update
   * those rows in place.
   */
  others: { id: number; category: TransactionCategory | null }[];
}

/**
 * Request body of `POST /api/transactions` (add a manual transaction) and of
 * `PUT /api/transactions/:id` (edit one): the owner's own entry (ADR 0009). `amount` is in SEK
 * and negative when money left; `date` is today when left out and `share` the subcategory's
 * when left out or null.
 */
export interface ManualTransactionRequest {
  description: string;
  amount: number;
  subcategoryId: number;
  /** `YYYY-MM-DD`. */
  date?: string;
  share?: ShareOption | null;
  /** Who paid it; the owner when left out. */
  paidBy?: PaidBy;
}

/** Response body of `GET /api/transactions`: every account's transactions, newest first. */
export interface TransactionsResponse {
  transactions: Transaction[];
  /** Pass as `?before=` to get the next, older page; null when there are no more. */
  nextCursor: string | null;
  /** How many transactions match the filters, over every page. */
  count: number;
  /** Their total, or null when there are none or they mix currencies. */
  sum: Money | null;
}

/** Response body of `GET /api/transactions/review`: what is waiting for the owner's review. */
export interface TransactionReviewResponse {
  /** Guessed and uncategorised transactions, newest first. */
  transactions: Transaction[];
  /** Bank transactions that look like a manual transaction already entered, closest first. */
  replacements: ReplacementSuggestion[];
  /** Transactions to review plus suggested replacements. */
  count: number;
}

/** A manual transaction and the bank transaction that may be the same purchase (ADR 0009). */
export interface ReplacementSuggestion {
  manual: Transaction;
  bank: Transaction;
}

/** Body of `POST /api/transactions/replace` and `POST /api/transactions/not-same`. */
export interface ReplacementRequest {
  manualId: number;
  bankId: number;
}

/** Response body of `GET /api/transactions/review/count`. */
export interface TransactionReviewCountResponse {
  count: number;
}

/** The other side of a kvittning, as shown on a transaction's page. */
export interface OffsetTransaction {
  id: number;
  description: string;
  amount: Money;
  /** The day it is listed under (`YYYY-MM-DD`). */
  date: string;
}

/** An offset amount (kvittat belopp) of a refund: the part offset against one purchase (ADR 0019). */
export interface OffsetAmount {
  purchase: OffsetTransaction;
  /** Positive, like the refund. */
  amount: Money;
  /** The purchase's category, which this part takes; null while the purchase has none. */
  category: TransactionCategory | null;
}

/** A refund offset against a purchase, with how much of it is offset against that purchase. */
export interface PurchaseRefund {
  refund: OffsetTransaction;
  /** The offset amount against this purchase; positive. */
  amount: Money;
}

/** One offset amount to save: the purchase and how much of the refund it takes, in kronor. */
export interface OffsetAmountRequest {
  purchaseId: number;
  amount: number;
}

/**
 * Request body of `PUT /api/transactions/:id/offset`: the refund's offset amounts, replacing
 * any it has. They must add up to the refund's full amount; an empty list removes the offset.
 */
export interface SetTransactionOffsetRequest {
  offsets: OffsetAmountRequest[];
}

/** A purchase a refund can be offset against, with what of it is left to offset. */
export type OffsetCandidate = Transaction & {
  /**
   * The most this refund can offset against it, in kronor (positive): the purchase's amount less
   * what other refunds offset against it, or this refund's current offset amount if larger.
   */
  remaining: number;
};

/**
 * Response body of `GET /api/transactions/:id/offset-candidates`: purchases a money-in
 * transaction could be offset against. The purchases it is offset against now come first.
 * Without a search text the others are those from the 90 days before the refund with something
 * left to offset, one matching the refund's amount first, then closest in date; with one, any
 * such purchase whose description contains it, newest first.
 */
export interface OffsetCandidatesResponse {
  transactions: OffsetCandidate[];
}

/** A transaction in full, for its own page. Fields the bank did not send are null or empty. */
export interface TransactionDetails {
  id: number;
  status: 'booked' | 'pending';
  amount: Money;
  description: string;
  /** The account it belongs to; null for a manual transaction (ADR 0009). */
  account: TransactionAccount | null;
  /** The assigned subcategory, or null when the transaction is uncategorised. */
  category: TransactionCategory | null;
  /** The share the owner bears of it, and where that comes from. */
  share: EffectiveShare;
  /** What the owner bears of `amount`: its share's percentage, rounded half away from zero to whole öre. */
  ownerPart: number;
  /** Who paid it; always the owner for a bank transaction (ADR 0009). */
  paidBy: PaidBy;
  /** `YYYY-MM-DD`: the day the owner made the transaction. */
  transactionDate: string | null;
  /** `YYYY-MM-DD`: the day the bank booked it; pending transactions have none. */
  bookingDate: string | null;
  /** The other party: the creditor when money left the account, the debtor when it arrived. */
  counterparty: string | null;
  /** What was paid in a foreign currency, signed like `amount`; null for domestic purchases. */
  originalAmount: Money | null;
  /** Units of the account's currency per unit of the original currency, when the bank says. */
  exchangeRate: number | null;
  /** Free-text lines the payer gave (message, OCR); empty when none. */
  remittanceInformation: string[];
  referenceNumber: string | null;
  note: string | null;
  /** The purchases this refund is offset against (kvittad), each with its offset amount, oldest first; empty when it is not. */
  offsets: OffsetAmount[];
  /** The refunds offset against this purchase, newest first; empty for anything else. */
  refunds: PurchaseRefund[];
  /** The purchase's amount with its refunds' offset amounts added; null when it has no refunds. */
  netAmount: Money | null;
  /** The transaction as the bank returned it, as stored (JSON). */
  raw: string;
}
