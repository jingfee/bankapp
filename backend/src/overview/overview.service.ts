import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, min, type SQL } from 'drizzle-orm';
import type {
  OverviewCategory,
  OverviewResponse,
  OverviewTotals,
  OverviewTransactionsResponse,
  OverviewView,
  Transaction,
} from '@bankapp/shared';
import { daysInMonth, monthOfDay, shiftMonth } from '../calendar';
import { CLOCK, type Clock } from '../clock';
import type { AppDatabase } from '../db/database';
import { DATABASE } from '../db/database.module';
import { categories, subcategories, transactions } from '../db/schema';
import { roundOre } from '../transactions/owners-part';
import { onVisibleAccount, purchases, queryTransactions, toListed } from '../transactions/query';
import { WELL_KNOWN_SUBCATEGORIES } from '../well-known-subcategories';

/**
 * The ledger filter for `month`, read by offset amount: each offset amount of a kvittad refund
 * counts in its purchase's month, under its subcategory (ADR 0006, 0019); else a transaction in its own.
 */
function countedIn(month: string) {
  return {
    countIn: 'purchase-month',
    from: `${month}-01`,
    before: `${shiftMonth(month, 1)}-01`,
  } as const;
}

/** The transfer subcategory whose net deposits the overview shows as Sparande. */
const SAVINGS_SUBCATEGORY = WELL_KNOWN_SUBCATEGORIES.savings.name;

