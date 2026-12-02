import { Location, formatNumber } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  computed,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import type { AccountType, Money, TransactionDetails } from '@bankapp/shared';
import { Callout } from '../../callout/callout';
import { ReadFailed } from '../../offline/not-saved';
import { Confirm } from '../../confirm/confirm';
import { Menu, MenuItem } from '../../menu/menu';
import { Sheet } from '../../sheet/sheet';
import { ShortDatePipe } from '../../formatting/short-date.pipe';
import { ManualTransactionSheet } from '../../manual-transaction-sheet/manual-transaction-sheet';
import { TransactionCategoryBadge } from '../../category-icon/transaction-category-badge';
import { DateHeadingPipe } from '../../formatting/date-heading.pipe';
import { APP_LOCALE } from '../../formatting/locale';
import { Disclosure } from '../../disclosure/disclosure';
import { Skeleton } from '../../skeleton/skeleton';
import { MoneyPipe } from '../../formatting/money.pipe';
import { SharesStore } from '../../stores/shares.store';
import { Names } from '../../names';
import { MANUAL_LABEL, paidByLabel, shareLabels } from '../../share-display';
import { ToastService } from '../../toast/toast.service';
import { TransactionsStore } from '../../stores/transactions.store';
import { Page } from '../../page/page';
import { OfflineDisabled } from '../../offline/offline-disabled';
import { cameFromReview } from '../../review-origin';
import { CategorySection } from '../../transaction-editor/category-section';
import { OffsetPicker } from '../../transaction-editor/offset-picker';
import { OffsetSection } from '../../transaction-editor/offset-section';
import { ShareSection } from '../../transaction-editor/share-section';

type State =
  { status: 'loading' | 'failed' | 'gone' } | { status: 'ready'; details: TransactionDetails };

interface BackTarget {
  label: string;
  url: string;
}

interface Field {
  label: string;
  /** Marks the cell in tests and styling. */
  key: string;
  value: string;
}

const ACCOUNT_TYPES: Record<AccountType, string> = {
  payment: 'Betalkonto',
  savings: 'Sparkonto',
  card: 'Kortkonto',
};

/** The bank's currency code is not ours to trust: an unknown one is shown as sent. */
function formatOriginal({ amount, currency }: Money): string {
  try {
    return new Intl.NumberFormat(APP_LOCALE, { style: 'currency', currency }).format(amount);
  } catch {
    return `${formatNumber(amount, APP_LOCALE, '1.2-2')} ${currency}`;
  }
}

