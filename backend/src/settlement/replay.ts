import type {
  BalanceSetting,
  CategoryColour,
  CategoryIcon,
  ShareOption,
  SettlementItem,
  SettlementPeriod,
  SettlementResponse,
} from '@bankapp/shared';
import { monthOfDay, nextMonth } from '../calendar';
import { WELL_KNOWN_SUBCATEGORIES } from '../well-known-subcategories';
import { ownerPart, roundOre } from '../transactions/owners-part';

/** A balance setting as made; `id` orders them by when they were made. */
export interface ReplaySetting {
  id: number;
  amount: number;
  asOf: string;
}

/** A transaction row with its share already resolved. */
export interface ReplayTransaction {
  id: number;
  date: string;
  description: string;
  amount: number;
  paidBy: string;
  status: 'booked' | 'pending';
  shareOption: ShareOption;
  /** The owner's whole percentage under `shareOption`. */
  sharePercent: number;
  /** The category's kind; null while uncategorised. */
  kind: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  /** Null for a manual transaction. */
  accountName: string | null;
  icon: CategoryIcon | null;
  colour: CategoryColour | null;
}

export interface ReplayInput {
  settings: ReplaySetting[];
  transactions: ReplayTransaction[];
  today: string;
}

/** A period before the service has looked on disk for its report. */
export type ReplayPeriod = Omit<SettlementPeriod, 'reportSaved'>;

export interface SettlementReplay extends Omit<SettlementResponse, 'periods'> {
  periods: ReplayPeriod[];
}

/** What a manual transaction shows where an account's name would be. */
export const MANUAL_ACCOUNT_NAME = 'Manuell';

/** What the replay of one transaction or setting needs: where it falls and what it adds to the balance. */
interface Event {
  date: string;
  /** A balance setting comes before the transactions of its day. */
  order: 0 | 1;
  id: number;
  setting?: BalanceSetting;
  item?: SettlementItem;
  /** Set for a settlement: what it paid. */
  paid?: number;
}

/**
 * The settlement balance, its periods (newest first) and every balance setting (newest first),
 * replayed from the facts (ADRs 0008, 0020). A period is the calendar month of each date, from the
 * first setting's month to `today`'s, which is the current one; anything dated later counts in it.
 */
export function replaySettlement(input: ReplayInput): SettlementReplay {
  const { today } = input;
  const made = input.settings.toSorted((a, b) => a.id - b.id);
  if (made.length === 0) return { balance: null, periods: [], balanceSettings: [] };
  const settings = effectiveSettings(made);
  const currentMonth = monthOfDay(today);

  const events: Event[] = settings.map((setting) => ({
    date: setting.asOf,
    order: 0,
    id: setting.id,
    setting: { amount: setting.amount, asOf: setting.asOf },
  }));
  for (const transaction of input.transactions) {
    if (transaction.date < settings[0]!.asOf) continue;
    const event = transactionEvent(transaction);
    if (event) events.push(event);
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.id - b.id);

  let running: number | null = null;
  let period = emptyPeriod(monthOfDay(settings[0]!.asOf), 0, currentMonth);
  const built: ReplayPeriod[] = [];
  /** Ends the current period and starts the next month's, which carries the balance on. */
  const nextPeriod = () => {
    built.push({ ...period, carriedOut: running ?? 0 });
    period = emptyPeriod(nextMonth(period.month), running ?? 0, currentMonth);
  };
  for (const event of events) {
    const month = monthOfDay(event.date);
    while (period.month < month && period.month < currentMonth) nextPeriod();
    if (event.setting) {
      running = event.setting.amount;
      period.balanceSettings.push(event.setting);
      continue;
    }
    const item = event.item!;
    running = roundOre(running! + item.partnerPart);
    if (event.paid === undefined) {
      period.items.push(item);
      continue;
    }
    period.payments.push({
      transactionId: item.transactionId,
      date: item.date,
      description: item.description,
      amount: event.paid,
    });
    period.paid = roundOre(period.paid + event.paid);
  }
  while (period.month < currentMonth) nextPeriod();
  built.push({ ...period, carriedOut: running! });
  return {
    balance: running,
    periods: built.reverse(),
    balanceSettings: made.map(({ amount, asOf }): BalanceSetting => ({ amount, asOf })).reverse(),
  };
}

/** The event of a transaction that moves the balance, or null for one that does not. */
function transactionEvent(transaction: ReplayTransaction): Event | null {
  if (!movesBalance(transaction.kind, transaction.subcategoryName)) return null;
  const isSettlement = transaction.kind === 'transfer';
  const paidByPartner = transaction.paidBy === 'partner';
  if (!isSettlement && !paidByPartner && transaction.sharePercent === 100) return null;
  // The partner's part of what the owner paid; the owner's part of what the partner paid.
  const ownersPart = ownerPart(transaction.amount, transaction.sharePercent);
  const partnerPart = isSettlement
    ? -transaction.amount
    : paidByPartner
      ? ownersPart
      : roundOre(ownersPart - transaction.amount);
  return {
    date: transaction.date,
    order: 1,
    id: transaction.id,
    paid: isSettlement ? transaction.amount : undefined,
    item: {
      transactionId: transaction.id,
      date: transaction.date,
      description: transaction.description,
      accountName: transaction.accountName ?? MANUAL_ACCOUNT_NAME,
      icon: transaction.icon,
      colour: transaction.colour,
      amount: transaction.amount,
      share: transaction.shareOption,
      ownerPercent: transaction.sharePercent,
      category: transaction.categoryName,
      subcategory: transaction.subcategoryName,
      paidBy: paidByPartner ? 'partner' : 'owner',
      status: transaction.status,
      partnerPart,
    },
  };
}

/** Among transfers only the settlements (Avräkning) move the balance. */
function movesBalance(kind: string | null, subcategoryName: string | null): boolean {
  return kind !== 'transfer' || subcategoryName === WELL_KNOWN_SUBCATEGORIES.settlement.name;
}

function emptyPeriod(month: string, carriedIn: number, currentMonth: string): ReplayPeriod {
  return {
    month,
    current: month === currentMonth,
    carriedIn,
    balanceSettings: [],
    items: [],
    payments: [],
    paid: 0,
    carriedOut: carriedIn,
  };
}

/** The latest setting made replaces every earlier one from its day on. */
function effectiveSettings(inOrderMade: ReplaySetting[]): ReplaySetting[] {
  let kept: ReplaySetting[] = [];
  for (const setting of inOrderMade) kept = [...kept.filter((s) => s.asOf < setting.asOf), setting];
  return kept;
}