@Injectable()
export class OverviewService {
  constructor(
    @Inject(DATABASE) private readonly db: AppDatabase,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The current month as `YYYY-MM`, in the owner's timezone. */
  currentMonth(): string {
    return this.clock.today().slice(0, 7);
  }

  /**
   * Income, spending and net of `month` and the month before, with the breakdown by category.
   * Transfers and uncategorised transactions are in no total; pending ones are, by their date.
   * A kvittad refund counts in its purchase's month. In `mine` every amount is weighted by its
   * effective share, a refund's being its purchase's (ADR 0007); in `full` amounts are as stored.
   */
  overview(month: string, view: OverviewView = 'full'): OverviewResponse {
    const current = this.summarise(month, view);
    const previous = this.summarise(shiftMonth(month, -1), view);
    return {
      month,
      firstMonth: this.firstMonth(),
      totals: current.totals,
      previous: previous.totals,
      spendingByDay: { current: current.spendingByDay, previous: previous.spendingByDay },
      savings: {
        subcategoryId: this.savingsSubcategoryId(),
        current: current.savings,
        previous: previous.savings,
      },
      categories: current.categories,
      uncategorised: current.uncategorised,
    };
  }

  private firstMonth(): string | null {
    const { date } = this.db
      .select({ date: min(transactions.date) })
      .from(transactions)
      .where(onVisibleAccount(this.db))
      .get()!;
    return date === null ? null : monthOfDay(date);
  }

  private savingsSubcategoryId(): number | null {
    return (
      this.db
        .select({ id: subcategories.id })
        .from(subcategories)
        .innerJoin(categories, eq(subcategories.categoryId, categories.id))
        .where(and(eq(categories.kind, 'transfer'), eq(subcategories.name, SAVINGS_SUBCATEGORY)))
        .get()?.id ?? null
    );
  }

  /**
   * The transactions of one subcategory in `month`, newest first. A kvittad refund is listed at
   * its offset amount against the subcategory's purchases only.
   */
  listForSubcategory(month: string, subcategoryId: number): OverviewTransactionsResponse {
    return { transactions: this.drillDown(month, eq(subcategories.id, subcategoryId)) };
  }

  /**
   * Every categorised transaction in `month`, newest first: each subcategory's drill-down at once.
   * A refund offset against several purchases is listed once per subcategory, at its offset
   * amounts there.
   */
  listForMonth(month: string): OverviewTransactionsResponse {
    return { transactions: this.drillDown(month, isNotNull(subcategories.id)) };
  }

  /** The rows of `month` that meet `where`, newest first, a refund's offset amounts under one subcategory added up. */
  private drillDown(month: string, where: SQL): Transaction[] {
    const merged = new Map<string, Transaction>();
    const rows = queryTransactions(this.db, {
      ...countedIn(month),
      where,
      orderBy: [
        desc(transactions.date),
        desc(transactions.id),
        asc(purchases.date),
        asc(purchases.id),
      ],
    });
    for (const row of rows.map(toListed)) {
      const key = `${row.id}:${row.category?.subcategory.id}`;
      const seen = merged.get(key);
      merged.set(
        key,
        seen === undefined
          ? row
          : {
              ...seen,
              amount: { ...seen.amount, amount: roundOre(seen.amount.amount + row.amount.amount) },
              ownerPart: roundOre(seen.ownerPart + row.ownerPart),
            },
      );
    }
    return [...merged.values()];
  }

  private summarise(
    month: string,
    view: OverviewView,
  ): Pick<OverviewResponse, 'totals' | 'categories' | 'uncategorised'> & {
    spendingByDay: number[];
    savings: number;
  } {
    const rows = queryTransactions(this.db, countedIn(month));

    const daily: number[] = Array(daysInMonth(month)).fill(0);
    // Ids, as a refund offset against several purchases is a row per offset amount.
    const uncategorised = new Set<number>();
    let deposited = 0;
    const byCategory = new Map<number, OverviewCategory>();
    for (const row of rows) {
      if (row.category === null || row.kind === null) {
        uncategorised.add(row.id);
        continue;
      }
      if (row.kind === 'transfer') {
        // Savings accounts aren't connected, so only the outgoing leg shows: out is a deposit.
        if (row.category.subcategory.name === SAVINGS_SUBCATEGORY) deposited -= row.amount.amount;
        continue;
      }
      // Spending is money out, so expenses are negated; income is counted as it is.
      const amount =
        view === 'mine'
          ? row.ownerPart
          : view === 'partner'
            ? row.amount.amount - row.ownerPart
            : row.amount.amount;
      const value = row.kind === 'expense' ? -amount : amount;
      if (row.kind === 'expense') {
        const day = Number((row.purchaseDate ?? row.date).slice(8, 10));
        daily[day - 1]! += value;
      }
      let category = byCategory.get(row.category.category.id);
      if (category === undefined) {
        category = {
          id: row.category.category.id,
          name: row.category.category.name,
          kind: row.kind,
          colour: row.category.category.colour,
          icon: row.categoryIcon!,
          total: 0,
          subcategories: [],
        };
        byCategory.set(row.category.category.id, category);
      }
      category.total += value;
      let sub = category.subcategories.find((s) => s.id === row.category!.subcategory.id);
      if (sub === undefined) {
        sub = {
          id: row.category.subcategory.id,
          name: row.category.subcategory.name,
          icon: row.category.subcategory.icon,
          total: 0,
        };
        category.subcategories.push(sub);
      }
      sub.total += value;
    }

    const list = [...byCategory.values()].map((category) => ({
      ...category,
      total: roundOre(category.total),
      subcategories: category.subcategories
        .map((sub) => ({ ...sub, total: roundOre(sub.total) }))
        .sort((a, b) => b.total - a.total),
    }));
    list.sort((a, b) => b.total - a.total);

    const sum = (kind: 'income' | 'expense') =>
      roundOre(list.filter((c) => c.kind === kind).reduce((total, c) => total + c.total, 0));
    const totals: OverviewTotals = {
      income: sum('income'),
      spending: sum('expense'),
      net: 0,
    };
    totals.net = roundOre(totals.income - totals.spending);
    let running = 0;
    const spendingByDay = daily.map((value) => roundOre((running += value)));
    return {
      totals,
      categories: list,
      uncategorised: uncategorised.size,
      spendingByDay,
      savings: roundOre(deposited),
    };
  }
}
