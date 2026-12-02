import {
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ShareOption, TransactionDetails } from '@bankapp/shared';
import { Callout } from '../callout/callout';
import { MoneyPipe } from '../formatting/money.pipe';
import { Names, possessive } from '../names';
import { OfflineDisabled } from '../offline/offline-disabled';
import { saveFailureMessage } from '../offline/offline.service';
import { ShareControl } from '../share-control/share-control';
import { householdPercentLabel, shareLabels } from '../share-display';
import { SharesStore } from '../stores/shares.store';
import { TransactionsStore } from '../stores/transactions.store';
import { ToastService } from '../toast/toast.service';

/** Said next to Andel: where the effective share comes from. */
const SHARE_SOURCES: Record<TransactionDetails['share']['source'], string> = {
  default: 'Standard',
  subcategory: 'Från underkategorin',
  account: 'Från kontot',
  transaction: 'Egen andel',
  purchase: 'Följer köpet',
};

/**
 * A transaction's share and the owner's and partner's parts of it, and the way to change it:
 * a card on the transaction page, a plain section in the Ändra sheet on Att granska. A kvittad
 * refund follows its purchases, so it cannot have its own.
 */
@Component({
  selector: 'app-share-section',
  imports: [Callout, MoneyPipe, OfflineDisabled, RouterLink, ShareControl],
  template: `
    @let t = details();
    <section
      data-share
      class="flex flex-col"
      [class.card]="framed()"
      [class.gap-4]="framed()"
      [class.gap-3]="!framed()"
      [class.p-4]="framed()"
      [class.sm:p-5]="framed()"
    >
      <div class="flex items-baseline justify-between gap-3">
        @if (framed()) {
          <h2 class="card-title">Andel</h2>
        } @else {
          <h3 class="card-title">Andel</h3>
        }
        <span data-share-source class="text-sm text-muted">{{ shareSource() }}</span>
      </div>
      <span data-share-name class="sr-only">{{ shareName() }}</span>
      @if (t.offsets.length === 1) {
        @let purchase = t.offsets[0]!.purchase;
        <a
          data-share-purchase
          [routerLink]="['/transaktioner', purchase.id]"
          class="text-sm font-medium text-accent [overflow-wrap:anywhere]"
        >
          {{ purchase.description }} →
        </a>
      } @else if (t.offsets.length > 1) {
        <p data-share-purchases class="text-sm text-muted">
          Varje kvittat belopp följer sitt köps andel.
        </p>
      } @else {
        <app-share-control
          [value]="t.share.option"
          [disabled]="saving()"
          [fullWidth]="true"
          [householdDisabled]="ratio() !== null && ratio()!.length === 0"
          (changed)="setShare($event)"
        />
      }
      <div class="flex h-2 overflow-hidden rounded-full bg-surface-3" role="presentation">
        <div
          data-share-bar
          class="bar-grow h-full bg-accent transition-[width] duration-500"
          [style.width.%]="sharePercent()"
        ></div>
      </div>
      <div class="flex justify-between gap-3 text-sm">
        <span class="flex flex-col">
          <span class="text-muted">{{ ownerPartLabel() }}</span>
          <span data-share-part class="amount">{{ t.ownerPart | money: t.amount.currency }}</span>
        </span>
        <span class="flex flex-col items-end">
          <span class="text-muted">{{ partnerPartLabel() }}</span>
          <span data-share-partner-part class="amount">{{
            partnerPart() | money: t.amount.currency
          }}</span>
        </span>
      </div>
      @if (removable() && t.offsets.length === 0 && t.share.source === 'transaction') {
        <button
          type="button"
          data-remove-share
          class="btn btn-ghost btn-sm self-start"
          [appOfflineDisabled]="saving()"
          (click)="setShare(null)"
        >
          Ta bort egen andel
        </button>
      }
      @if (error(); as message) {
        <app-callout data-share-error variant="danger">{{ message }}</app-callout>
      }
    </section>
  `,
})
export class ShareSection {
  private readonly store = inject(TransactionsStore);
  private readonly sharesStore = inject(SharesStore);
  private readonly toast = inject(ToastService);
  private readonly names = inject(Names).names;

  readonly details = input.required<TransactionDetails>();
  /** A card of its own on the transaction page; a plain section in a sheet. */
  readonly framed = input(true);
  /** Offers Ta bort egen andel. */
  readonly removable = input(true);
  /** The details with the saved share; the host shows them until it reads them again. */
  readonly changed = output<TransactionDetails>();

  private readonly id = computed(() => this.details().id);
  protected readonly saving = linkedSignal({ source: this.id, computation: () => false });
  protected readonly error = linkedSignal<number, string | null>({
    source: this.id,
    computation: () => null,
  });

  /** The household ratio; null until it is fetched or if that failed. Hushåll needs one. */
  protected readonly ratio = computed(() => this.sharesStore.householdRatio() ?? null);

  /** _Din del_ and _Partnerns del_, by name where the names are set. */
  protected readonly ownerPartLabel = computed(() => `${possessive(this.names(), 'owner')} del`);
  protected readonly partnerPartLabel = computed(
    () => `${possessive(this.names(), 'partner')} del`,
  );

  /** The effective share, named the way the options are: Hushåll shows its ratio. */
  protected readonly shareName = computed(() => {
    const share = this.details().share;
    return share.option === 'household'
      ? householdPercentLabel(share.percent)
      : shareLabels(this.names())[share.option];
  });

  protected readonly shareSource = computed(() => SHARE_SOURCES[this.details().share.source]);

  /**
   * The owner's percentage of the amount, for the bar: a refund offset against several
   * purchases has one share per offset amount, so it is what its owner's part comes to.
   */
  protected readonly sharePercent = computed(() => {
    const t = this.details();
    return t.offsets.length > 1 && t.amount.amount !== 0
      ? (t.ownerPart / t.amount.amount) * 100
      : t.share.percent;
  });

  /** What the partner bears of the amount, signed like the amount. */
  protected readonly partnerPart = computed(() => {
    const t = this.details();
    return Math.round((t.amount.amount - t.ownerPart) * 100) / 100 + 0;
  });

  constructor() {
    this.sharesStore.activate();
    inject(DestroyRef).onDestroy(() => this.sharesStore.deactivate());
  }

  /** Sets the transaction's own share; null removes it so the inherited share applies. */
  protected setShare(share: ShareOption | null): void {
    const details = this.details();
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.store.setShare(details.id, share).subscribe({
      next: (updated) => {
        this.changed.emit(updated);
        this.toast.show(share === null ? 'Egen andel togs bort' : 'Andelen sparades');
        this.saving.set(false);
      },
      error: (error: unknown) => {
        this.error.set(saveFailureMessage(error, 'Andelen kunde inte sparas. Försök igen.'));
        this.saving.set(false);
      },
    });
  }
}
