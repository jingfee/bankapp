import {
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  signal,
  type OnInit,
} from '@angular/core';
import type { OffsetAmountRequest, OffsetCandidate, TransactionDetails } from '@bankapp/shared';
import type { Subscription } from 'rxjs';
import { Callout } from '../callout/callout';
import { formatAmountInput, parseAmount } from '../formatting/amount';
import { MoneyPipe } from '../formatting/money.pipe';
import { ShortDatePipe } from '../formatting/short-date.pipe';
import { Icon } from '../icon/icon';
import { saveFailureMessage } from '../offline/offline.service';
import { Skeleton } from '../skeleton/skeleton';
import { TransactionsStore } from '../stores/transactions.store';
import { offsetStatus, pick, unpick, type OffsetPick } from './offset-picks';

/**
 * Picking the purchases a refund pays back, each with its offset amount (ADR 0019). It is the
 * body of the Kvitta mot köp sheet on the transaction page and a step of the Ändra sheet on Att
 * granska; the host puts Spara in its footer and calls `save()`, which is allowed while `valid`.
 */
@Component({
  selector: 'app-offset-picker',
  imports: [Callout, Icon, MoneyPipe, ShortDatePipe, Skeleton],
  host: { class: 'contents' },
  template: `
    @let t = details();
    @if (picks().length > 0) {
      <section data-offset-picks class="flex shrink-0 flex-col gap-3">
        <h3 class="text-sm font-medium text-muted">Kvittat belopp</h3>
        <ul class="flex flex-col gap-4">
          @for (p of picks(); track p.purchase.id) {
            <li [attr.data-offset-pick]="p.purchase.id" class="flex flex-col gap-1.5">
              <span class="flex items-start gap-2">
                <span
                  class="line-clamp-2 min-w-0 flex-1 pt-1.5 font-medium [overflow-wrap:anywhere]"
                  [title]="p.purchase.description"
                  >{{ p.purchase.description }}</span
                >
                <button
                  type="button"
                  class="btn btn-ghost btn-sm shrink-0"
                  [attr.data-offset-unpick]="p.purchase.id"
                  [attr.aria-label]="'Ta bort ' + p.purchase.description"
                  (click)="unpick(p.purchase.id)"
                >
                  <app-icon name="x" [size]="18" />
                </button>
              </span>
              <span class="flex items-center justify-between gap-3">
                @if (status().over.includes(p.purchase.id)) {
                  <span data-offset-over class="min-w-0 text-sm text-danger"
                    >Högst {{ p.remaining ?? 0 | money: t.amount.currency }}</span
                  >
                } @else {
                  <span class="min-w-0 text-sm text-muted"
                    >{{ p.purchase.date | shortDate }} ·
                    {{ p.purchase.amount.amount | money: p.purchase.amount.currency }}</span
                  >
                }
                <span class="field w-36 shrink-0">
                  <input
                    [attr.data-offset-input]="p.purchase.id"
                    type="text"
                    inputmode="decimal"
                    autocomplete="off"
                    class="field-control amount text-right"
                    [attr.aria-label]="'Kvittat belopp för ' + p.purchase.description"
                    [attr.aria-invalid]="status().over.includes(p.purchase.id)"
                    [value]="p.text"
                    (input)="setText(p.purchase.id, $any($event.target).value)"
                  />
                  <span class="field-suffix">kr</span>
                </span>
              </span>
            </li>
          }
        </ul>
        <p class="flex justify-between gap-3 border-t border-line pt-3 text-sm">
          <span class="text-muted">Kvar att fördela</span>
          <span
            data-offset-left
            class="amount font-medium"
            [class.text-danger]="status().left !== 0"
            >{{ status().left | money: t.amount.currency }}</span
          >
        </p>
      </section>
    }
    <div class="flex shrink-0 flex-col gap-3">
      @if (picks().length > 0) {
        <h3 class="text-sm font-medium text-muted">Lägg till köp</h3>
      }
      <label class="field">
        <app-icon class="field-icon" name="search" [size]="20" />
        <input
          data-offset-search
          data-autofocus
          type="search"
          placeholder="Sök köp"
          aria-label="Sök köp"
          autocomplete="off"
          class="field-control"
          [value]="search()"
          (input)="find($any($event.target).value)"
        />
        @if (search() !== '') {
          <button
            type="button"
            data-clear-offset-search
            aria-label="Rensa sökning"
            class="field-icon"
            (click)="find('')"
          >
            <app-icon name="x" />
          </button>
        }
      </label>
    </div>
    @if (loadFailed()) {
      <app-callout data-offset-load-error variant="danger" class="shrink-0"
        >Köpen kunde inte hämtas. Försök igen senare.</app-callout
      >
    } @else if (unpicked(); as candidates) {
      @if (candidates.length === 0) {
        <p data-offset-empty class="text-sm text-muted">
          {{ search().trim() ? 'Inga träffar' : 'Inga troliga köp. Sök efter ett.' }}
        </p>
      } @else {
        <ul class="flex shrink-0 flex-col gap-1">
          @for (candidate of candidates; track candidate.id) {
            <li>
              <button
                type="button"
                [attr.data-offset-candidate]="candidate.id"
                class="tx-row flex w-full items-center gap-3 rounded-xl bg-surface-2 px-3 py-2.5 text-left"
                (click)="add(candidate)"
              >
                <span class="flex min-w-0 flex-1 flex-col [overflow-wrap:anywhere]">
                  <span class="line-clamp-2 font-medium" [title]="candidate.description">{{
                    candidate.description
                  }}</span>
                  <span class="text-sm text-muted">{{ candidate.date | shortDate }}</span>
                </span>
                <span class="flex shrink-0 flex-col items-end">
                  <span class="amount">{{
                    candidate.amount.amount | money: candidate.amount.currency
                  }}</span>
                  @if (candidate.remaining < -candidate.amount.amount) {
                    <span data-offset-remaining class="amount text-sm text-muted"
                      >{{ candidate.remaining | money: candidate.amount.currency }} kvar</span
                    >
                  }
                </span>
                <app-icon class="shrink-0 text-muted" name="plus" [size]="20" />
              </button>
            </li>
          }
        </ul>
      }
    } @else {
      <div aria-busy="true" class="shrink-0"><app-skeleton [count]="3" /></div>
    }
    @if (error(); as message) {
      <app-callout data-offset-error variant="danger" class="shrink-0">{{ message }}</app-callout>
    }
  `,
})
export class OffsetPicker implements OnInit {
  private readonly store = inject(TransactionsStore);

