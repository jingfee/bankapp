import { ShortDatePipe } from '../../formatting/short-date.pipe';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { CATEGORY_PALETTE, type SavingsResponse } from '@bankapp/shared';
import { SavingsAccountSheets } from '../../manual-savings/savings-account-sheets';
import { APP_LOCALE } from '../../formatting/locale';
import { growthTone, signedMoney, signedPercent } from '../../formatting/growth';
import { MoneyPipe } from '../../formatting/money.pipe';
import { SavingsStore } from '../../stores/savings.store';
import {
  ChartCard,
  type ChartColumn,
  type ChartLegendItem,
  type ChartTip,
} from '../../chart-card/chart-card';
import { monthTicks } from '../../chart-card/month-ticks';
import { Callout } from '../../callout/callout';
import { ReadFailed } from '../../offline/not-saved';
import { Icon } from '../../icon/icon';
import { Disclosure } from '../../disclosure/disclosure';
import { Empty } from '../../empty/empty';
import { OfflineDisabled } from '../../offline/offline-disabled';
import { Page } from '../../page/page';
import { Skeleton } from '../../skeleton/skeleton';

/** The chart's drawing area, in the SVG's own units. */
const CHART_WIDTH = 300;
const CHART_HEIGHT = 120;

/** One colour per account, in the order of the account list; all read on the dark background. */
const SERIES_COLOURS = [
  CATEGORY_PALETTE.violet.colour,
  CATEGORY_PALETTE.sky.colour,
  CATEGORY_PALETTE.emerald.colour,
  CATEGORY_PALETTE.amber.colour,
  CATEGORY_PALETTE.pink.colour,
  CATEGORY_PALETTE.teal.colour,
  CATEGORY_PALETTE.orange.colour,
  CATEGORY_PALETTE.indigo.colour,
];

const money = new MoneyPipe();
const KR = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 0 });
const MONTH_LONG = new Intl.DateTimeFormat(APP_LOCALE, { month: 'long', year: 'numeric' });
const MONTH_NAME = new Intl.DateTimeFormat(APP_LOCALE, { month: 'long' });

type Range = 'year' | 'all';

const monthDate = (month: string) => {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return new Date(year, number - 1, 1);
};

interface Layer {
  key: string;
  name: string;
  colour: string;
  /** The polygon's `x,y` pairs. */
  points: string;
}

interface Chart {
  layers: Layer[];
  /** The net deposits line; empty when no shown month has net deposits. */
  deposits: string;
  months: string[];
  /** Each month's top of the stack and net deposits, as a percentage from the top. */
  tops: number[];
  depositTops: (number | null)[];
  yTicks: { label: string; pct: number }[];
  xTicks: { label: string; pct: number }[];
}

