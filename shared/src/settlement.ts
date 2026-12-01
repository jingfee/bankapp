import type { CategoryIcon } from './category-icons';
import type { CategoryColour } from './category-palette';
import type { ShareOption } from './shares';

/** The owner stating the settlement balance was `amount` as of a day (ADR 0008). */
export interface BalanceSetting {
  /** Negative when the owner owed the partner. */
  amount: number;
  /** `YYYY-MM-DD`: transactions dated before it count as included, those on or after it on top. */
  asOf: string;
}

/** One transaction counted in a settlement period, with what it adds to the balance. */
export interface SettlementItem {
  transactionId: number;
  date: string;
  description: string;
  accountName: string;
  /** The subcategory's icon and its category's colour; null while uncategorised. */
  icon: CategoryIcon | null;
  colour: CategoryColour | null;
  /** The transaction's own amount, negative when money left the account. */
  amount: number;
  share: ShareOption;
  /** The owner's whole percentage of the amount under {@link share}; names the Hushåll ratio. */
  ownerPercent: number;
  /** The category and subcategory names; null while uncategorised. */
  category: string | null;
  subcategory: string | null;
  paidBy: 'owner' | 'partner';
  status: 'booked' | 'pending';
  /** The partner's part, 100% − share of the amount, sign-flipped: a purchase gives a positive one. */
  partnerPart: number;
}

/** One settlement the partner paid within a period. */
export interface SettlementPayment {
  transactionId: number;
  /** The transaction date: when it was reserved, not booked. */
  date: string;
  description: string;
  amount: number;
}

/** A calendar month of the settlement balance's history (ADR 0020). */
export interface SettlementPeriod {
  /** `YYYY-MM`. */
  month: string;
  /** Whether it is the current month (_pågående_): its carried-out balance is the live one. */
  current: boolean;
  /** Past months only: whether the Excel report is saved on disk; null for the current month. */
  reportSaved: boolean | null;
  /** The balance when the period began. */
  carriedIn: number;
  /** Balance settings made within the period, in order; each replaces the running balance. */
  balanceSettings: BalanceSetting[];
  /** The shared transactions dated in the period, oldest first. */
  items: SettlementItem[];
  /** The settlements in the period, oldest first. */
  payments: SettlementPayment[];
  /** What the settlements in the period paid in total. */
  paid: number;
  /** The balance when the month ended; for the current month, the settlement balance now. */
  carriedOut: number;
}

/**
 * Response body of `GET /api/names`: what the UI calls the owner and the partner, from
 * OWNER_NAME and PARTNER_NAME (_Jag_ and _Partner_ when not set).
 */
export interface PartyNames {
  owner: string;
  partner: string;
}

/** Response body of `GET /api/settlement` and `POST /api/settlement/balance-settings`. */
export interface SettlementResponse {
  /** What the partner owes the owner now (negative: the owner owes), null before any setting. */
  balance: number | null;
  /** Settlement periods, newest first; empty before the first balance setting. */
  periods: SettlementPeriod[];
  /** Every balance setting, newest first. */
  balanceSettings: BalanceSetting[];
}

/** Response body of `GET /api/settlement/balance`. */
export interface SettlementBalanceResponse {
  balance: number | null;
}

/** Request body of `POST /api/settlement/balance-settings`; `asOf` defaults to today. */
export interface SetBalanceSettingRequest {
  amount: number;
  asOf?: string;
}
