import { ShortDatePipe } from '../../formatting/short-date.pipe';
import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  type Category,
  type CategoryColour,
  type CategoryIcon,
  type HouseholdRatioEntry,
  type SettlementPeriod,
  type SettlementResponse,
  type ShareOption,
  type Subcategory,
} from '@bankapp/shared';
import { type Observable, catchError, forkJoin, map, of } from 'rxjs';
import { type CategorisedSubcategory, CategoriesService } from '../../categories.service';
import { Callout } from '../../callout/callout';
import { ReadFailed } from '../../offline/not-saved';
import { Confirm } from '../../confirm/confirm';
import { Menu, MenuItem } from '../../menu/menu';
import { Sheet } from '../../sheet/sheet';
import { Icon } from '../../icon/icon';
import { Disclosure } from '../../disclosure/disclosure';
import { MonthPicker } from '../../month-picker/month-picker';
import { Skeleton } from '../../skeleton/skeleton';
import { CategoryIconComponent } from '../../category-icon/category-icon';
import { CategoryTiles } from '../../category-tiles/category-tiles';
import { DateField } from '../../date-field/date-field';
import { parseAmount } from '../../formatting/amount';
import { MoneyPipe } from '../../formatting/money.pipe';
import { SettlementStore } from '../../stores/settlement.store';
import { SharesStore } from '../../stores/shares.store';
import { TransferText } from '../../transfer-text/transfer-text';
import { today } from '../../dates';
import { APP_LOCALE } from '../../formatting/locale';
import { ShareControl } from '../../share-control/share-control';
import { Names, possessive } from '../../names';
import { shareLabels } from '../../share-display';
import { ToastService } from '../../toast/toast.service';
import { Page } from '../../page/page';
import { OfflineDisabled } from '../../offline/offline-disabled';
import { saveFailureMessage } from '../../offline/offline.service';

interface Loaded {
  categories: Category[];
}

type State = Loaded | { failed: true };

const NO_SETTLEMENT: SettlementResponse = { balance: null, periods: [], balanceSettings: [] };

/** A shared subcategory as a row of the list. */
interface SharedRow {
  subcategory: Subcategory;
  category: Category;
  share: ShareOption;
}

/**
 * Everything shared with the partner on one page: the settlement balance and its periods, the
 * household ratio and the subcategories shared by default (ADRs 0008 and 0011).
 */
