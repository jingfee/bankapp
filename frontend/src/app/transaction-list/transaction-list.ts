import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  CATEGORY_PALETTE,
  type CategoryColour,
  type PartyNames,
  type Transaction,
} from '@bankapp/shared';
import { TransactionCategoryBadge } from '../category-icon/transaction-category-badge';
import { DateHeadingPipe } from '../formatting/date-heading.pipe';
import { MoneyPipe } from '../formatting/money.pipe';
import { ShortDatePipe } from '../formatting/short-date.pipe';
import { Names, possessive } from '../names';
import { accountLabel, shareLabels } from '../share-display';

const money = new MoneyPipe();

interface DayGroup {
  /** Null for the one card of a list ordered by amount, whose rows show their own date. */
  date: string | null;
  transactions: Transaction[];
  /** The day's total, or null when the day mixes currencies. */
  sum: { amount: number; currency: string } | null;
}

/**
 * Transactions, newest first, in one card per day; each links to its own page. Ordered by amount
 * instead, they share one card and each row shows its date.
 */
@Component({
  selector: 'app-transaction-list',
  imports: [RouterLink, DateHeadingPipe, MoneyPipe, ShortDatePipe, TransactionCategoryBadge],
  host: { class: 'stagger flex flex-col gap-4' },
  template: `
    @for (group of groups(); track group.date ?? '') {
      <section
        [attr.data-date]="group.date"
        class="card overflow-hidden p-1 sm:p-2"
        [class.bg-surface-2]="compact()"
      >
        @if (group.date !== null) {
          <h2
            class="flex items-baseline justify-between gap-3 px-2 pt-2 pb-1 text-xs font-medium tracking-wide text-muted uppercase sm:px-3"
          >
            <span>{{ group.date | dateHeading }}</span>
            @if (group.sum; as sum) {
              <span data-day-sum class="amount text-sm tracking-normal normal-case">{{
                sum.amount | money: sum.currency
              }}</span>
            }
          </h2>
        }
        <ul>
          @for (transaction of group.transactions; track transaction.id) {
            @let pending = transaction.status === 'pending';
            <li data-transaction>
              <a
                [routerLink]="['/transaktioner', transaction.id]"
                class="tx-row flex items-start gap-3 rounded-xl px-2 py-2.5 sm:px-3"
              >
                <app-transaction-category-badge
                  class="mt-0.5 shrink-0"
                  [category]="transaction.category"
                  [several]="several(transaction)"
                  [pending]="pending"
                  [size]="36"
                />
                <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span class="flex items-baseline gap-3">
                    <span data-description class="min-w-0 flex-1 truncate font-medium">{{
                      transaction.description
                    }}</span>
                    <span
                      data-amount
                      class="amount shrink-0"
                      [class.text-positive]="transaction.amount.amount > 0 && !pending"
                      [class.text-pending]="pending"
                      >{{ transaction.amount.amount | money: transaction.amount.currency }}</span
                    >
                  </span>
                  <span class="flex flex-col gap-0.5 text-sm sm:flex-row sm:items-center sm:gap-2">
                    @if (transaction.category; as c) {
                      <span
                        data-subcategory
                        class="sm:shrink-0"
                        [style.color]="tint(c.category.colour)"
                        >{{ c.subcategory.name }}</span
                      >
                    } @else if (several(transaction)) {
                      <span data-subcategory class="pill pill-neutral sm:shrink-0"
                        >Flera kategorier</span
                      >
                    } @else {
                      <span data-subcategory class="text-muted italic sm:shrink-0"
                        >Okategoriserad</span
                      >
                    }
                    <span
                      class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-muted sm:flex-1 sm:flex-nowrap"
                    >
                      @if (group.date === null) {
                        <span data-row-date class="text-muted sm:shrink-0">{{
                          transaction.date | shortDate
                        }}</span>
                      }
                      <span
                        data-account
                        class="max-w-full min-w-0 truncate sm:order-last sm:ml-auto"
                        >{{ accountLabel(transaction) }}</span
                      >
                      <span data-pills class="flex shrink-0 flex-nowrap gap-1.5">
                        @if (badge(transaction); as label) {
                          <span data-share-badge class="pill pill-neutral">{{ label }}</span>
                        }
                        @if (transaction.category && !transaction.category.confirmed) {
                          <span data-guess-pill class="pill pill-guess">Gissad</span>
                        }
                        @if (several(transaction)) {
                          <span data-offset-count class="pill pill-neutral"
                            >Kvittad mot {{ transaction.offsetCount }} köp</span
                          >
                        }
                        @if (pending) {
                          <span data-pending-pill class="pill pill-pending">Reserverad</span>
                        }
                      </span>
                    </span>
                  </span>
                  @if (showPartOf(); as who) {
                    @if (badge(transaction)) {
                      <span data-part class="text-sm text-muted tabular-nums"
                        >{{ partOfLabel() }} del {{ part(transaction, who) }}</span
                      >
                    }
                  }
                </span>
              </a>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class TransactionList {
  readonly transactions = input.required<Transaction[]>();
  /** For a list nested inside another card: its day cards sit on a lighter surface, not a second card. */
  readonly compact = input(false);

  /**
   * A refund offset against several purchases, as a whole: it has their categories rather than
   * one of its own (ADR 0019). In a drill-down it is one offset amount, with its purchase's.
   */
  protected several(transaction: Transaction): boolean {
    return transaction.offsetCount > 1 && transaction.category === null;
  }
  /**
   * Adds *din del* (`owner`, Min andel) or *partnerns del* (`partner`, Partnerns andel) under the
   * real amount of shared transactions.
   */
  readonly showPartOf = input<keyof PartyNames | null>(null);
  /**
   * `date`: newest first, one card per day. `amount`: largest first by the amount that counts, the
   * part of {@link showPartOf} or else the real amount, refunds by their size too; newest first
   * when equal.
   */
  readonly order = input<'date' | 'amount'>('date');

  private readonly names = inject(Names).names;
  private readonly labels = computed(() => shareLabels(this.names()));
  /** _din_ or _partnerns_, or the name in the genitive. */
  protected readonly partOfLabel = computed(() => {
    const who = this.showPartOf();
    return who === null ? '' : possessive(this.names(), who, { midSentence: true });
  });

  protected badge(transaction: Transaction): string | null {
    const option = transaction.share.option;
    return option === 'me' ? null : this.labels()[option];
  }

  protected tint(colour: CategoryColour): string {
    return CATEGORY_PALETTE[colour].tint;
  }

  protected accountLabel(transaction: Transaction): string {
    return accountLabel(transaction, this.names());
  }

  /** The owner's or the partner's part of the real amount, to the öre. */
  protected part(transaction: Transaction, who: keyof PartyNames): string {
    return money.transform(partOf(transaction, who), transaction.amount.currency);
  }

  /** The transactions, already newest first, split into one group per day, or in one by amount. */
  protected readonly groups = computed<DayGroup[]>(() => {
    if (this.order() === 'amount') {
      const who = this.showPartOf();
      const size = (t: Transaction) => Math.abs(who === null ? t.amount.amount : partOf(t, who));
      // A stable sort, so equal amounts keep their newest-first order.
      const transactions = [...this.transactions()].sort((a, b) => size(b) - size(a));
      return transactions.length === 0 ? [] : [{ date: null, transactions, sum: null }];
    }
    const groups: DayGroup[] = [];
    for (const transaction of this.transactions()) {
      const last = groups.at(-1);
      if (last?.date === transaction.date) last.transactions.push(transaction);
      else groups.push({ date: transaction.date, transactions: [transaction], sum: null });
    }
    for (const group of groups) {
      const currency = group.transactions[0].amount.currency;
      if (group.transactions.every((t) => t.amount.currency === currency)) {
        const cents = group.transactions.reduce(
          (sum, t) => sum + Math.round(t.amount.amount * 100),
          0,
        );
        group.sum = { amount: cents / 100, currency };
      }
    }
    return groups;
  });
}

function partOf(transaction: Transaction, who: keyof PartyNames): number {
  return who === 'owner'
    ? transaction.ownerPart
    : transaction.amount.amount - transaction.ownerPart;
}
