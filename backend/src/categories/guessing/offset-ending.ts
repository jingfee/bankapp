import { Injectable } from '@nestjs/common';
import { count, inArray } from 'drizzle-orm';
import type { AppDatabase } from '../../db/database';
import { offsetAmounts, transactions } from '../../db/schema';
import { CategoryGuesser } from './category-guesser';

type Database = Pick<AppDatabase, 'select' | 'update' | 'delete' | 'run'>;

/**
 * Ends offsets (ADR 0019). An offset ends whole: removing it, or losing one purchase because it
 * is deleted, removes every offset amount of the refund. A refund that offset one purchase keeps
 * that purchase's category, as confirmed; one that offset several has no category of its own,
 * so it is guessed again like a new transaction and, being unconfirmed, comes up in review.
 * Either way it counts in its own month with its own share again.
 */
@Injectable()
export class OffsetEnding {
  constructor(private readonly guesser: CategoryGuesser) {}

  /** Ends the offsets of these refunds; a refund that is not offset is left as it is. */
  end(db: Database, refundIds: readonly number[]): void {
    if (refundIds.length === 0) return;
    const several = db
      .select({ refundId: offsetAmounts.refundId, n: count() })
      .from(offsetAmounts)
      .where(inArray(offsetAmounts.refundId, [...refundIds]))
      .groupBy(offsetAmounts.refundId)
      .all()
      .filter(({ n }) => n > 1)
      .map(({ refundId }) => refundId);
    db.delete(offsetAmounts)
      .where(inArray(offsetAmounts.refundId, [...refundIds]))
      .run();
    if (several.length === 0) return;
    db.update(transactions)
      .set({ subcategoryId: null, categoryConfirmed: false, categoryConfirmedAt: null })
      .where(inArray(transactions.id, several))
      .run();
    this.guesser.guess(db, several);
  }

  /** Ends the whole offset of every refund offset against any of these purchases, before they are deleted. */
  endForPurchases(db: Database, purchaseIds: readonly number[]): void {
    if (purchaseIds.length === 0) return;
    const refundIds = db
      .select({ id: offsetAmounts.refundId })
      .from(offsetAmounts)
      .where(inArray(offsetAmounts.purchaseId, [...purchaseIds]))
      .all()
      .map((row) => row.id);
    this.end(db, [...new Set(refundIds)]);
  }
}
