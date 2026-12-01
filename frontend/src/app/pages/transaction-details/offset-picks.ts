import type { OffsetTransaction } from '@bankapp/shared';
import { formatAmountInput, parseAmount } from '../../formatting/amount';

/** A purchase picked in the kvittning sheet, with the offset amount (kvittat belopp) typed for it. */
export interface OffsetPick {
  purchase: OffsetTransaction;
  /** The most this refund can offset against it, in kronor; null until the backend has said. */
  remaining: number | null;
  /** The offset amount as typed, Swedish style. */
  text: string;
}

/** Whether a set of picks can be saved, and what is wrong when not. */
export interface OffsetStatus {
  /** What of the refund is not yet divided, in kronor; negative when the amounts add up to more. */
  left: number;
  /** Purchases whose offset amount is more than what is left of them. */
  over: number[];
  valid: boolean;
}

const ore = (amount: number) => Math.round(amount * 100) / 100 + 0;
const amountOf = (p: OffsetPick) => parseAmount(p.text);

/**
 * Picks a purchase (ADR 0019): each is prefilled with what is left of it in the order picked,
 * the last taking the rest of the refund. So the one that took the rest so far gets only what
 * is left of it, and the new one takes what remains. Other amounts the owner typed stay.
 */
export function pick(
  picks: readonly OffsetPick[],
  purchase: OffsetTransaction,
  remaining: number | null,
  refund: number,
): OffsetPick[] {
  const before = picks.slice(0, -1);
  const last = picks.at(-1);
  const sum = (list: readonly OffsetPick[]) =>
    list.reduce((total, p) => total + (amountOf(p) ?? 0), 0);
  const settled = [...before];
  if (last !== undefined) {
    const rest = Math.max(0, refund - sum(before));
    const amount = last.remaining === null ? rest : Math.min(last.remaining, rest);
    settled.push({ ...last, text: formatAmountInput(ore(amount)) });
  }
  const rest = ore(Math.max(0, refund - sum(settled)));
  return [...settled, { purchase, remaining, text: formatAmountInput(rest) }];
}

/** Unpicks a purchase; its amount is not divided among the others, so the sum must match again. */
export function unpick(picks: readonly OffsetPick[], purchaseId: number): OffsetPick[] {
  return picks.filter((p) => p.purchase.id !== purchaseId);
}

/** Saving needs offset amounts that add up to exactly the refund, each above 0 and within its purchase. */
export function offsetStatus(picks: readonly OffsetPick[], refund: number): OffsetStatus {
  const amounts = picks.map(amountOf);
  const left = ore(refund - amounts.reduce<number>((total, a) => total + (a ?? 0), 0));
  const over = picks
    .filter((p, i) => p.remaining !== null && (amounts[i] ?? 0) > p.remaining + 0.005)
    .map((p) => p.purchase.id);
  const valid =
    picks.length > 0 &&
    amounts.every((a) => a !== null && a > 0 && ore(a) === a) &&
    over.length === 0 &&
    left === 0;
  return { left, over, valid };
}