@Component({
  selector: 'app-transaction-details-page',
  imports: [
    ReadFailed,
    OfflineDisabled,
    Page,
    RouterLink,
    MoneyPipe,
    TransactionCategoryBadge,
    ManualTransactionSheet,
    Callout,
    Disclosure,
    Skeleton,
    Confirm,
    Menu,
    MenuItem,
    Sheet,
    ShortDatePipe,
    CategorySection,
    ShareSection,
    OffsetSection,
    OffsetPicker,
  ],
  template: `
    <app-page
      [fetchedAt]="fetchedAt()"
      [title]="state().status === 'gone' ? 'Transaktionen finns inte längre' : undefined"
    >
      <button page-back type="button" data-back class="btn btn-ghost btn-sm" (click)="back()">
        ← {{ backTo.label }}
      </button>
      @switch (state().status) {
        @case ('loading') {
          <div aria-busy="true" class="flex flex-col gap-5">
            <app-skeleton shape="card" />
            <app-skeleton shape="card" />
          </div>
        }
        @case ('gone') {
          <a routerLink="/transaktioner" class="font-medium text-accent">Till transaktionerna →</a>
        }
        @case ('failed') {
          <app-read-failed>Transaktionen kunde inte hämtas. Försök igen senare.</app-read-failed>
          <a routerLink="/transaktioner" class="font-medium text-accent">Till transaktionerna →</a>
        }
        @default {
          @if (details(); as t) {
            @let pending = t.status === 'pending';
            <div class="stagger grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_420px]">
              <div class="flex min-w-0 flex-col gap-5">
                <section data-summary class="card flex flex-col gap-5 p-5 sm:p-6">
                  <div class="flex items-start gap-4">
                    <app-transaction-category-badge
                      class="shrink-0"
                      [category]="t.category"
                      [pending]="pending"
                      [size]="60"
                    />
                    <h1 data-description class="page-title min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {{ t.description || 'Transaktion' }}
                    </h1>
                    @if (t.account === null) {
                      <app-menu data-manual-actions label="Åtgärder för transaktionen">
                        <a
                          appMenuItem
                          appOfflineDisabled
                          data-edit
                          [routerLink]="['/transaktioner', t.id, 'redigera']"
                          >Redigera</a
                        >
                        <button
                          appMenuItem
                          type="button"
                          data-delete
                          appOfflineDisabled
                          [danger]="true"
                          (click)="confirmingDelete.set(true)"
                        >
                          Ta bort…
                        </button>
                      </app-menu>
                    }
                  </div>
                  <p
                    data-amount
                    class="amount text-4xl [overflow-wrap:anywhere] sm:text-[44px] sm:leading-tight"
                    [class.text-positive]="t.amount.amount > 0 && !pending"
                    [class.text-pending]="pending"
                  >
                    {{ t.amount.amount | money: t.amount.currency }}
                  </p>
                  <div data-pills class="flex flex-wrap gap-2">
                    <span
                      data-status-pill
                      class="pill"
                      [class.pill-neutral]="!pending"
                      [class.pill-pending]="pending"
                      >{{ pending ? 'Reserverad' : 'Bokförd' }}</span
                    >
                    @if (sharedLabel(); as label) {
                      <span data-share-pill class="pill pill-neutral">Delad · {{ label }}</span>
                    }
                    @if (t.account === null) {
                      <span data-manual-pill class="pill pill-accent">{{ manualLabel }}</span>
                    }
                  </div>
                  @if (pending) {
                    <p
                      data-pending-note
                      class="rounded-xl border border-pending/30 bg-pending/10 px-4 py-3 text-sm text-pending"
                    >
                      Reserverad – banken har inte bokfört köpet än. Beloppet kan ändras.
                    </p>
                  }
                  <dl
                    class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-3 border-t border-line pt-5 text-[15px]"
                  >
                    @for (field of fields(); track field.key) {
                      <dt class="text-muted">{{ field.label }}</dt>
                      <dd [attr.data-field]="field.key" class="text-right [overflow-wrap:anywhere]">
                        {{ field.value }}
                      </dd>
                    }
                  </dl>
                  @if (deleteError()) {
                    <app-callout variant="danger"
                      >Transaktionen kunde inte tas bort. Försök igen.</app-callout
                    >
                  }
                </section>
              </div>

              <div class="flex min-w-0 flex-col gap-5">
                <app-category-section [details]="t" (changed)="edited.set($event)" />

                <app-share-section [details]="t" (changed)="edited.set($event)" />

                <app-offset-section
                  [details]="t"
                  (edit)="offsetting.set(true)"
                  (changed)="edited.set($event)"
                />

                @if (t.refunds.length > 0 && t.netAmount; as net) {
                  <section data-refunds class="card flex flex-col gap-3 p-4 sm:p-5">
                    <h2 class="card-title">Kvitterat av</h2>
                    <ul class="flex flex-col gap-1">
                      @for (item of t.refunds; track item.refund.id) {
                        <li>
                          <a
                            [attr.data-refund]="item.refund.id"
                            [routerLink]="['/transaktioner', item.refund.id]"
                            class="tx-row flex justify-between gap-3 rounded-xl bg-surface-2 px-3 py-2.5"
                          >
                            <span class="flex min-w-0 flex-col">
                              <span class="font-medium [overflow-wrap:anywhere]">{{
                                item.refund.description
                              }}</span>
                              <span class="text-sm text-muted">{{
                                item.refund.date | shortDate
                              }}</span>
                            </span>
                            <span class="flex shrink-0 flex-col items-end">
                              <span class="amount text-positive">{{
                                item.amount.amount | money: item.amount.currency
                              }}</span>
                              @if (item.amount.amount !== item.refund.amount.amount) {
                                <span class="amount text-sm text-muted"
                                  >av
                                  {{
                                    item.refund.amount.amount | money: item.refund.amount.currency
                                  }}</span
                                >
                              }
                            </span>
                          </a>
                        </li>
                      }
                    </ul>
                    <p class="flex justify-between border-t border-line pt-3 font-medium">
                      <span>Netto</span>
                      <span data-net-amount class="amount">{{
                        net.amount | money: net.currency
                      }}</span>
                    </p>
                  </section>
                }
              </div>
            </div>
            @if (t.account !== null) {
              <div class="card p-4 sm:p-5">
                <app-disclosure data-raw label="Rådata" [title]="true">
                  <pre data-raw-json class="overflow-x-auto text-sm select-all">{{
                    rawJson()
                  }}</pre>
                </app-disclosure>
              </div>
            }
          }
        }
      }
    </app-page>

    @if (confirmingDelete() && details(); as t) {
      <app-confirm
        heading="Ta bort transaktionen?"
        message="Transaktionen tas bort för gott."
        confirmLabel="Ta bort"
        [busy]="saving()"
        (confirmed)="deleteManual(t.id)"
        (cancelled)="confirmingDelete.set(false)"
      />
    }

    @if (offsetting() && details(); as t) {
      <app-sheet
        heading="Kvitta mot köp"
        [dismissible]="!offsetSaving()"
        (closed)="offsetting.set(false)"
        (submitted)="offsetPicker()?.save()"
      >
        <app-offset-picker [details]="t" (saved)="onOffsetSaved($event)" />
        <ng-container sheet-footer>
          <button
            type="button"
            data-offset-cancel
            class="btn btn-ghost"
            [disabled]="offsetSaving()"
            (click)="offsetting.set(false)"
          >
            Avbryt
          </button>
          <button
            type="submit"
            data-offset-save
            class="btn btn-primary flex-1"
            [appOfflineDisabled]="offsetSaving() || !offsetValid()"
          >
            Spara kvittning
          </button>
        </ng-container>
      </app-sheet>
    }

    @if (editing()) {
      <app-manual-transaction-sheet
        [transactionId]="id()"
        (saved)="onEdited()"
        (closed)="closeEditor()"
      />
    }
  `,
})
export class TransactionDetailsPage {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly transactionsStore = inject(TransactionsStore);
  private readonly sharesStore = inject(SharesStore);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly names = inject(Names).names;