@Component({
  selector: 'app-delat-page',
  imports: [
    TransferText,
    ReadFailed,
    OfflineDisabled,
    ShortDatePipe,
    Page,
    NgTemplateOutlet,
    RouterLink,
    MoneyPipe,
    CategoryIconComponent,
    CategoryTiles,
    DateField,
    ShareControl,
    Callout,
    Disclosure,
    MonthPicker,
    Icon,
    Skeleton,
    Confirm,
    Menu,
    MenuItem,
    Sheet,
  ],
  template: `
    <app-page
      [fetchedAt]="fetchedAt()"
      title="Delat"
      subtitle="Avräkning, hushållsandel och delade underkategorier."
    >
      @if (error(); as message) {
        <app-callout variant="danger">{{ message }}</app-callout>
      }

      @let result = loaded();
      @if (!result) {
        <div aria-busy="true" class="grid gap-4 lg:grid-cols-2">
          <div class="flex flex-col gap-4">
            <app-skeleton shape="card" />
            <app-skeleton shape="card" />
          </div>
          <app-skeleton shape="card" />
        </div>
      } @else if ('failed' in result) {
        <app-read-failed>Det delade kunde inte hämtas. Försök igen senare.</app-read-failed>
      } @else {
        <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
          <div class="flex min-w-0 flex-col gap-4">
            <section data-balance-card class="card flex flex-col gap-4 p-5 sm:p-6">
              <div class="flex items-center justify-between gap-3">
                <h2 class="eyebrow">Avräkningssaldo</h2>
                @if (!settlementFailed() && !settlementLoading()) {
                  <button
                    type="button"
                    data-open-setting
                    appOfflineDisabled
                    class="btn btn-secondary btn-sm"
                    (click)="settingOpen.set(true)"
                  >
                    Ställ in saldo
                  </button>
                }
              </div>
              @if (settlementFailed()) {
                <app-read-failed
                  >Avräkningen kunde inte hämtas. Försök igen senare.</app-read-failed
                >
              } @else if (settlementLoading()) {
                <app-skeleton shape="card" />
              } @else if (settlement().balance === null) {
                <div data-switch-help>
                  <h3 class="card-title">Ställ in saldot för att börja</h3>
                  <p class="mt-2 text-sm text-muted">
                    Ställ in saldot till {{ partners() }} andel av det som redan är betalt, per
                    idag. Har {{ partners() }} senaste överföring också täckt räkningar som betalas
                    de närmaste dagarna är saldot negativt tills de bokförs. Kommande fakturor
                    räknas inte.
                  </p>
                </div>
              } @else {
                <div>
                  <p data-balance class="amount text-4xl">{{ balanceAmount() | money }}</p>
                  <p data-balance-direction class="mt-1 text-sm text-muted">
                    <app-transfer-text [balance]="settlement().balance ?? 0" />
                  </p>
                </div>
              }

              @if (settingOpen()) {
                <app-sheet
                  data-setting-form
                  heading="Ställ in saldo"
                  [dismissible]="!saving()"
                  (closed)="cancelSetting()"
                  (submitted)="saveBalance()"
                >
                  <label class="flex flex-col gap-1 text-sm text-muted">
                    Saldo
                    <span class="field">
                      <input
                        type="text"
                        inputmode="decimal"
                        data-amount
                        data-autofocus
                        class="field-control"
                        [value]="amount()"
                        (input)="amount.set(value($event))"
                      />
                      <span class="field-suffix">kr</span>
                    </span>
                  </label>
                  <label class="flex flex-col gap-1 text-sm text-muted">
                    Per
                    <app-date-field data-as-of [value]="asOf()" (valueChange)="asOf.set($event)" />
                  </label>
                  @if (error(); as message) {
                    <app-callout variant="danger">{{ message }}</app-callout>
                  }
                  <ng-container sheet-footer>
                    <button
                      type="button"
                      data-cancel-setting
                      class="btn btn-ghost"
                      (click)="cancelSetting()"
                    >
                      Avbryt
                    </button>
                    <button
                      type="submit"
                      data-save-balance
                      class="btn btn-primary flex-1"
                      [appOfflineDisabled]="saving() || !amountValid() || asOf() === ''"
                    >
                      Spara saldo
                    </button>
                  </ng-container>
                </app-sheet>
              }
            </section>

            @if (selectedPeriod(); as period) {
              <section data-period-card class="card flex flex-col gap-3 p-4 sm:p-5">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-1">
                    <button
                      type="button"
                      data-previous-month
                      aria-label="Föregående månad"
                      class="btn btn-ghost size-10 px-0 text-2xl"
                      [disabled]="!canGoBack()"
                      (click)="step(-1)"
                    >
                      ‹
                    </button>
                    <h2 class="card-title whitespace-nowrap">
                      <app-month-picker
                        data-period-title
                        [month]="period.month"
                        [current]="currentMonth()"
                        [first]="firstMonth()"
                        (picked)="show($event)"
                        >{{ monthName(period.month) }}</app-month-picker
                      >
                    </h2>
                    <button
                      type="button"
                      data-next-month
                      aria-label="Nästa månad"
                      class="btn btn-ghost size-10 px-0 text-2xl"
                      [disabled]="!canGoForward()"
                      (click)="step(1)"
                    >
                      ›
                    </button>
                  </div>
                  @if (period.current) {
                    <span data-period-pill class="net-pill !bg-accent/15 !text-accent">Pågår</span>
                  } @else {
                    <span data-period-pill class="net-pill">Avslutad</span>
                  }
                </div>
                @if (period.current) {
                  <div class="flex justify-between text-sm">
                    <span class="text-muted">Ingående saldo</span>
                    <span data-carried-in class="amount">{{ period.carriedIn | money }}</span>
                  </div>
                  <ng-container
                    [ngTemplateOutlet]="itemList"
                    [ngTemplateOutletContext]="{ $implicit: period.items }"
                  />
                  @if (period.payments.length > 0) {
                    <ul class="flex flex-col gap-1 border-t border-line pt-3 text-sm">
                      @for (payment of period.payments; track payment.transactionId) {
                        <li data-payment class="flex justify-between">
                          <span class="text-muted">Betalt {{ payment.date | shortDate }}</span>
                          <span class="amount">{{ payment.amount | money }}</span>
                        </li>
                      }
                    </ul>
                  }
                  <div
                    data-live-balance
                    class="flex justify-between border-t border-line pt-3 text-sm font-medium"
                  >
                    <span>Saldo nu</span>
                    <span class="amount">{{ period.carriedOut | money }}</span>
                  </div>
                } @else {
                  <dl class="grid grid-cols-2 gap-y-1 text-sm">
                    <dt class="text-muted">Ingående saldo</dt>
                    <dd data-carried-in class="text-right amount">
                      {{ period.carriedIn | money }}
                    </dd>
                    <dt class="text-muted">{{ partnersCapital() }} del</dt>
                    <dd data-period-part class="text-right amount">
                      {{ partnerPartSum(period) | money }}
                    </dd>
                    @for (payment of period.payments; track payment.transactionId) {
                      <dt class="text-muted">Betalt {{ payment.date | shortDate }}</dt>
                      <dd data-payment class="text-right amount">
                        {{ payment.amount | money }}
                      </dd>
                    }
                    <dt class="border-t border-line pt-2 font-medium">Utgående saldo</dt>
                    <dd
                      data-carried-out
                      class="border-t border-line pt-2 text-right font-medium amount"
                    >
                      {{ period.carriedOut | money }}
                    </dd>
                  </dl>
                  @if (period.items.length > 0) {
                    <app-disclosure
                      data-toggle-items
                      label="Transaktioner"
                      [count]="period.items.length"
                      [open]="itemsShown(period)"
                      (openChange)="toggleItems(period)"
                    >
                      <ng-container
                        [ngTemplateOutlet]="itemList"
                        [ngTemplateOutletContext]="{ $implicit: period.items }"
                      />
                    </app-disclosure>
                  }
                  @if (!period.current) {
                    <button
                      type="button"
                      data-download-report
                      class="flex w-full items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-left"
                      [appOfflineDisabled]="saving()"
                      (click)="downloadReport(period)"
                    >
                      <span
                        class="rounded-md bg-positive/10 px-1.5 py-1 text-[10px] font-bold tracking-wide text-positive"
                        >XLSX</span
                      >
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="text-sm font-medium">Ladda ner rapport</span>
                        <span data-report-file class="truncate text-xs text-muted">{{
                          reportFileName(period)
                        }}</span>
                      </span>
                      <span class="text-muted" aria-hidden="true">↓</span>
                    </button>
                  }
                }
              </section>
            }
          </div>

          <div class="flex min-w-0 flex-col gap-4">
            <section
              data-ratio-card
              class="card flex flex-wrap items-center gap-x-3 gap-y-1 p-4 sm:p-5"
            >
              <h2 class="eyebrow">Hushållsandel</h2>
              @if (sharesFailed()) {
                <app-read-failed
                  >Hushållsandelen kunde inte hämtas. Försök igen senare.</app-read-failed
                >
              } @else if (sharesLoading()) {
                <app-skeleton shape="card" />
              } @else {
                @let inForce = current();
                @if (inForce) {
                  <p data-ratio-heading class="amount text-xl">
                    {{ inForce.percent }}/{{ 100 - inForce.percent }}
                  </p>
                  <span data-ratio-since class="min-w-0 truncate text-sm text-muted"
                    >sedan {{ inForce.from | shortDate }}</span
                  >
                } @else {
                  <p data-ratio-heading class="text-sm">Ingen hushållsandel inställd</p>
                }
                <button
                  type="button"
                  data-change-ratio
                  class="btn btn-secondary btn-sm ml-auto whitespace-nowrap"
                  (click)="ratioOpen.set(true)"
                >
                  {{ inForce ? 'Ändra' : 'Ställ in' }}
                </button>
              }
            </section>

            <section data-shared-card class="card flex flex-col gap-4 p-4 sm:p-5">
              <div class="flex items-center justify-between gap-3">
                <h2 class="card-title min-w-0">Delade underkategorier</h2>
                <button
                  type="button"
                  data-add-shared
                  appOfflineDisabled
                  class="btn btn-secondary btn-sm ml-auto whitespace-nowrap"
                  [attr.aria-expanded]="picking()"
                  (click)="picking.set(!picking())"
                >
                  <app-icon name="plus" [size]="16" />
                  Lägg till
                </button>
              </div>
              @if (sharesFailed()) {
                <app-read-failed
                  >De delade underkategorierna kunde inte hämtas. Försök igen
                  senare.</app-read-failed
                >
              } @else if (sharesLoading()) {
                <app-skeleton shape="card" />
              } @else {
                <p class="text-sm text-muted">
                  Alla andra underkategorier räknas som {{ names().owner }} (100 %). Ett kontos
                  eller en transaktions egen andel går före.
                </p>

                @if (picking()) {
                  <app-category-tiles [categories]="pickable()" (picked)="add($event)" />
                }

                <ul class="flex flex-col divide-y divide-line">
                  @for (row of sharedRows(); track row.subcategory.id) {
                    <li data-shared class="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                      <app-category-icon
                        [icon]="row.subcategory.icon"
                        [colour]="row.category.colour"
                        [size]="28"
                      />
                      <span class="min-w-0 flex-1 basis-40">
                        <span data-name class="block truncate text-sm font-medium">{{
                          row.subcategory.name
                        }}</span>
                        <span class="text-xs text-muted">{{ row.category.name }}</span>
                      </span>
                      <app-share-control
                        class="order-last w-full sm:order-none sm:w-auto"
                        [label]="'Andel för ' + row.subcategory.name"
                        [value]="row.share"
                        [disabled]="saving()"
                        [householdDisabled]="ratio().length === 0"
                        (changed)="setShare(row.subcategory, $event)"
                      />
                    </li>
                  }
                </ul>
              }
            </section>
          </div>
        </div>
      }
      <ng-template #itemList let-items>
        <ul class="flex flex-col divide-y divide-line">
          @for (item of items; track $index) {
            <li data-item>
              <a
                [routerLink]="['/transaktioner', item.transactionId]"
                class="flex items-center gap-3 py-2.5"
              >
                <app-category-icon
                  [icon]="item.icon ?? fallbackIcon"
                  [colour]="item.colour ?? fallbackColour"
                  [size]="28"
                />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm">{{ item.description }}</span>
                  <span class="text-xs text-muted">
                    {{ item.date | shortDate }} · {{ item.amount | money }} ·
                    {{ shareName(item.share) }}
                  </span>
                </span>
                <span
                  data-partner-part
                  class="text-sm amount"
                  [class.text-danger]="item.partnerPart < 0"
                >
                  {{ item.partnerPart | money }}
                </span>
              </a>
            </li>
          }
        </ul>
      </ng-template>
    </app-page>

    @if (ratioOpen()) {
      <app-sheet
        data-ratio-sheet
        heading="Hushållsandel"
        [dismissible]="!saving()"
        (closed)="closeRatio()"
        (submitted)="submitRatio()"
      >
        <p data-ratio-big class="amount text-4xl">{{ sliderValue() }}/{{ 100 - sliderValue() }}</p>
        <p class="text-sm text-muted">{{ ownersCapital() }} / {{ partnersCapital() }}</p>
        <input
          type="range"
          data-slider
          class="slider"
          min="1"
          max="99"
          [attr.aria-label]="ownersCapital() + ' andel i procent'"
          [value]="sliderValue()"
          [style.--fill.%]="sliderValue()"
          (input)="slider.set(+value($event))"
        />
        @if (sliderChanged()) {
          <p data-slider-note class="expand-in text-sm text-muted">
            Gäller från {{ todayText() }}. Tidigare månader ändras inte.
          </p>
        }
        <ul class="divide-y divide-line">
          @for (entry of history(); track entry.from) {
            <li data-ratio-entry class="flex flex-wrap items-center justify-between gap-2 py-2">
              <span class="text-sm">
                <span class="font-medium">{{ entry.percent }}/{{ 100 - entry.percent }}</span>
                <span class="text-muted"> · från {{ entry.from | shortDate }}</span>
              </span>
              <app-menu label="Åtgärder för hushållsandelen från {{ entry.from | shortDate }}">
                <button
                  appMenuItem
                  type="button"
                  data-edit
                  [appOfflineDisabled]="saving()"
                  (click)="startEdit(entry)"
                >
                  Ändra
                </button>
                <button
                  appMenuItem
                  type="button"
                  data-remove
                  [danger]="true"
                  [appOfflineDisabled]="saving() || ratio().length === 1"
                  (click)="removing.set(entry)"
                >
                  Ta bort…
                </button>
              </app-menu>
            </li>
          }
        </ul>
        @if (error(); as message) {
          <app-callout variant="danger">{{ message }}</app-callout>
        }
        <ng-container sheet-footer>
          <button type="button" class="btn btn-ghost" (click)="closeRatio()">Avbryt</button>
          <button
            type="submit"
            data-save-slider
            class="btn btn-primary flex-1"
            [appOfflineDisabled]="saving()"
          >
            Spara
          </button>
        </ng-container>
      </app-sheet>
    }

    @let editEntry = editingEntry();
    @if (editEntry) {
      <app-sheet
        data-ratio-form
        heading="Ändra hushållsandel"
        [dismissible]="!saving()"
        (closed)="editing.set(null)"
        (submitted)="saveEdit(editEntry)"
      >
        <label class="flex flex-col gap-1 text-sm text-muted">
          Från datum
          <app-date-field
            data-edit-from
            label="Från datum"
            [value]="editFrom()"
            (valueChange)="editFrom.set($event)"
          />
        </label>
        <label class="flex flex-col gap-1 text-sm text-muted">
          {{ ownersCapital() }} andel i procent
          <input
            type="number"
            data-edit-percent
            data-autofocus
            min="1"
            max="99"
            class="input w-24"
            [value]="editPercent()"
            (input)="editPercent.set(value($event))"
          />
        </label>
        @if (error(); as message) {
          <app-callout variant="danger">{{ message }}</app-callout>
        }
        <ng-container sheet-footer>
          <button type="button" class="btn btn-ghost" (click)="editing.set(null)">Avbryt</button>
          <button
            type="submit"
            data-save-edit
            class="btn btn-primary flex-1"
            [appOfflineDisabled]="saving()"
          >
            Spara
          </button>
        </ng-container>
      </app-sheet>
    }

    @if (removing(); as entry) {
      <app-confirm
        heading="Ta bort hushållsandelen?"
        [message]="
          'Andelen ' +
          entry.percent +
          '/' +
          (100 - entry.percent) +
          ' från ' +
          entry.from +
          ' tas bort.'
        "
        confirmLabel="Ta bort"
        [busy]="saving()"
        (confirmed)="remove(entry)"
        (cancelled)="removing.set(null)"
      />
    }
  `,
})
export class DelatPage {
  private readonly categoriesService = inject(CategoriesService);
  private readonly settlementStore = inject(SettlementStore);
  private readonly sharesStore = inject(SharesStore);
  /** When the device fetched what the page shows; the page says so while offline. */
  protected readonly fetchedAt = computed(() => [
    this.settlementStore.fetchedAt(),
    this.sharesStore.fetchedAt(),
  ]);
  private readonly toast = inject(ToastService);
  protected readonly names = inject(Names).names;
  /** _partnerns_ mid-sentence, or the partner's name in the genitive. */
  protected readonly partners = computed(() =>
    possessive(this.names(), 'partner', { midSentence: true }),
  );
  protected readonly partnersCapital = computed(() => possessive(this.names(), 'partner'));
  protected readonly ownersCapital = computed(() => possessive(this.names(), 'owner'));
  private readonly route = inject(ActivatedRoute);

