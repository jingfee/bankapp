import { Inject, Injectable } from '@nestjs/common';
import type { TransactionCategoryResponse } from '@bankapp/shared';
import { and, eq, ne, not, sql } from 'drizzle-orm';
import { CLOCK, type Clock } from '../../clock';
import type { AppDatabase } from '../../db/database';
import { DATABASE } from '../../db/database.module';
import { subcategories, transactions } from '../../db/schema';
import { FollowsPurchase, NoSuchTransaction, UnknownSubcategory } from '../../domain-errors';
import { isOffsetRefund } from '../../transactions/offset-amounts';
import { categoryOf } from '../../transactions/query';
import { normaliseDescription } from './normalise-description';

type Database = Pick<AppDatabase, 'select' | 'update' | 'run'>;

/**
 * Makes every refund carry its purchase's subcategory (ADR 0006): confirmed once the purchase
 * has one, and left for review while the purchase has none. A refund offset against several
 * purchases has no subcategory of its own; each offset amount takes its purchase's (ADR 0019).
 */
function refreshRefundCategories(db: Pick<AppDatabase, 'run'>): void {
  const purchasesOf = sql`FROM offset_amounts o JOIN transactions p ON p.id = o.purchase_id WHERE o.refund_id = transactions.id`;
  const subcategory = sql`(SELECT CASE WHEN count(*) = 1 THEN max(p.subcategory_id) END ${purchasesOf})`;
  const confirmed = sql`(SELECT CASE WHEN count(*) = 1 THEN max(p.subcategory_id) IS NOT NULL ELSE 1 END ${purchasesOf})`;
  db.run(sql`
    UPDATE transactions SET subcategory_id = ${subcategory}, category_confirmed = ${confirmed}
    WHERE id IN (SELECT refund_id FROM offset_amounts)
      AND (subcategory_id IS NOT ${subcategory} OR category_confirmed <> ${confirmed})
  `);
}

/**
 * The only way a transaction's subcategory is written: the owner choosing one, the guesser,
 * Replace and manual transactions all come through here. Each write also brings the offset
 * refunds along (ADR 0006), so no caller has to remember to.
 */
@Injectable()
export class Categorising {
  constructor(
    @Inject(DATABASE) private readonly db: AppDatabase,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * Assigns the owner's chosen subcategory to a transaction as confirmed, or makes it
   * uncategorised for good when `subcategoryId` is null. Returns the category it now has and,
   * when a category was chosen, how many other transactions with the same normalised description
   * were guessed anew to match (ADR 0004). Confirmed transactions are never touched.
   */
  set(id: number, subcategoryId: number | null): TransactionCategoryResponse {
    if (subcategoryId !== null && !this.subcategoryExists(this.db, subcategoryId)) {
      throw new UnknownSubcategory();
    }
    return this.db.transaction((tx) => {
      const current = tx
        .select({ offset: sql<boolean>`${isOffsetRefund(tx)}`.mapWith(Boolean) })
        .from(transactions)
        .where(eq(transactions.id, id))
        .get();
      if (current === undefined) throw new NoSuchTransaction();
      // A kvittad refund follows its purchases; the owner changes the purchase instead.
      if (current.offset) throw new FollowsPurchase();
      const before = this.categoryState(tx);
      this.confirm(tx, id, subcategoryId);
      const updatedSimilar = subcategoryId === null ? 0 : this.spread(tx, id, subcategoryId);
      const others = [...this.categoryState(tx)]
        .filter(([other, state]) => other !== id && before.get(other) !== state)
        .map(([other]) => ({ id: other, category: categoryOf(tx, other) }));
      return { category: categoryOf(tx, id), updatedSimilar, others };
    });
  }

  /** What each transaction's category is made of, to tell which ones a change touched. */
  private categoryState(db: Pick<AppDatabase, 'select'>): Map<number, string> {
    return new Map(
      db
        .select({
          id: transactions.id,
          subcategoryId: transactions.subcategoryId,
          confirmed: transactions.categoryConfirmed,
        })
        .from(transactions)
        .all()
        .map((row) => [row.id, `${row.subcategoryId}/${row.confirmed}`]),
    );
  }

  /** Confirms the subcategory (or none) of a transaction as the owner's decision. */
  confirm(db: Database, id: number, subcategoryId: number | null): void {
    db.update(transactions)
      // Removing is the owner's decision too, so the app does not guess the transaction again.
      .set({ subcategoryId, categoryConfirmed: true, categoryConfirmedAt: this.clock.now() })
      .where(eq(transactions.id, id))
      .run();
    this.followPurchases(db);
  }

  /** Stores guessed subcategories, which the owner has yet to confirm. */
  guess(db: Database, guesses: readonly { id: number; subcategoryId: number }[]): void {
    for (const { id, subcategoryId } of guesses) {
      db.update(transactions)
        .set({ subcategoryId, categoryConfirmed: false })
        .where(eq(transactions.id, id))
        .run();
    }
    this.followPurchases(db);
  }

  /** Makes the refunds follow their purchases, after a link or a purchase has changed. */
  followPurchases(db: Pick<AppDatabase, 'run'>): void {
    refreshRefundCategories(db);
  }

  /** Whether a subcategory with this id exists. */
  subcategoryExists(db: Pick<AppDatabase, 'select'>, id: number): boolean {
    return (
      db
        .select({ id: subcategories.id })
        .from(subcategories)
        .where(eq(subcategories.id, id))
        .get() !== undefined
    );
  }

  /**
   * Guesses anew the unconfirmed transactions that share the description of `id`, which has
   * just been confirmed as `subcategoryId`: which is what the guesser's history layer answers for this description from now on.
   * Returns how many changed subcategory.
   */
  private spread(tx: Database, id: number, subcategoryId: number): number {
    const row = tx
      .select({ description: transactions.description })
      .from(transactions)
      .where(eq(transactions.id, id))
      .get()!;
    const target = normaliseDescription(row.description);
    const similar = tx
      .select({
        id: transactions.id,
        description: transactions.description,
        subcategoryId: transactions.subcategoryId,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.categoryConfirmed, false),
          ne(transactions.id, id),
          not(isOffsetRefund(tx)),
        ),
      )
      .all()
      .filter((candidate) => normaliseDescription(candidate.description) === target);
    this.guess(
      tx,
      similar.map((candidate) => ({ id: candidate.id, subcategoryId })),
    );
    return similar.filter((candidate) => candidate.subcategoryId !== subcategoryId).length;
  }
}
