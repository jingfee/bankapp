import { Inject, Injectable, Logger } from '@nestjs/common';
import type { SettlementResponse } from '@bankapp/shared';
import { ReportsService } from '../reports/reports.service';
import { queryTransactions } from '../transactions/query';
import { CLOCK, type Clock } from '../clock';
import { monthOfDay, previousMonth } from '../calendar';
import type { AppDatabase } from '../db/database';
import { DATABASE } from '../db/database.module';
import { NoSuchPastPeriod } from '../domain-errors';
import { balanceSettings } from '../db/schema';
import { roundOre } from '../transactions/owners-part';
import { replaySettlement, type ReplayTransaction, type SettlementReplay } from './replay';

@Injectable()
export class SettlementService {
  constructor(
    @Inject(DATABASE) private readonly db: AppDatabase,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly reports: ReportsService,
  ) {}

  private readonly logger = new Logger(SettlementService.name);

  /** The balance now, its settlement periods and every balance setting, worked out live (ADR 0008). */
  get(): SettlementResponse {
    return this.withReports(this.replay());
  }

  /**
   * Writes the report of the previous calendar month with the current figures, replacing the
   * month's file; run after every scheduled sync (ADR 0020). Nothing is written when that month
   * is not a period, and a failure is logged, never thrown.
   */
  async writePreviousMonthReport(): Promise<void> {
    const month = previousMonth(monthOfDay(this.clock.today()));
    try {
      const period = this.withReports(this.replay()).periods.find((p) => p.month === month);
      if (period) await this.reports.write(period);
    } catch (error) {
      this.logger.error(`Settlement report for ${month} failed: ${String(error)}`);
    }
  }

  /** Writes the report of the past month `month` again, with the current figures. */
  async saveReport(month: string): Promise<SettlementResponse> {
    const replayed = this.replay();
    const period = this.withReports(replayed).periods.find((p) => p.month === month && !p.current);
    if (!period) throw new NoSuchPastPeriod(month);
    await this.reports.write(period);
    return this.withReports(replayed);
  }

  /** Loads the facts and replays them (ADRs 0008, 0020); reads and writes nothing else. */
  private replay(): SettlementReplay {
    const settings = this.db.select().from(balanceSettings).all();
    return replaySettlement({
      settings,
      transactions: settings.length > 0 ? this.replayTransactions(earliestDay(settings)) : [],
      today: this.clock.today(),
    });
  }

  /** Marks which past months have a report on disk. */
  private withReports(replayed: SettlementReplay): SettlementResponse {
    return {
      ...replayed,
      periods: replayed.periods.map((period) => ({
        ...period,
        reportSaved: period.current ? null : this.reports.exists(period.month),
      })),
    };
  }

  /** Today as `YYYY-MM-DD`. */
  today(): string {
    return this.clock.today();
  }

  /** The settlement balance now, or null before the first balance setting. */
  balance(): number | null {
    return this.get().balance;
  }

  /** Records that the balance was `amount` as of `asOf` (today by default); returns the new state. */
  setBalance(amount: number, asOf: string | undefined): SettlementResponse {
    this.db
      .insert(balanceSettings)
      .values({
        amount: roundOre(amount),
        asOf: asOf ?? this.clock.today(),
        createdAt: this.clock.now(),
      })
      .run();
    return this.get();
  }

  /**
   * Every transaction from `from` on, with its share resolved. Transfers other than settlements
   * stay in: which of them move the balance is the replay's rule. Hidden accounts and the days
   * before an account was first connected are left out; pending and uncategorised ones count.
   * A kvittad refund is one per offset amount, each with its purchase's share (ADR 0019).
   */
  private replayTransactions(from: string): ReplayTransaction[] {
    return queryTransactions(this.db, { from, sinceConnected: true, byOffsetAmount: true }).map(
      (row): ReplayTransaction => ({
        id: row.id,
        date: row.date,
        description: row.description,
        amount: row.amount.amount,
        paidBy: row.paidBy,
        status: row.status,
        shareOption: row.share.option,
        sharePercent: row.share.percent,
        kind: row.kind,
        categoryName: row.category?.category.name ?? null,
        subcategoryName: row.category?.subcategory.name ?? null,
        accountName: row.account?.name ?? null,
        icon: row.category?.subcategory.icon ?? null,
        colour: row.category?.category.colour ?? null,
      }),
    );
  }
}

/** The day of the earliest balance setting: nothing before it counts. */
function earliestDay(settings: { asOf: string }[]): string {
  return settings.map((s) => s.asOf).sort()[0]!;
}