  protected readonly fallbackIcon: CategoryIcon = 'arrow-left-right';
  protected readonly fallbackColour: CategoryColour = 'gray';
  protected todayText(): string {
    return today();
  }

  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  /** The settlement as the store reads it; empty until it arrives, so the page can lean on it. */
  protected readonly settlement = computed<SettlementResponse>(
    () => this.settlementStore.settlement() ?? NO_SETTLEMENT,
  );
  protected readonly settlementFailed = this.settlementStore.failed;
  protected readonly settlementLoading = this.settlementStore.loading;
  protected readonly sharesFailed = this.sharesStore.failed;
  protected readonly sharesLoading = this.sharesStore.loading;
  protected readonly settingOpen = signal(false);
  protected readonly amount = signal('');
  protected readonly amountValid = computed(() => parseAmount(this.amount()) !== null);
  protected readonly asOf = signal(today());
  /** The month asked for with `?manad=yyyy-MM`, or picked since; it may not exist as a period. */
  private readonly chosen = signal<string | null>(
    this.route.snapshot.queryParamMap.get('manad') ?? null,
  );
  /** The past months whose transactions are listed. */
  private readonly itemsOpen = signal<ReadonlySet<string>>(new Set());

  protected readonly ratio = computed(() =>
    [...(this.sharesStore.householdRatio() ?? [])].sort((a, b) => a.from.localeCompare(b.from)),
  );
  protected readonly slider = signal<number | null>(null);
  /** The sheet with the slider and the history is open. */
  protected readonly ratioOpen = signal(false);
  protected readonly editing = signal<string | null>(null);
  /** The ratio entry being removed, awaiting confirmation. */
  protected readonly removing = signal<HouseholdRatioEntry | null>(null);
  protected readonly editFrom = signal('');
  protected readonly editPercent = signal('');