/** Sparande: the savings accounts, connected and manual, and how they change over time. */
@Component({
  selector: 'app-sparande-page',
  imports: [
    ReadFailed,
    ChartCard,
    ShortDatePipe,
    Page,
    SavingsAccountSheets,
    OfflineDisabled,
    MoneyPipe,
    NgTemplateOutlet,
    Callout,
    Disclosure,
    Empty,
    Icon,
    Skeleton,
  ],
  template: `
    <app-page title="Sparande" [fetchedAt]="fetchedAt()">
      @if (failed()) {
        <app-read-failed>Sparandet kunde inte hämtas. Försök igen senare.</app-read-failed>
      } @else if (!data()) {
        <div aria-busy="true" class="flex flex-col gap-4">
          <app-skeleton shape="tiles" [count]="3" />
          <app-skeleton shape="card" />
        </div>
      }

      @for (reminder of data()?.reminders ?? []; track reminder.key) {
        <app-callout data-reminder variant="warning">
          {{ reminder.name }} är inte uppdaterat i {{ monthName(reminder.month) }}
        </app-callout>
      }

      @if (data(); as d) {
        <section
          data-totals
          class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3"
        >
          <div class="stat-tile">
            <span class="eyebrow">Saldo</span>
            <span data-total-balance class="amount text-[17px] break-words sm:text-[21px]">{{
              d.totals.balance | money
            }}</span>
          </div>
          @if (d.totals.growth !== null) {
            <div class="stat-tile">
              <span class="eyebrow">Utveckling</span>
              <span
                data-total-growth
                class="amount text-[17px] break-words sm:text-[21px]"
                [class]="tone(d.totals.growth)"
              >
                {{ approx(d.totals.approximate) }}{{ signed(d.totals.growth) }}
              </span>
              <span data-total-growth-note class="text-xs leading-snug text-muted">{{
                growthNote()
              }}</span>
            </div>
          }
        </section>

        @if (d.months.length > 0) {
          <app-chart-card
            data-chart-section
            title="Saldo över tid"
            [yTicks]="chart()?.yTicks ?? []"
            [xTicks]="chart()?.xTicks ?? []"
            [columns]="columns()"
            [tip]="tip()"
            [legend]="legend()"
            [summary]="chosenKeys().size === 0 ? 'Välj minst ett konto att visa.' : null"
            (hovered)="hovered.set($event)"
          >
            <ng-container chart-controls>
              <div
                data-account-chips
                class="flex w-full flex-wrap gap-1.5"
                role="group"
                aria-label="Konton i diagrammet"
              >
                <button
                  type="button"
                  class="chip h-auto min-h-8 py-1 text-[13px]"
                  data-chip-all
                  [attr.aria-pressed]="allChosen()"
                  (click)="toggleAll()"
                >
                  Alla
                </button>
                @for (account of d.accounts; track account.key) {
                  <button
                    type="button"
                    class="chip h-auto min-h-8 max-w-full rounded-2xl py-1 text-left text-[13px] leading-tight"
                    [attr.data-chip]="account.key"
                    [attr.aria-pressed]="chosenKeys().has(account.key)"
                    (click)="toggle(account.key)"
                  >
                    <i
                      class="size-2.5 shrink-0 rounded-full border-2"
                      [style.border-color]="colourOf(account.key)"
                      [style.background-color]="
                        chosenKeys().has(account.key) ? colourOf(account.key) : 'transparent'
                      "
                    ></i>
                    <span class="min-w-0 break-words">{{ label(account) }}</span>
                  </button>
                }
              </div>
              <div class="segmented" role="group" aria-label="Period">
                <button
                  type="button"
                  data-range="year"
                  [attr.aria-pressed]="range() === 'year'"
                  (click)="range.set('year')"
                >
                  1 år
                </button>
                <button
                  type="button"
                  data-range="all"
                  [attr.aria-pressed]="range() === 'all'"
                  (click)="range.set('all')"
                >
                  Allt
                </button>
              </div>
            </ng-container>
            @if (chart(); as c) {
              <svg
                viewBox="0 0 300 120"
                class="absolute inset-0 size-full overflow-visible"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                @for (layer of c.layers; track layer.key) {
                  <polygon
                    [attr.data-area]="layer.key"
                    [attr.points]="layer.points"
                    [attr.fill]="layer.colour"
                    fill-opacity="0.55"
                    [attr.stroke]="layer.colour"
                    stroke-width="1.5"
                    vector-effect="non-scaling-stroke"
                  />
                }
                @if (c.deposits) {
                  <polyline
                    data-line="deposits"
                    [attr.points]="c.deposits"
                    fill="none"
                    stroke="var(--color-ink)"
                    stroke-width="2.5"
                    stroke-dasharray="5 4"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    vector-effect="non-scaling-stroke"
                  />
                }
              </svg>
            }
          </app-chart-card>
        }

        <section data-accounts class="card flex flex-col overflow-hidden">
          <div class="flex items-center justify-between gap-3 p-4 sm:p-5">
            <h2 class="card-title min-w-0">Konton</h2>
            <button
              type="button"
              data-open-add-account
              appOfflineDisabled
              class="btn btn-sm btn-secondary h-auto min-h-9 shrink-0 py-2 leading-tight"
              (click)="sheets().openAdd()"
            >
              <app-icon name="plus" [size]="16" />
              Lägg till sparkonto
            </button>
          </div>
          @if (open().length === 0) {
            <app-empty
              class="px-4 pb-4 sm:px-5 sm:pb-5"
              icon="piggy-bank"
              text="Inga sparkonton ännu. Markera ett konto som sparkonto på Banker, eller lägg till ett sparkonto."
            />
          }
          <ul class="flex flex-col divide-y divide-line border-t border-line">
            @for (account of open(); track account.key) {
              <li
                data-account-row
                [attr.data-key]="account.key"
                class="relative flex flex-col gap-1 px-4 py-3 sm:px-5"
              >
                <ng-container
                  *ngTemplateOutlet="row; context: { $implicit: account }"
                ></ng-container>
              </li>
            }
          </ul>
          @if (closed().length > 0) {
            <app-disclosure
              data-closed-accounts
              class="border-t border-line px-4 py-2 sm:px-5"
              label="Avslutade konton"
              [count]="closed().length"
            >
              <ul class="-mx-4 flex flex-col divide-y divide-line border-t border-line sm:-mx-5">
                @for (account of closed(); track account.key) {
                  <li
                    data-account-row
                    [attr.data-key]="account.key"
                    class="relative flex flex-col gap-1 px-4 py-3 sm:px-5"
                  >
                    <ng-container
                      *ngTemplateOutlet="row; context: { $implicit: account }"
                    ></ng-container>
                  </li>
                }
              </ul>
            </app-disclosure>
          }
        </section>
      }
    </app-page>

    <app-savings-account-sheets />

    <ng-template #row let-account>
      @if (account.manualId !== null) {
        <button
          type="button"
          data-account-open
          class="absolute inset-0 cursor-pointer transition-colors duration-150 hover:bg-surface-2"
          [attr.aria-label]="'Visa historik för ' + label(account)"
          (click)="sheets().openHistory(account.manualId)"
        ></button>
      }
      <div class="pointer-events-none relative flex items-baseline justify-between gap-x-3">
        <span class="flex min-w-0 items-baseline gap-2">
          <i
            class="size-2.5 shrink-0 self-center rounded-full"
            [style.background-color]="colourOf(account.key)"
          ></i>
          <span class="font-medium break-words" data-account-name>{{ label(account) }}</span>
        </span>
        <span class="amount shrink-0 text-lg whitespace-nowrap" data-account-balance>{{
          account.balance ?? 0 | money
        }}</span>
      </div>
      <div
        class="pointer-events-none relative flex flex-wrap items-center gap-x-3 gap-y-1 pl-[18px] text-sm text-muted"
      >
        @if (account.growth !== null) {
          <span data-account-growth>
            Utveckling
            <span class="amount" [class]="tone(account.growth)"
              >{{ approx(account.approximate) }}{{ signed(account.growth) }}
              @if (account.growthPercent !== null) {
                ({{ signedPct(account.growthPercent) }})
              }
            </span>
          </span>
        }
        @if (account.closedOn) {
          <span>Avslutat {{ account.closedOn | shortDate }}</span>
        }
        <span data-account-updated [class.text-warning]="reminded(account.key)">
          Senast {{ account.lastUpdated ? (account.lastUpdated | shortDate) : 'aldrig' }}
        </span>
      </div>
      @if (account.manualId !== null && !account.closedOn) {
        <div class="relative pl-[18px]">
          <button
            type="button"
            data-new-entry
            appOfflineDisabled
            class="btn btn-sm btn-secondary"
            (click)="sheets().openEntry(account.manualId)"
          >
            + Ny notering
          </button>
        </div>
      }
    </ng-template>
  `,
})
export class SparandePage {
  protected readonly sheets = viewChild.required(SavingsAccountSheets);
  private readonly read = inject(SavingsStore).savings();
  /** When the device fetched what the page shows; the page says so while offline. */
  protected readonly fetchedAt = computed(() => [this.read.fetchedAt()]);

