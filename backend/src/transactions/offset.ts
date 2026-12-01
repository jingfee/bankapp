import { Inject, Injectable } from '@nestjs/common';
import type {
  OffsetAmountRequest,
  OffsetCandidate,
  OffsetCandidatesResponse,
} from '@bankapp/shared';
import { and, desc, eq, gte, inArray, lt, lte, ne, not, sql, type SQL } from 'drizzle-orm';
import { Categorising } from '../categories/guessing/categorising';
import { OffsetEnding } from '../categories/guessing/offset-ending';
import { DAY_MS } from '../calendar';
import { CLOCK, type Clock } from '../clock';
import type { AppDatabase } from '../db/database';
import { DATABASE } from '../db/database.module';
import { offsetAmounts, transactions } from '../db/schema';
import {
  InvalidInput,
  NoSuchPurchase,
  NoSuchTransaction,
  NotLinkable,
  OffsetAmountsDoNotAddUp,
  OffsetAmountTooLarge,
} from '../domain-errors';
import { roundOre } from './owners-part';
import { queryTransactions, toListed, type LedgerRow } from './query';

/** How far before a refund its purchases may be to be listed without a search. */
const SUGGESTION_WINDOW_DAYS = 90;
const SUGGESTION_LIMIT = 30;
const SEARCH_LIMIT = 30;
/** Slack for amounts compared in kronor, as they are floats of öre. */
const EPSILON = 0.005;

/** Whole days from `from` to `to` (`YYYY-MM-DD`), negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** How close a purchase's amount must be to the refund's to be its likely purchase. */
function matchTolerance(amount: number): number {
  return Math.max(2, Math.abs(amount) * 0.02);
}

type Row = typeof transactions.$inferSelect;

/**
 * The rule for linking, defined once. A refund is a booked money-in transaction; a purchase it
 * can be offset against is a booked, same-currency money-out transaction. `link` and
 * `candidates` both use it.
 */
function canBeRefund(refund: Row): boolean {
  return refund.amount > 0 && refund.status === 'booked';
}

function linkablePurchase(refund: Row): SQL {
  return and(
    lt(transactions.amount, 0),
    eq(transactions.status, 'booked'),
    eq(transactions.currency, refund.currency),
    ne(transactions.id, refund.id),
  )!;
}

/** What other refunds than `refundId` offset against the purchase in the outer query, in kronor. */
function offsetByOthers(refundId: number): SQL<number> {
  return sql<number>`coalesce((SELECT sum(o.amount) FROM offset_amounts o WHERE o.purchase_id = ${transactions.id} AND o.refund_id <> ${refundId}), 0)`;
}

/** Offsetting (kvittning) a refund against the purchases it pays back (ADR 0006, 0019). */
@Injectable()
export class Offset {
  constructor(
    @Inject(DATABASE) private readonly db: AppDatabase,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly categorising: Categorising,
    private readonly ending: OffsetEnding,
  ) {}

  /**
   * Divides a money-in transaction into offset amounts, one per purchase, replacing those it
   * has; with none, the offset ends (`OffsetEnding`). The amounts must add up to exactly the
   * refund's amount, and each is at most what other refunds have left of its purchase, or the
   * amount it already has. Each offset amount takes its purchase's subcategory as confirmed.
   */
  link(id: number, parts: readonly OffsetAmountRequest[]): void {
    this.db.transaction((tx) => {
      const refund = tx.select().from(transactions).where(eq(transactions.id, id)).get();
      if (refund === undefined) throw new NoSuchTransaction();
      if (parts.length === 0) {
        this.ending.end(tx, [id]);
        return;
      }
      if (new Set(parts.map((part) => part.purchaseId)).size !== parts.length) {
        throw new InvalidInput('Each purchase can be offset against only once');
      }
      const purchaseIds = parts.map((part) => part.purchaseId);
      const found = tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(inArray(transactions.id, purchaseIds))
        .all();
      if (found.length !== parts.length) throw new NoSuchPurchase();
      const linkable = tx
        .select({ id: transactions.id, amount: transactions.amount, byOthers: offsetByOthers(id) })
        .from(transactions)
        .where(and(inArray(transactions.id, purchaseIds), linkablePurchase(refund)))
        .all();
      if (!canBeRefund(refund) || linkable.length !== parts.length) throw new NotLinkable();

      const total = parts.reduce((sum, part) => sum + part.amount, 0);
      if (Math.abs(total - refund.amount) > EPSILON) throw new OffsetAmountsDoNotAddUp();
      const current = new Map(
        tx
          .select({ purchaseId: offsetAmounts.purchaseId, amount: offsetAmounts.amount })
          .from(offsetAmounts)
          .where(eq(offsetAmounts.refundId, id))
          .all()
          .map((row) => [row.purchaseId, row.amount]),
      );
      const purchases = new Map(linkable.map((row) => [row.id, row]));
      for (const part of parts) {
        const purchase = purchases.get(part.purchaseId)!;
        // An amount it already has is kept, even if Replace left the purchase a little smaller.
        const allowed = Math.max(
          -purchase.amount - purchase.byOthers,
          current.get(part.purchaseId) ?? 0,
        );
        if (part.amount > allowed + EPSILON) throw new OffsetAmountTooLarge();
      }

      tx.delete(offsetAmounts).where(eq(offsetAmounts.refundId, id)).run();
      tx.insert(offsetAmounts)
        .values(
          parts.map((part) => ({
            refundId: id,
            purchaseId: part.purchaseId,
            amount: roundOre(part.amount),
          })),
        )
        .run();
      tx.update(transactions)
        .set({ categoryConfirmedAt: this.clock.now() })
        .where(eq(transactions.id, id))
        .run();
      this.categorising.followPurchases(tx);
    });
  }