  /** The id in the URL; `/transaktioner/:id/redigera` opens the edit form over the page. */
  protected readonly id = toSignal(this.route.paramMap.pipe(map((params) => params.get('id'))), {
    initialValue: null,
  });
  protected readonly editing = toSignal(
    this.route.url.pipe(map((segments) => segments.at(-1)?.path === 'redigera')),
    { initialValue: false },
  );

  /**
   * Where Back goes when there is no history to step back in, and what it says: Att granska
   * when the owner opened the transaction from there, else the transaction list.
   */
  protected readonly backTo: BackTarget = cameFromReview(
    this.router.getCurrentNavigation()?.extras.state ?? this.location.getState(),
  )
    ? { label: 'Att granska', url: '/granska' }
    : { label: 'Transaktioner', url: '/transaktioner' };

  protected readonly confirmingDelete = signal(false);
  protected readonly deleteError = signal(false);
  protected readonly saving = signal(false);
  protected readonly manualLabel = MANUAL_LABEL;

  protected readonly offsetting = signal(false);
  protected readonly offsetPicker = viewChild(OffsetPicker);
  protected readonly offsetSaving = computed(() => this.offsetPicker()?.saving() ?? false);
  protected readonly offsetValid = computed(() => this.offsetPicker()?.valid() ?? false);