  protected readonly data = computed<SavingsResponse | null>(() => this.read.value() ?? null);
  protected readonly failed = this.read.failed;
  /** The accounts on the chart; null means all of them. Not stored: the page opens with all. */
  private readonly chosen = signal<ReadonlySet<string> | null>(null);
  protected readonly range = signal<Range>('year');
  protected readonly hovered = signal<number | null>(null);

  protected readonly open = computed(() =>
    (this.data()?.accounts ?? []).filter((account) => account.closedOn === null),
  );
  protected readonly closed = computed(() =>
    (this.data()?.accounts ?? []).filter((account) => account.closedOn !== null),
  );

  /** Only accounts that still exist: a chosen one may have been deleted since. */
  protected readonly chosenKeys = computed<ReadonlySet<string>>(() => {
    const keys = (this.data()?.accounts ?? []).map((a) => a.key);
    const chosen = this.chosen();
    return new Set(chosen === null ? keys : keys.filter((key) => chosen.has(key)));
  });
  protected readonly allChosen = computed(
    () => this.chosenKeys().size === (this.data()?.accounts.length ?? 0),
  );

  /** Turns an account on or off. */
  protected toggle(key: string): void {
    const next = new Set(this.chosenKeys());
    if (!next.delete(key)) next.add(key);
    this.chosen.set(next);
    this.hovered.set(null);
  }

