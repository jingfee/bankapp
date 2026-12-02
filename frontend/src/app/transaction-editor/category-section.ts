import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import type { Category, TransactionDetails } from '@bankapp/shared';
import { Callout } from '../callout/callout';
import { CategoriesService } from '../categories.service';
import { CategoryTiles } from '../category-tiles/category-tiles';
import { TransactionCategoryBadge } from '../category-icon/transaction-category-badge';
import { OfflineDisabled } from '../offline/offline-disabled';
import { Offline, saveFailureMessage } from '../offline/offline.service';
import { similarUpdatedNote } from '../similar-updated-note';
import { Skeleton } from '../skeleton/skeleton';
import { TransactionsStore } from '../stores/transactions.store';
import { ToastService } from '../toast/toast.service';

/**
 * A transaction's category, and the way to change it: shown as a card on the transaction page and
 * as a plain section in the Ändra sheet on Att granska. A kvittad refund follows its purchases,
 * so it cannot be changed here.
 */
@Component({
  selector: 'app-category-section',
  imports: [Callout, CategoryTiles, OfflineDisabled, Skeleton, TransactionCategoryBadge],
  template: `
    @let t = details();
    @let pending = t.status === 'pending';
    <section
      data-category
      class="flex flex-col"
      [class.card]="framed()"
      [class.gap-4]="framed()"
      [class.gap-3]="!framed()"
      [class.p-4]="framed()"
      [class.sm:p-5]="framed()"
    >
      @if (framed()) {
        <h2 class="card-title">Kategori</h2>
      } @else {
        <h3 class="card-title">Kategori</h3>
      }
      <div class="flex items-center gap-3">
        <app-transaction-category-badge [category]="t.category" [pending]="pending" [size]="40" />
        <span class="flex min-w-0 flex-1 flex-col">
          <span
            data-category-name
            class="font-medium [overflow-wrap:anywhere]"
            [class.text-muted]="t.category?.confirmed === false"
          >
            @if (t.category; as c) {
              {{ c.category.name }} / {{ c.subcategory.name }}
            } @else if (t.offsets.length > 1) {
              Flera kategorier
            } @else {
              Okategoriserad
            }
          </span>
        </span>
        @if (t.category?.confirmed === false) {
          <span data-category-guessed-note class="pill pill-guess">Gissad</span>
        }
        @if (t.offsets.length === 0) {
          <button
            type="button"
            data-category-button
            class="btn btn-secondary btn-sm"
            [attr.aria-expanded]="picking()"
            [appOfflineDisabled]="saving()"
            (click)="togglePicker()"
          >
            {{ picking() ? 'Stäng' : 'Ändra' }}
          </button>
        }
      </div>
      @if (t.category; as c) {
        @if (guessBar() && !c.confirmed && t.offsets.length === 0) {
          <div
            data-guess-bar
            class="flex items-center justify-between gap-3 rounded-xl border border-warning/30 bg-warning/10 px-4 py-3"
          >
            <span class="text-sm font-medium text-warning">Stämmer gissningen?</span>
            <button
              type="button"
              data-confirm-category
              class="btn btn-positive btn-sm"
              [appOfflineDisabled]="saving()"
              (click)="setCategory(c.subcategory.id, 'Kategorin bekräftades')"
            >
              Stämmer
            </button>
          </div>
        }
        @if (removable() && t.offsets.length === 0) {
          <button
            type="button"
            data-remove-category
            class="btn btn-ghost btn-sm self-start"
            [appOfflineDisabled]="saving()"
            (click)="setCategory(null, 'Kategorin togs bort')"
          >
            Ta bort kategori
          </button>
        }
      }
      @if (t.offsets.length === 1) {
        <p class="text-sm text-muted">Följer köpets kategori.</p>
      } @else if (t.offsets.length > 1) {
        <p class="text-sm text-muted">Varje kvittat belopp följer sitt köps kategori.</p>
      }
      @if (error(); as message) {
        <app-callout variant="danger">{{ message }}</app-callout>
      }
      @if (similarNote(); as note) {
        <p data-similar-updated aria-live="polite" class="text-sm text-muted">{{ note }}</p>
      }
      @if (picking()) {
        @if (categories(); as list) {
          <app-category-tiles
            [categories]="list"
            [current]="t.category?.subcategory?.id ?? null"
            [searchable]="searchable()"
            (picked)="setCategory($event, 'Kategorin sparades')"
          />
        } @else {
          <div aria-busy="true"><app-skeleton shape="card" /></div>
        }
      }
    </section>
  `,
})
export class CategorySection {
  private readonly store = inject(TransactionsStore);
  private readonly categoryList = inject(CategoriesService);
  private readonly toast = inject(ToastService);
  private readonly offline = inject(Offline);

  readonly details = input.required<TransactionDetails>();
  /** A card of its own on the transaction page; a plain section in a sheet. */
  readonly framed = input(true);
  /** Opens with the picker showing, as the Ändra sheet does. */
  readonly startPicking = input(false);
  /** Offers Stämmer for a guess. */
  readonly guessBar = input(true);
  /** Offers Ta bort kategori. */
  readonly removable = input(true);
  /** Puts a search field above the category tiles. */
  readonly searchable = input(false);
  /** The details with the saved category; the host shows them until it reads them again. */
  readonly changed = output<TransactionDetails>();

  private readonly id = computed(() => this.details().id);
  /** Each starts afresh for another transaction. */
  protected readonly picking = linkedSignal({
    source: this.id,
    computation: () => untracked(() => this.startPicking() && this.details().offsets.length === 0),
  });
  protected readonly saving = linkedSignal({ source: this.id, computation: () => false });
  protected readonly error = linkedSignal<number, string | null>({
    source: this.id,
    computation: () => null,
  });
  protected readonly similarNote = linkedSignal<number, string | null>({
    source: this.id,
    computation: () => null,
  });
  /** Fetched the first time the picker opens. */
  protected readonly categories = signal<Category[] | null>(null);
  private loadingCategories = false;

  constructor() {
    // A picker left open when the app goes offline closes: a change cannot be made from it.
    effect(() => {
      if (this.offline.isOffline()) untracked(() => this.picking.set(false));
    });
    // The picker can be open from the start, so the categories are fetched once it is.
    effect(() => {
      if (this.picking()) untracked(() => this.loadCategories());
    });
  }

  protected togglePicker(): void {
    this.picking.update((open) => !open);
    this.error.set(null);
  }

  private loadCategories(): void {
    if (this.categories() !== null || this.loadingCategories) return;
    this.loadingCategories = true;
    this.categoryList.list().subscribe({
      next: (list) => {
        this.categories.set(list);
        this.loadingCategories = false;
      },
      error: () => {
        this.picking.set(false);
        this.error.set('Kategorierna kunde inte hämtas. Försök igen senare.');
        this.loadingCategories = false;
      },
    });
  }

  /** Saves the owner's choice as a confirmed category; null makes the transaction uncategorised. */
  protected setCategory(subcategoryId: number | null, saved: string): void {
    const details = this.details();
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.similarNote.set(null);
    this.store.setCategory(details.id, subcategoryId).subscribe({
      next: ({ category, updatedSimilar }) => {
        this.changed.emit({ ...details, category });
        this.similarNote.set(similarUpdatedNote(updatedSimilar));
        this.toast.show(saved);
        this.picking.set(false);
        this.saving.set(false);
      },
      error: (error: unknown) => {
        this.error.set(saveFailureMessage(error, 'Kategorin kunde inte sparas. Försök igen.'));
        this.saving.set(false);
      },
    });
  }
}
