import { asc, eq, exists, inArray, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db/database';
import { offsetAmounts, transactions } from '../db/schema';

type TransactionRow = typeof transactions.$inferSelect;

/** One offset amount of a refund (ADR 0019): the purchase and how much of the refund it takes. */
export interface OffsetPart {
  purchase: TransactionRow;
  /** Positive, like the refund. */
  amount: number;
}

/** The offset amounts of each of these refunds, by refund id, oldest purchase first. */
export function loadOffsetParts(
  db: Pick<AppDatabase, 'select'>,
  refundIds: readonly number[],
): Map<number, OffsetPart[]> {
  const parts = new Map<number, OffsetPart[]>();
  if (refundIds.length === 0) return parts;
  const rows = db
    .select({
      refundId: offsetAmounts.refundId,
      amount: offsetAmounts.amount,
      purchase: transactions,
    })
    .from(offsetAmounts)
    .innerJoin(transactions, eq(offsetAmounts.purchaseId, transactions.id))
    .where(inArray(offsetAmounts.refundId, [...new Set(refundIds)]))
    .orderBy(asc(transactions.date), asc(transactions.id))
    .all();
  for (const { refundId, amount, purchase } of rows) {
    const list = parts.get(refundId) ?? [];
    list.push({ purchase, amount });
    parts.set(refundId, list);
  }
  return parts;
}

/** True for a transaction that is a refund offset against at least one purchase. */
export function isOffsetRefund(db: Pick<AppDatabase, 'select'>): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(offsetAmounts)
      .where(eq(offsetAmounts.refundId, transactions.id)),
  );
}

/** True for a purchase that has at least one refund offset against it. */
export function hasRefunds(db: Pick<AppDatabase, 'select'>): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(offsetAmounts)
      .where(eq(offsetAmounts.purchaseId, transactions.id)),
  );
}