  /** The refund. */
  readonly details = input.required<TransactionDetails>();
  /** The refund with its new kvittning. */
  readonly saved = output<TransactionDetails>();

  protected readonly search = signal('');
  /** Null while the candidates are being fetched. */
  protected readonly candidates = signal<OffsetCandidate[] | null>(null);
  protected readonly loadFailed = signal(false);
  /** The purchases picked, in the order picked, with their offset amounts. */
  protected readonly picks = signal<OffsetPick[]>([]);
  protected readonly error = signal<string | null>(null);
  readonly saving = signal(false);
  protected readonly status = computed(() =>
    offsetStatus(this.picks(), this.details().amount.amount),
  );
  /** Whether Spara may save what is picked; picking none removes the kvittning. */
  readonly valid = computed(() => this.status().valid);
  private candidateRequest: Subscription | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.candidateRequest?.unsubscribe());
  }

  /** Starts from the purchases the refund is offset against now. */
  ngOnInit(): void {
    this.picks.set(
      this.details().offsets.map(({ purchase, amount }) => ({
        purchase,
        remaining: null,
        text: formatAmountInput(amount.amount),
      })),
    );
    this.find('');
  }

  protected find(text: string): void {
    this.search.set(text);
    this.candidates.set(null);
    this.loadFailed.set(false);
    this.candidateRequest?.unsubscribe();
    this.candidateRequest = this.store.offsetCandidates(this.details().id, text).subscribe({
      next: ({ transactions }) => {
        this.candidates.set(transactions);
        // The purchases it is offset against come first, saying what is left of them.
        const remaining = new Map(transactions.map((c) => [c.id, c.remaining]));
        this.picks.update((picks) =>
          picks.map((p) => ({ ...p, remaining: remaining.get(p.purchase.id) ?? p.remaining })),
        );
      },
      error: () => this.loadFailed.set(true),
    });
  }

  /** The candidates not yet picked; the picked ones are listed with their amounts above. */
  protected readonly unpicked = computed(() => {
    const candidates = this.candidates();
    if (candidates === null) return null;
    const picked = new Set(this.picks().map((p) => p.purchase.id));
    return candidates.filter((c) => !picked.has(c.id));
  });

  /** Picks a purchase, prefilled with what is left of it (ADR 0019). */
  protected add(candidate: OffsetCandidate): void {
    const refund = this.details().amount.amount;
    this.picks.update((picks) =>
      pick(
        picks,
        {
          id: candidate.id,
          description: candidate.description,
          amount: candidate.amount,
          date: candidate.date,
        },
        candidate.remaining,
        refund,
      ),
    );
  }

  protected unpick(id: number): void {
    this.picks.update((picks) => unpick(picks, id));
  }

  protected setText(id: number, text: string): void {
    this.picks.update((picks) => picks.map((p) => (p.purchase.id === id ? { ...p, text } : p)));
  }

  /** Saves the picked offset amounts; none removes the kvittning. */
  save(): void {
    if (this.saving()) return;
    const offsets: OffsetAmountRequest[] = this.picks().map((p) => ({
      purchaseId: p.purchase.id,
      amount: parseAmount(p.text) ?? 0,
    }));
    // Enter in an amount submits the sheet; it saves only what Spara would.
    if (offsets.length > 0 && !this.valid()) return;
    this.saving.set(true);
    this.error.set(null);
    this.store.setOffset(this.details().id, offsets).subscribe({
      next: (updated) => {
        this.saving.set(false);
        this.saved.emit(updated);
      },
      error: (error: unknown) => {
        this.error.set(saveFailureMessage(error, 'Kvittningen kunde inte sparas. Försök igen.'));
        this.saving.set(false);
      },
    });
  }
}