  /** Alla: turns every account on, or every one off when all are on. */
  protected toggleAll(): void {
    this.chosen.set(this.allChosen() ? new Set() : null);
    this.hovered.set(null);
  }

  protected colourOf(key: string): string {
    const i = (this.data()?.accounts ?? []).findIndex((account) => account.key === key);
    return SERIES_COLOURS[Math.max(i, 0) % SERIES_COLOURS.length]!;
  }

  /** The growth tile's muted line: the percentage and which accounts it covers. */
  protected readonly growthNote = computed(() => {
    const totals = this.data()?.totals;
    if (!totals) return '';
    const names = (this.data()?.accounts ?? [])
      .filter((account) => account.closedOn === null && account.netDeposits !== null)
      .map((account) => account.name);
    const covers =
      names.length > 1 ? `${names.slice(0, -1).join(', ')} och ${names.at(-1)}` : (names[0] ?? '');
    const share =
      totals.growthPercent === null
        ? ''
        : `${this.approx(totals.approximate)}${this.percent(totals.growthPercent)}`;
    return [share, covers].filter(Boolean).join(' · ');
  });

  /** The account's name with its bank or broker after it, when it has one. */
  protected label(account: { name: string; institution: string | null }): string {
    return account.institution ? `${account.name} (${account.institution})` : account.name;
  }

  /** Whether the account has a reminder for the month that ended. */
  protected reminded(key: string): boolean {
    return (this.data()?.reminders ?? []).some((reminder) => reminder.key === key);
  }

  protected readonly tone = growthTone;
  protected readonly signed = signedMoney;
  protected readonly signedPct = signedPercent;

  protected approx(approximate: boolean): string {
    return approximate ? '≈ ' : '';
  }

  protected percent(value: number): string {
    return `${new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 1 }).format(value)} %`;
  }

  protected monthName(month: string): string {
    return MONTH_NAME.format(monthDate(month));
  }

  /** The months on the chart: the last twelve, or all of them. */
  private readonly shownMonths = computed(() => {
    const months = this.data()?.months ?? [];
    return this.range() === 'year' ? months.slice(-12) : months;
  });

  /** The accounts drawn, each with the colour it has in the account list. */
  private readonly series = computed(() => {
    const accounts = this.data()?.accounts ?? [];
    const coloured = accounts.map((account, i) => ({
      account,
      colour: SERIES_COLOURS[i % SERIES_COLOURS.length]!,
    }));
    const chosen = this.chosenKeys();
    const wanted = coloured.filter((c) => chosen.has(c.account.key));
    const present = new Set(
      this.shownMonths().flatMap((month) => month.accounts.map((account) => account.key)),
    );
    return wanted.filter((entry) => present.has(entry.account.key));
  });

  /**
   * What each shown month holds: per drawn account its balance, and the net deposits and growth of
   * the chosen accounts that have them.
   */
  private readonly figures = computed(() => {
    const keys = this.series().map((entry) => entry.account.key);
    const everyone = this.allChosen();
    const chosen = this.chosenKeys();
    const months = this.shownMonths();
    // The deposits line needs exactly one chosen account with deposits.
    const withDeposits = new Set(
      months.flatMap((month) =>
        month.accounts.filter((a) => chosen.has(a.key) && a.netDeposits !== null).map((a) => a.key),
      ),
    );
    const lineKey = withDeposits.size === 1 ? [...withDeposits][0]! : null;
    const sum = (values: (number | null)[]) => {
      const known = values.filter((v): v is number => v !== null);
      return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
    };
    return months.map((month) => {
      const byKey = new Map(month.accounts.map((account) => [account.key, account]));
      const balances = keys.map((key) => byKey.get(key)?.balance ?? 0);
      const total = balances.reduce((sum, value) => sum + value, 0);
      const picked = month.accounts.filter((a) => chosen.has(a.key));
      return {
        month: month.month,
        balances,
        total,
        line: lineKey === null ? null : (byKey.get(lineKey)?.netDeposits ?? null),
        netDeposits: everyone ? month.netDeposits : sum(picked.map((a) => a.netDeposits)),
        growth: everyone ? month.growth : sum(picked.map((a) => a.growth)),
      };
    });
  });