  /** Purchases a money-in transaction could be offset against; see `OffsetCandidatesResponse`. */
  candidates(id: number, search?: string): OffsetCandidatesResponse {
    const refund = this.db.select().from(transactions).where(eq(transactions.id, id)).get();
    if (refund === undefined) throw new NoSuchTransaction();
    if (!canBeRefund(refund)) return { transactions: [] };

    const current = new Map(
      this.db
        .select({ purchaseId: offsetAmounts.purchaseId, amount: offsetAmounts.amount })
        .from(offsetAmounts)
        .where(eq(offsetAmounts.refundId, id))
        .all()
        .map((row) => [row.purchaseId, row.amount]),
    );
    const byDate = [desc(transactions.date), desc(transactions.id)];
    const linked =
      current.size === 0
        ? []
        : queryTransactions(this.db, {
            where: inArray(transactions.id, [...current.keys()]),
            orderBy: byDate,
          });
    const others = and(
      linkablePurchase(refund),
      current.size === 0 ? undefined : not(inArray(transactions.id, [...current.keys()])),
      // Something left to offset.
      sql`-${transactions.amount} - ${offsetByOthers(id)} > ${EPSILON}`,
    );

    const text = search?.trim() ?? '';
    let rest: LedgerRow[];
    if (text !== '') {
      const escaped = text.replace(/[\\%_]/g, (c) => `\\${c}`);
      rest = queryTransactions(this.db, {
        where: and(others, sql`${transactions.description} LIKE ${`%${escaped}%`} ESCAPE '\\'`),
        orderBy: byDate,
        limit: SEARCH_LIMIT,
      });
    } else {
      const earliest = new Date(Date.parse(refund.date) - SUGGESTION_WINDOW_DAYS * DAY_MS)
        .toISOString()
        .slice(0, 10);
      const gap = (row: LedgerRow) => Math.abs(-row.amount.amount - refund.amount);
      const matches = (row: LedgerRow) => gap(row) <= matchTolerance(refund.amount) + 1e-9;
      rest = queryTransactions(this.db, {
        where: and(others, gte(transactions.date, earliest), lte(transactions.date, refund.date)),
        orderBy: byDate,
      })
        // Already closest in date first; one that matches the refund's amount goes on top.
        .sort(
          (a, b) => Number(matches(b)) - Number(matches(a)) || (matches(a) ? gap(a) - gap(b) : 0),
        )
        .slice(0, SUGGESTION_LIMIT);
    }

    const rows = [...linked, ...rest];
    const byOthers = new Map(
      rows.length === 0
        ? []
        : this.db
            .select({ id: transactions.id, sum: offsetByOthers(id) })
            .from(transactions)
            .where(
              inArray(
                transactions.id,
                rows.map((row) => row.id),
              ),
            )
            .all()
            .map((row) => [row.id, row.sum]),
    );
    return {
      transactions: rows.map((row): OffsetCandidate => ({
        ...toListed(row),
        remaining: roundOre(
          Math.max(-row.amount.amount - (byOthers.get(row.id) ?? 0), current.get(row.id) ?? 0, 0),
        ),
      })),
    };
  }
}