  /** The share of each subcategory that is not Jag. */
  private readonly subcategoryShares = computed(
    () =>
      new Map<number, ShareOption>(
        (this.sharesStore.subcategoryShares() ?? []).map((s) => [s.subcategoryId, s.share]),
      ),
  );
  private readonly categories = signal<Category[]>([]);
  private readonly allSubcategories = signal<CategorisedSubcategory[]>([]);
  protected readonly picking = signal(false);

  protected readonly loaded = toSignal<State>(
    forkJoin({
      categories: this.categoriesService.list(),
      subcategories: this.categoriesService.subcategories(),
    }).pipe(
      map(({ categories, subcategories }): State => {
        this.categories.set(categories);
        this.allSubcategories.set(subcategories);
        return { categories };
      }),
      catchError(() => of<State>({ failed: true })),
    ),
    { initialValue: undefined },
  );

  constructor() {
    this.settlementStore.activate();
    this.sharesStore.activate();
    inject(DestroyRef).onDestroy(() => {
      this.settlementStore.deactivate();
      this.sharesStore.deactivate();
    });
  }

  protected readonly balanceAmount = computed(() => Math.abs(this.settlement().balance ?? 0));
  /** The current calendar month (_pågående_), shown first (ADR 0020). */
  protected readonly currentPeriod = computed(() =>
    this.settlement().periods.find((p) => p.current),
  );
  /** The current month, `YYYY-MM`: the last the period card can show. */
  protected readonly currentMonth = computed(
    () => this.currentPeriod()?.month ?? today().slice(0, 7),
  );
  /** The first month with a period; none before the settlement arrives. */
  protected readonly firstMonth = computed<string | null>(() => {
    const months = this.settlement().periods.map((p) => p.month);
    return months.length === 0 ? null : months.reduce((a, b) => (a < b ? a : b));
  });
  /** The period the card shows: the chosen month if it exists, otherwise the current one. */
  protected readonly selectedPeriod = computed(() => {
    const periods = this.settlement().periods;
    const chosen = this.chosen();
    return (
      (chosen === null ? undefined : periods.find((p) => p.month === chosen)) ??
      periods.find((p) => p.current)
    );
  });
  protected readonly canGoBack = computed(() => {
    const month = this.selectedPeriod()?.month;
    const first = this.firstMonth();
    return month !== undefined && first !== null && month > first;
  });
  protected readonly canGoForward = computed(() => {
    const month = this.selectedPeriod()?.month;
    return month !== undefined && month < this.currentMonth();
  });

