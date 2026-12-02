import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TransactionDetails } from '@bankapp/shared';
import { Callout } from '../callout/callout';
import { MoneyPipe } from '../formatting/money.pipe';
import { ShortDatePipe } from '../formatting/short-date.pipe';
import { OfflineDisabled } from '../offline/offline-disabled';
import { saveFailureMessage } from '../offline/offline.service';
import { TransactionsStore } from '../stores/transactions.store';
import { ToastService } from '../toast/toast.service';

/**
 * A refund's kvittning: the purchases it is offset against, with a way to change or remove it,
 * or, for money in that is not offset, a way to start one. Picking the purchases happens in
 * `app-offset-picker`, which the host opens on `edit`. Shows nothing for money out.
 */
@Component({
  selector: 'app-offset-section',
  imports: [Callout, MoneyPipe, OfflineDisabled, RouterLink, ShortDatePipe],
  template: `
    @let t = details();
    @if (t.offsets.length > 0) {
      <section
        data-offsets
        class="flex flex-col gap-3"
        [class.card]="framed()"
        [class.p-4]="framed()"
        [class.sm:p-5]="framed()"
      >
        @if (framed()) {
          <h2 class="card-title">{{ offsetsHeading() }}</h2>
        } @else {
          <h3 class="card-title">{{ offsetsHeading() }}</h3>
        }
        <ul class="flex flex-col gap-1">
          @for (offset of t.offsets; track offset.purchase.id) {
            <li>
              <a
                [attr.data-offsets-purchase]="offset.purchase.id"
                [routerLink]="['/transaktioner', offset.purchase.id]"
                class="tx-row flex justify-between gap-3 rounded-xl bg-surface-2 px-3 py-2.5"
              >
                <span class="flex min-w-0 flex-col">
                  <span class="font-medium [overflow-wrap:anywhere]">{{
                    offset.purchase.description
                  }}</span>
                  <span class="text-sm text-muted">
                    {{ offset.purchase.date | shortDate }} ·
                    {{ offset.category?.subcategory?.name ?? 'Okategoriserad' }}
                  </span>
                </span>
                <span class="flex shrink-0 flex-col items-end">
                  <span data-offset-amount class="amount text-positive">{{
                    offset.amount.amount | money: offset.amount.currency
                  }}</span>
                  @if (t.offsets.length > 1) {
                    <span class="amount text-sm text-muted"
                      >av
                      {{
                        offset.purchase.amount.amount | money: offset.purchase.amount.currency
                      }}</span
                    >
                  }
                </span>
              </a>
            </li>
          }
        </ul>
        <p class="text-sm text-muted">
          {{
            t.offsets.length === 1
              ? 'Räknas i köpets månad och följer köpets kategori.'
              : 'Varje kvittat belopp räknas i sitt köps månad, med köpets kategori och andel.'
          }}
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            data-edit-offset
            appOfflineDisabled
            class="btn btn-secondary btn-sm"
            aria-haspopup="dialog"
            (click)="edit.emit()"
          >
            Ändra kvittning
          </button>
          <button
            type="button"
            data-remove-offset
            class="btn btn-ghost btn-sm"
            [appOfflineDisabled]="saving()"
            (click)="remove()"
          >
            Ta bort kvittning
          </button>
        </div>
        @if (error(); as message) {
          <app-callout data-remove-offset-error variant="danger">{{ message }}</app-callout>
        }
      </section>
    } @else if (t.amount.amount > 0) {
      <section
        data-offset-picker
        class="flex flex-col gap-3"
        [class.card]="framed()"
        [class.p-4]="framed()"
        [class.sm:p-5]="framed()"
      >
        @if (framed()) {
          <h2 class="card-title">Återbetalning?</h2>
        } @else {
          <h3 class="card-title">Återbetalning?</h3>
        }
        @if (t.status === 'booked') {
          @if (!framed()) {
            <p class="text-sm text-muted">
              Betalar den tillbaka ett köp? Kvitta den, så får den köpets kategori.
            </p>
          }
          <button
            type="button"
            data-offset-toggle
            appOfflineDisabled
            class="btn btn-secondary btn-sm self-start"
            aria-haspopup="dialog"
            (click)="edit.emit()"
          >
            Kvitta mot köp
          </button>
        } @else {
          <p data-offset-pending class="text-sm text-muted">
            Kan kvittas mot ett köp när banken har bokfört den.
          </p>
        }
      </section>
    }
  `,
})
export class OffsetSection {
  private readonly store = inject(TransactionsStore);
  private readonly toast = inject(ToastService);

  readonly details = input.required<TransactionDetails>();
  /** A card of its own on the transaction page; a plain section in a sheet. */
  readonly framed = input(true);
  /** The owner wants to pick the purchases. */
  readonly edit = output<void>();
  /** The details once the kvittning is removed; the host shows them until it reads them again. */
  readonly changed = output<TransactionDetails>();

  private readonly id = computed(() => this.details().id);
  protected readonly saving = linkedSignal({ source: this.id, computation: () => false });
  protected readonly error = linkedSignal<number, string | null>({
    source: this.id,
    computation: () => null,
  });

  protected readonly offsetsHeading = computed(() => {
    const count = this.details().offsets.length;
    return count === 1 ? 'Kvittad mot' : `Kvittad mot ${count} köp`;
  });

  /** Removes every link, ending the kvittning. */
  protected remove(): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.store.setOffset(this.details().id, []).subscribe({
      next: (updated) => {
        this.changed.emit(updated);
        this.toast.show('Kvittningen togs bort');
        this.saving.set(false);
      },
      error: (error: unknown) => {
        this.error.set(saveFailureMessage(error, 'Kvittningen kunde inte sparas. Försök igen.'));
        this.saving.set(false);
      },
    });
  }
}