  protected readonly chart = computed<Chart | null>(() => {
    const series = this.series();
    const figures = this.figures();
    if (series.length === 0 || figures.length === 0) return null;

    const tops = figures.map((f) => f.total);
    const deposits = figures.map((f) => f.line);
    const top = Math.max(...tops, ...deposits.map((d) => d ?? 0), 1);
    const bottom = Math.min(0, ...deposits.map((d) => d ?? 0), ...tops);
    const span = top - bottom;
    // A single month is drawn as a flat stretch so its area still shows.
    const last = Math.max(figures.length - 1, 1);
    const x = (i: number) => (i / last) * CHART_WIDTH;
    const y = (value: number) => CHART_HEIGHT - ((value - bottom) / span) * CHART_HEIGHT;
    const pad = <T>(values: T[]): T[] => (values.length === 1 ? [...values, ...values] : values);
    const pair = (values: number[]) =>
      pad(values).map((value, i) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`);

    const cumulative = figures.map((f) => {
      let sum = 0;
      return f.balances.map((value) => (sum += value));
    });
    const layers = series.map((entry, index): Layer => {
      const upper = cumulative.map((sums) => sums[index]!);
      const lower = cumulative.map((sums) => (index === 0 ? 0 : sums[index - 1]!));
      return {
        key: entry.account.key,
        name: this.label(entry.account),
        colour: entry.colour,
        points: [...pair(upper), ...pair(lower).reverse()].join(' '),
      };
    });
    const withDeposits = deposits.flatMap((value, i) => (value === null ? [] : [{ value, i }]));
    const depositLine = pad(withDeposits)
      .map(({ value, i }, k) => {
        const at = withDeposits.length === 1 ? (k === 0 ? 0 : last) : i;
        return `${x(at).toFixed(1)},${y(value).toFixed(1)}`;
      })
      .join(' ');

    const pctOf = (value: number) => ((value - bottom) / span) * 100;
    const yTicks = [bottom, (bottom + top) / 2, top].map((value) => ({
      label: `${KR.format(Math.round(value))} kr`,
      pct: pctOf(value),
    }));
    return {
      layers,
      deposits: withDeposits.length > 0 ? depositLine : '',
      months: figures.map((f) => f.month),
      tops: tops.map((value) => 100 - pctOf(value)),
      depositTops: deposits.map((value) => (value === null ? null : 100 - pctOf(value))),
      yTicks,
      xTicks: monthTicks(
        figures.map((f) => f.month),
        (i) => (figures.length === 1 ? 0 : (i / (figures.length - 1)) * 100),
      ),
    };
  });

  protected readonly tip = computed<ChartTip | null>(() => {
    const c = this.chart();
    const i = this.hovered();
    const f = i === null ? undefined : this.figures()[i];
    if (c === null || i === null || f === undefined) return null;
    const series = this.series();
    const count = c.months.length;
    const deposits = c.depositTops[i] ?? null;
    return {
      pct: count > 1 ? (i / (count - 1)) * 100 : 0,
      title: MONTH_LONG.format(monthDate(f.month)),
      rows: [
        ...(series.length > 1
          ? series.map((entry, k) => ({
              label: this.label(entry.account),
              colour: entry.colour,
              amount: money.transform(f.balances[k]!),
            }))
          : []),
        { label: 'Totalt', amount: money.transform(f.total), separated: true },
        ...(f.netDeposits === null
          ? []
          : [{ label: 'Insatt', amount: money.transform(f.netDeposits) }]),
        ...(f.growth === null
          ? []
          : [{ label: 'Utveckling i månaden', amount: money.transform(f.growth) }]),
      ],
      markers: [
        { top: c.tops[i]!, colour: 'var(--color-accent)' },
        ...(deposits === null ? [] : [{ top: deposits, colour: 'var(--color-ink)' }]),
      ],
    };
  });

  /** One hover column per month, centred on its point. */
  protected readonly columns = computed<ChartColumn[]>(() => {
    const months = this.chart()?.months ?? [];
    const count = months.length;
    return months.map((key, i) => ({
      key,
      left: count > 1 ? ((i - 0.5) / (count - 1)) * 100 : 0,
      width: count > 1 ? 100 / (count - 1) : 100,
    }));
  });

  protected readonly legend = computed<ChartLegendItem[]>(() => {
    const c = this.chart();
    if (c === null) return [];
    return [
      ...c.layers.map((layer): ChartLegendItem => ({
        label: layer.name,
        colour: layer.colour,
        kind: 'fill',
      })),
      ...(c.deposits
        ? [{ label: 'Insatt', colour: 'var(--color-ink)', kind: 'dashed' } as const]
        : []),
    ];
  });
}