  protected show(month: string): void {
    this.chosen.set(month);
  }

  protected step(by: -1 | 1): void {
    const month = this.selectedPeriod()?.month;
    if (month === undefined) return;
    const [year, number] = month.split('-').map(Number) as [number, number];
    const next = new Date(year, number - 1 + by, 1);
    this.show(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`);
  }

  /** The ratio in force today, as the backend marks it. */
  protected readonly current = computed(() => {
    const from = this.sharesStore.householdRatioInForceFrom();
    return this.ratio().find((entry) => entry.from === from);
  });
  /** The ratio entry open in the edit sheet. */
  protected readonly editingEntry = computed(
    () => this.ratio().find((e) => e.from === this.editing()) ?? null,
  );

  /** The history with the entry in force first, then the rest newest first. */
  protected readonly history = computed(() => {
    const current = this.current();
    const rest = [...this.ratio()].sort((a, b) => b.from.localeCompare(a.from));
    return current ? [current, ...rest.filter((e) => e !== current)] : rest;
  });
  protected readonly sliderValue = computed(() => this.slider() ?? this.current()?.percent ?? 50);
  protected readonly sliderChanged = computed(() => {
    const value = this.slider();
    return value !== null && value !== this.current()?.percent;
  });

  protected readonly sharedRows = computed<SharedRow[]>(() => {
    const shares = this.subcategoryShares();
    return this.allSubcategories().flatMap(({ category, subcategory }) => {
      const share = shares.get(subcategory.id);
      return share === undefined || share === 'me' ? [] : [{ subcategory, category, share }];
    });
  });
  /** The categories with only the subcategories that are still Jag. */
  protected readonly pickable = computed(() => {
    const shares = this.subcategoryShares();
    return this.categories()
      .map((category) => ({
        ...category,
        subcategories: category.subcategories.filter((s) => (shares.get(s.id) ?? 'me') === 'me'),
      }))
      .filter((category) => category.subcategories.length > 0);
  });

  protected shareName(option: ShareOption): string {
    return shareLabels(this.names())[option];
  }

  /** `2026-10` as "Oktober 2026". */
  protected monthName(month: string): string {
    const [year, number] = month.split('-').map(Number) as [number, number];
    const text = new Intl.DateTimeFormat(APP_LOCALE, { month: 'long', year: 'numeric' }).format(
      new Date(year, number - 1, 1),
    );
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  protected itemsShown(period: SettlementPeriod): boolean {
    return this.itemsOpen().has(period.month);
  }

  protected toggleItems(period: SettlementPeriod): void {
    const next = new Set(this.itemsOpen());
    if (!next.delete(period.month)) next.add(period.month);
    this.itemsOpen.set(next);
  }

  /** The name the report is downloaded as: `2026-10 Avräkning oktober 2026.xlsx`. */
  protected reportFileName(period: SettlementPeriod): string {
    return `${period.month} Avräkning ${this.monthName(period.month).toLowerCase()}.xlsx`;
  }

  /** Fetches the report with the bearer token, then hands the browser the file to save. */
  protected downloadReport(period: SettlementPeriod): void {
    this.saving.set(true);
    this.error.set(null);
    this.settlementStore.downloadReport(period.month).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = this.reportFileName(period);
        link.click();
        URL.revokeObjectURL(url);
        this.saving.set(false);
      },
      error: (error: unknown) => {
        this.error.set(saveFailureMessage(error, 'Rapporten kunde inte hämtas.'));
        this.saving.set(false);
      },
    });
  }

  /** Sends a change to the periods and shows the answer, or `failure`. */
  private run(request: Observable<SettlementResponse>, failure: string): void {
    this.saving.set(true);
    this.error.set(null);
    request.subscribe({
      next: () => this.saving.set(false),
      error: (error: unknown) => {
        this.error.set(saveFailureMessage(error, failure));
        this.saving.set(false);
      },
    });
  }

  protected partnerPartSum(period: { items: { partnerPart: number }[] }): number {
    return Math.round(period.items.reduce((sum, item) => sum + item.partnerPart, 0) * 100) / 100;
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected cancelSetting(): void {
    this.settingOpen.set(false);
    this.amount.set('');
    this.asOf.set(today());
    this.error.set(null);
  }

  protected saveBalance(): void {
    const amount = parseAmount(this.amount());
    if (amount === null) {
      this.error.set('Ange saldot som ett tal.');
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.settlementStore.setBalance({ amount, asOf: this.asOf() }).subscribe({
      next: () => {
        this.amount.set('');
        this.asOf.set(today());
        this.settingOpen.set(false);
        this.saving.set(false);
      },
      error: (error: unknown) => {
        this.error.set(saveFailureMessage(error, 'Saldot kunde inte sparas. Försök igen.'));
        this.saving.set(false);
      },
    });
  }

  protected closeRatio(): void {
    this.ratioOpen.set(false);
    this.slider.set(null);
    this.error.set(null);
  }

  /** Spara in the ratio sheet: saves a changed slider from today, or just closes. */
  protected submitRatio(): void {
    if (!this.sliderChanged()) {
      this.closeRatio();
      return;
    }
    const percent = this.sliderValue();
    const from = today();
    this.saveRatio([...this.ratio().filter((e) => e.from !== from), { from, percent }], () =>
      this.closeRatio(),
    );
  }

  protected startEdit(entry: HouseholdRatioEntry): void {
    this.editing.set(entry.from);
    this.editFrom.set(entry.from);
    this.editPercent.set(String(entry.percent));
  }

  protected saveEdit(original: HouseholdRatioEntry): void {
    const entry = this.parse(this.editFrom(), this.editPercent());
    if (entry === null) return;
    this.saveRatio(
      [...this.ratio().filter((e) => e.from !== original.from && e.from !== entry.from), entry],
      () => this.editing.set(null),
    );
  }

  protected remove(entry: HouseholdRatioEntry): void {
    if (this.ratio().length === 1) return;
    this.saveRatio(
      this.ratio().filter((e) => e.from !== entry.from),
      () => this.removing.set(null),
    );
  }

  /** A valid entry from the form's text, or null after showing what is wrong. */
  private parse(from: string, percentText: string): HouseholdRatioEntry | null {
    const percent = Number(percentText);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      this.error.set('Välj ett datum.');
      return null;
    }
    if (percentText.trim() === '' || !Number.isInteger(percent) || percent < 1 || percent > 99) {
      this.error.set('Andelen måste vara ett heltal mellan 1 och 99.');
      return null;
    }
    return { from, percent };
  }

  private saveRatio(entries: HouseholdRatioEntry[], done?: () => void): void {
    this.saving.set(true);
    this.error.set(null);
    this.sharesStore
      .setHouseholdRatio([...entries].sort((a, b) => a.from.localeCompare(b.from)))
      .subscribe({
        next: () => {
          this.saving.set(false);
          done?.();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.removing.set(null);
          this.error.set(
            saveFailureMessage(error, 'Hushållsandelen kunde inte sparas. Försök igen senare.'),
          );
        },
      });
  }

  /** A subcategory picked in the picker is shared 50/50 to begin with. */
  protected add(subcategoryId: number): void {
    this.saveShare(subcategoryId, 'half', () => this.picking.set(false));
  }

  /** Choosing Jag removes the row: Jag is what every unlisted subcategory already is. */
  protected setShare(subcategory: Subcategory, option: ShareOption): void {
    if ((this.subcategoryShares().get(subcategory.id) ?? 'me') === option) return;
    this.saveShare(
      subcategory.id,
      option,
      option === 'me'
        ? () => this.toast.show(`${subcategory.name} räknas som ${this.names().owner} igen`)
        : undefined,
    );
  }

  private saveShare(id: number, option: ShareOption, done?: () => void): void {
    this.saving.set(true);
    this.error.set(null);
    this.sharesStore.setSubcategoryShare(id, option).subscribe({
      next: () => {
        this.saving.set(false);
        done?.();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(
          (error as { status?: number }).status === 409
            ? 'Hushåll kan väljas först när en hushållsandel har ställts in.'
            : saveFailureMessage(error, 'Andelen kunde inte sparas. Försök igen senare.'),
        );
      },
    });
  }
}