  private readonly read = this.transactionsStore.details(computed(() => this.id() ?? undefined));
  /** When the device fetched what the page shows; the page says so while offline. */
  protected readonly fetchedAt = computed(() => [
    this.read.fetchedAt(),
    this.sharesStore.fetchedAt(),
  ]);
  /**
   * What a change answered with, shown until the read has fetched again. It is dropped when the
   * read's value changes, which includes moving to another transaction.
   */
  protected readonly edited = linkedSignal<
    TransactionDetails | undefined,
    TransactionDetails | null
  >({
    source: this.read.value,
    computation: () => null,
  });
  protected readonly state = computed<State>(() => {
    const details = this.edited() ?? this.read.value();
    if (details !== undefined && details !== null) return { status: 'ready', details };
    if (!this.read.failed()) return { status: 'loading' };
    const error = this.read.error();
    return {
      status: error instanceof HttpErrorResponse && error.status === 404 ? 'gone' : 'failed',
    };
  });
  protected readonly details = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.details : null;
  });

  /** The fields shown above the dates, left out when the bank did not send them. */
  protected readonly fields = computed<Field[]>(() => {
    const t = this.details();
    if (t === null) return [];
    const fields: Field[] = [];
    const day = new DateHeadingPipe();
    if (t.transactionDate) {
      fields.push({
        label: 'Transaktionsdatum',
        key: 'transactionDate',
        value: day.transform(t.transactionDate),
      });
    }
    if (t.bookingDate) {
      fields.push({
        label: 'Bokföringsdatum',
        key: 'bookingDate',
        value: day.transform(t.bookingDate),
      });
    }
    if (t.account !== null) fields.push({ label: 'Bank', key: 'bank', value: t.account.bank });
    fields.push({
      label: 'Konto',
      key: 'account',
      value:
        t.account === null ? MANUAL_LABEL : `${t.account.name} (${ACCOUNT_TYPES[t.account.type]})`,
    });
    fields.push({
      label: 'Betald av',
      key: 'paidBy',
      value: paidByLabel(t.paidBy, this.names()),
    });
    if (t.counterparty)
      fields.push({ label: 'Motpart', key: 'counterparty', value: t.counterparty });
    if (t.originalAmount) {
      fields.push({
        label: 'Ursprungligt belopp',
        key: 'originalAmount',
        value: formatOriginal(t.originalAmount),
      });
    }
    if (t.exchangeRate !== null) {
      fields.push({
        label: 'Växelkurs',
        key: 'exchangeRate',
        value: formatNumber(t.exchangeRate, APP_LOCALE, '1.0-6'),
      });
    }
    if (t.remittanceInformation.length > 0) {
      fields.push({
        label: 'Meddelande',
        key: 'remittanceInformation',
        value: t.remittanceInformation.join(' '),
      });
    }
    if (t.referenceNumber) {
      fields.push({ label: 'Referens', key: 'referenceNumber', value: t.referenceNumber });
    }
    if (t.note) fields.push({ label: 'Notering', key: 'note', value: t.note });
    return fields;
  });

  /** The stored raw JSON, indented; as stored if it somehow is not JSON. */
  protected readonly rawJson = computed(() => {
    const raw = this.details()?.raw ?? '';
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  });

  constructor() {
    this.sharesStore.activate();
    inject(DestroyRef).onDestroy(() => this.sharesStore.deactivate());
    // Following a link to the linked purchase or refund keeps this page and changes the id.
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(() => {
      this.saving.set(false);
      this.offsetting.set(false);
    });
  }

  protected closeEditor(): void {
    void this.router.navigate(['/transaktioner', this.id()]);
  }

  /** The edit is a `transactions` fact, so the read fetches the details again itself. */
  protected onEdited(): void {
    this.toast.show('Transaktionen sparades');
    this.closeEditor();
  }

  /** The share named in the *Delad* pill; null while the transaction is the owner's alone. */
  protected readonly sharedLabel = computed(() => {
    const share = this.details()?.share;
    if (share === undefined || share.option === 'me') return null;
    return shareLabels(this.names())[share.option];
  });

  protected onOffsetSaved(updated: TransactionDetails): void {
    this.edited.set(updated);
    this.toast.show(
      updated.offsets.length === 0 ? 'Kvittningen togs bort' : 'Kvittningen sparades',
    );
    this.offsetting.set(false);
  }

  /** Deletes a manual transaction and returns to the list. */
  protected deleteManual(id: number): void {
    this.saving.set(true);
    this.deleteError.set(false);
    this.transactionsStore.deleteManual(id).subscribe({
      next: () => {
        this.toast.show('Transaktionen togs bort');
        void this.router.navigateByUrl('/transaktioner');
      },
      error: () => {
        this.deleteError.set(true);
        this.confirmingDelete.set(false);
        this.saving.set(false);
      },
    });
  }

  /** Steps back in history when the owner came from inside the app, so the list keeps its scroll position. */
  protected back(): void {
    if (this.router.lastSuccessfulNavigation()?.previousNavigation) this.location.back();
    else void this.router.navigateByUrl(this.backTo.url);
  }
}
