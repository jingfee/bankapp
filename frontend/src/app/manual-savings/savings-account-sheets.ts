import { ShortDatePipe } from '../formatting/short-date.pipe';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import type { BalanceEntry, ManualSavingsAccount } from '@bankapp/shared';
import type { Observable } from 'rxjs';
import { today } from '../dates';
import { Callout } from '../callout/callout';
import { Confirm } from '../confirm/confirm';
import { Menu, MenuItem } from '../menu/menu';
import { Sheet } from '../sheet/sheet';
import { Disclosure } from '../disclosure/disclosure';
import { DateField } from '../date-field/date-field';
import { formatAmountInput, parseAmount } from '../formatting/amount';
import { growthTone, signedMoney } from '../formatting/growth';
import { MoneyPipe } from '../formatting/money.pipe';
import { SavingsStore } from '../stores/savings.store';
import { OfflineDisabled } from '../offline/offline-disabled';
import { saveFailureMessage } from '../offline/offline.service';

/** How many entries of the newest year the history sheet shows before "Visa N till". */
const LATEST_ENTRIES = 3;

/**
 * The sheets for the savings accounts kept by hand, such as an ISK: add and rename an account,
 * close, reopen or delete it, write a balance entry, and an account's history. It draws nothing of its own;
 * the Sparande page opens them from the account rows.
 */
@Component({
  selector: 'app-savings-account-sheets',
  imports: [
    OfflineDisabled,
    ShortDatePipe,
    DateField,
    MoneyPipe,
    Callout,
    Confirm,
    Disclosure,
    NgTemplateOutlet,
    Menu,
    MenuItem,
    Sheet,
  ],
  template: `
    @if (historyAccount(); as account) {
      <app-sheet
        data-history-sheet
        [heading]="account.name"
        [dismissible]="!busy()"
        (closed)="closeHistory()"
      >
        <div class="flex items-start justify-between gap-3">
          <span data-history-institution class="text-sm text-muted">
            {{ account.institution ?? 'Sparkonto' }}
            @if (account.closedOn) {
              · <span data-closed>Avslutat {{ account.closedOn | shortDate }}</span>
            } @else if (account.balance === null) {
              · <span>Ingen saldonotering ännu</span>
            }
          </span>
          <app-menu [label]="'Åtgärder för ' + account.name">
            <button
              appMenuItem
              appOfflineDisabled
              type="button"
              data-rename
              (click)="startRename(account)"
            >
              Byt namn
            </button>
            @if (account.closedOn) {
              <button
                appMenuItem
                type="button"
                data-reopen
                [appOfflineDisabled]="busy()"
                (click)="reopen(account)"
              >
                Öppna igen
              </button>
              <button
                appMenuItem
                type="button"
                data-delete-account
                [danger]="true"
                [appOfflineDisabled]="busy()"
                (click)="deletingAccount.set(account)"
              >
                Ta bort helt…
              </button>
            } @else {
              <button
                appMenuItem
                type="button"
                data-close
                appOfflineDisabled
                (click)="closingId.set(account.id); closeDate.set(today())"
              >
                Avsluta…
              </button>
            }
          </app-menu>
        </div>

        @if (account.balance !== null) {
          <div class="flex gap-6">
            <div class="flex flex-col">
              <span class="eyebrow">Saldo</span>
              <span data-history-balance class="amount text-[21px]">{{
                account.balance | money
              }}</span>
            </div>
            @if (account.growth !== null) {
              <div class="flex flex-col">
                <span class="eyebrow">Utveckling</span>
                <span data-history-growth class="amount text-[21px]" [class]="tone(account.growth)">
                  {{ account.growthApproximate ? '≈ ' : '' }}{{ signed(account.growth) }}
                </span>
              </div>
            }
          </div>
        }

        @if (sparkline(); as line) {
          <svg
            data-history-sparkline
            viewBox="0 0 300 60"
            class="h-[60px] w-full"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <polygon [attr.points]="line.area" fill="var(--color-accent)" fill-opacity="0.18" />
            <polyline
              [attr.points]="line.points"
              fill="none"
              stroke="var(--color-accent)"
              stroke-width="2"
              vector-effect="non-scaling-stroke"
            />
          </svg>
        }

        @if (!account.closedOn) {
          <button
            type="button"
            data-history-new-entry
            appOfflineDisabled
            class="btn btn-primary"
            (click)="startEntry(account)"
          >
            + Ny saldonotering
          </button>
        }

        @if (failed(); as message) {
          <app-callout variant="danger">{{ message }}</app-callout>
        }

        @for (group of years(); track group.year; let first = $first) {
          @if (first) {
            <section [attr.data-entry-year]="group.year" class="flex flex-col gap-1">
              <h3 class="flex items-baseline justify-between gap-3 text-sm font-semibold">
                {{ group.year }}
                <span class="font-normal text-muted">{{ group.entries.length }} noteringar</span>
              </h3>
              <ng-container
                *ngTemplateOutlet="
                  entryList;
                  context: {
                    $implicit: account,
                    entries: showAllOfFirst() ? group.entries : group.entries.slice(0, LATEST),
                  }
                "
              />
              @if (!showAllOfFirst() && group.entries.length > LATEST) {
                <button
                  type="button"
                  data-show-more-entries
                  class="btn btn-ghost self-start"
                  (click)="showAllOfFirst.set(true)"
                >
                  Visa {{ group.entries.length - LATEST }} till
                </button>
              }
            </section>
          } @else {
            <app-disclosure
              [attr.data-entry-year]="group.year"
              [label]="group.year"
              [count]="group.entries.length"
            >
              <ng-container
                *ngTemplateOutlet="
                  entryList;
                  context: { $implicit: account, entries: group.entries }
                "
              />
            </app-disclosure>
          }
        }
        <ng-container sheet-footer>
          <button type="button" data-history-done class="btn btn-ghost" (click)="closeHistory()">
            Stäng
          </button>
        </ng-container>
      </app-sheet>
    }

    <ng-template #entryList let-account let-entries="entries">
      <ul class="flex flex-col divide-y divide-line text-sm" data-entries>
        @for (entry of entries; track entry.id) {
          <li class="flex items-center justify-between gap-3 py-2" data-entry>
            <span data-entry-day>{{ entry.date | shortDate }}</span>
            <span class="flex items-center gap-3">
              <span class="amount">{{ entry.balance | money }}</span>
              <span class="text-muted" data-entry-deposits-note>
                Insatt
                @if (entry.netDeposits !== null) {
                  <span class="amount">{{ entry.netDeposits | money }}</span>
                } @else {
                  –
                }
              </span>
              <app-menu [label]="'Åtgärder för saldonoteringen ' + (entry.date | shortDate)">
                <button
                  appMenuItem
                  type="button"
                  data-edit-entry
                  appOfflineDisabled
                  (click)="startEntry(account, entry)"
                >
                  Ändra
                </button>
                <button
                  appMenuItem
                  type="button"
                  data-delete-entry
                  [danger]="true"
                  [appOfflineDisabled]="busy()"
                  (click)="deleting.set({ account, entry })"
                >
                  Ta bort…
                </button>
              </app-menu>
            </span>
          </li>
        }
      </ul>
    </ng-template>

    @if (adding() || renamingAccount()) {
      <app-sheet
        data-account-form
        [heading]="renamingAccount() ? 'Byt namn' : 'Lägg till sparkonto'"
        [dismissible]="!busy()"
        (closed)="closeAccountForm()"
        (submitted)="saveAccount()"
      >
        <label class="flex flex-col gap-1 text-sm text-muted">
          Namn
          <span class="field"
            ><input
              data-account-name-input
              data-rename-input
              data-autofocus
              class="field-control"
              [value]="name()"
              (input)="name.set(value($event))"
          /></span>
        </label>
        <label class="flex flex-col gap-1 text-sm text-muted">
          Bank eller förvaltare (valfritt)
          <span class="field"
            ><input
              data-institution-input
              class="field-control"
              [value]="institution()"
              (input)="institution.set(value($event))"
          /></span>
        </label>
        @if (failed(); as message) {
          <app-callout variant="danger">{{ message }}</app-callout>
        }
        <ng-container sheet-footer>
          <button type="button" class="btn btn-ghost" (click)="closeAccountForm()">Avbryt</button>
          <button
            type="submit"
            data-save-account
            data-save-rename
            class="btn btn-primary flex-1"
            [appOfflineDisabled]="busy() || name().trim() === ''"
          >
            Spara
          </button>
        </ng-container>
      </app-sheet>
    }

    @if (closingAccount(); as account) {
      <app-sheet
        data-close-form
        [heading]="'Avsluta ' + account.name"
        [dismissible]="!busy()"
        (closed)="closingId.set(null)"
        (submitted)="close(account)"
      >
        <label class="flex flex-col gap-1 text-sm text-muted">
          Avslutat den
          <app-date-field [value]="closeDate()" (valueChange)="closeDate.set($event)" />
        </label>
        @if (failed(); as message) {
          <app-callout variant="danger">{{ message }}</app-callout>
        }
        <ng-container sheet-footer>
          <button type="button" class="btn btn-ghost" (click)="closingId.set(null)">Avbryt</button>
          <button
            type="submit"
            data-confirm-close
            class="btn btn-primary flex-1"
            [appOfflineDisabled]="busy() || closeDate() === ''"
          >
            Avsluta konto
          </button>
        </ng-container>
      </app-sheet>
    }

    @if (entryAccount(); as account) {
      <app-sheet
        data-entry-form
        [heading]="editingEntry() ? 'Ändra saldonotering' : 'Ny saldonotering'"
        [dismissible]="!busy()"
        (closed)="entryFormFor.set(null)"
        (submitted)="saveEntry(account)"
      >
        <label class="flex flex-col gap-1 text-sm text-muted">
          Datum
          <app-date-field
            data-entry-date
            [value]="entryDate()"
            (valueChange)="entryDate.set($event)"
          />
        </label>
        <label class="flex flex-col gap-1 text-sm text-muted">
          Saldo
          <span class="field">
            <input
              type="text"
              inputmode="decimal"
              data-entry-balance
              data-autofocus
              class="field-control"
              [value]="entryBalance()"
              (input)="entryBalance.set(value($event))"
            />
            <span class="field-suffix">kr</span>
          </span>
        </label>
        <label class="flex flex-col gap-1 text-sm text-muted">
          Insatt (valfritt)
          <span class="field">
            <input
              type="text"
              inputmode="decimal"
              data-entry-deposits
              class="field-control"
              [value]="entryDeposits()"
              (input)="entryDeposits.set(value($event))"
            />
            <span class="field-suffix">kr</span>
          </span>
          <span class="text-xs">Som det står hos banken</span>
        </label>
        @if (entryError(); as message) {
          <app-callout data-entry-error variant="danger">{{ message }}</app-callout>
        }
        <ng-container sheet-footer>
          <button
            type="button"
            data-cancel-entry
            class="btn btn-ghost"
            (click)="entryFormFor.set(null)"
          >
            Avbryt
          </button>
          <button
            type="submit"
            data-save-entry
            class="btn btn-primary flex-1"
            [appOfflineDisabled]="busy()"
          >
            Spara
          </button>
        </ng-container>
      </app-sheet>
    }

    @if (deletingAccount(); as account) {
      <app-confirm
        [heading]="'Ta bort ' + account.name + ' helt?'"
        message="Kontot och alla dess saldonoteringar raderas för alltid, även från tidigare månader i diagrammet. Det går inte att ångra."
        confirmLabel="Ta bort helt"
        [busy]="busy()"
        (confirmed)="deleteAccount(account)"
        (cancelled)="deletingAccount.set(null)"
      />
    }

    @if (deleting(); as pending) {
      <app-confirm
        heading="Ta bort saldonoteringen?"
        [message]="
          'Saldonoteringen ' +
          (pending.entry.date | shortDate) +
          ' på ' +
          pending.account.name +
          ' tas bort.'
        "
        confirmLabel="Ta bort"
        [busy]="busy()"
        (confirmed)="deleteEntry(pending.account, pending.entry)"
        (cancelled)="deleting.set(null)"
      />
    }
  `,
})
export class SavingsAccountSheets {
  private readonly store = inject(SavingsStore);
  private readonly read = this.store.manualSavings();
  protected readonly today = today;
  protected readonly tone = growthTone;
  protected readonly signed = signedMoney;
  protected readonly LATEST = LATEST_ENTRIES;

  /** The accounts as last fetched; the `savings` fact every change fires fetches them again. */
  protected readonly accounts = computed<ManualSavingsAccount[]>(
    () => this.read.value()?.accounts ?? [],
  );
  private readonly actionFailed = signal<string | null>(null);
  protected readonly failed = computed(
    () =>
      this.actionFailed() ??
      (this.read.failed() ? 'Sparkontona kunde inte hämtas. Försök igen senare.' : null),
  );
  protected readonly busy = signal(false);

  protected readonly historyId = signal<number | null>(null);
  /** Whether the newest year of the history shows every entry, not just the latest few. */
  protected readonly showAllOfFirst = signal(false);

  protected readonly adding = signal(false);
  protected readonly name = signal('');
  protected readonly institution = signal('');
  protected readonly renamingId = signal<number | null>(null);
  protected readonly closingId = signal<number | null>(null);
  protected readonly closeDate = signal(today());

  protected readonly entryFormFor = signal<number | null>(null);
  /** The entry being corrected, or null when a new one is being made. */
  protected readonly editingEntry = signal<BalanceEntry | null>(null);
  /** The closed account waiting for the owner to confirm deleting it for good. */
  protected readonly deletingAccount = signal<ManualSavingsAccount | null>(null);
  /** The entry waiting for the owner to confirm its removal. */
  protected readonly deleting = signal<{
    account: ManualSavingsAccount;
    entry: BalanceEntry;
  } | null>(null);

  protected readonly renamingAccount = computed(
    () => this.accounts().find((a) => a.id === this.renamingId()) ?? null,
  );
  protected readonly closingAccount = computed(
    () => this.accounts().find((a) => a.id === this.closingId()) ?? null,
  );
  protected readonly historyAccount = computed(
    () => this.accounts().find((a) => a.id === this.historyId()) ?? null,
  );
  /** The history's entries grouped by year, newest first (the entries arrive newest first). */
  protected readonly years = computed(() => {
    const groups: { year: string; entries: BalanceEntry[] }[] = [];
    for (const entry of this.historyAccount()?.entries ?? []) {
      const year = entry.date.slice(0, 4);
      const group = groups.find((g) => g.year === year);
      if (group) group.entries.push(entry);
      else groups.push({ year, entries: [entry] });
    }
    return groups;
  });
  /** The balance over time as a small area and line, oldest entry first; null without entries. */
  protected readonly sparkline = computed(() => {
    const balances = [...(this.historyAccount()?.entries ?? [])].reverse().map((e) => e.balance);
    if (balances.length === 0) return null;
    const low = Math.min(...balances);
    const span = Math.max(...balances) - low || 1;
    const last = Math.max(balances.length - 1, 1);
    // Padded so the line never touches the edge of the box.
    const pairs = balances.map((value, i) => {
      const x = balances.length === 1 ? (i === 0 ? 0 : 300) : (i / last) * 300;
      return `${x.toFixed(1)},${(52 - ((value - low) / span) * 44).toFixed(1)}`;
    });
    const points = balances.length === 1 ? [pairs[0]!, pairs[0]!.replace(/^[^,]+/, '300')] : pairs;
    return { points: points.join(' '), area: [...points, '300,60', '0,60'].join(' ') };
  });
  protected readonly entryAccount = computed(
    () => this.accounts().find((a) => a.id === this.entryFormFor()) ?? null,
  );
  protected readonly entryDate = signal(today());
  protected readonly entryBalance = signal('');
  protected readonly entryDeposits = signal('');
  protected readonly entryError = signal<string | null>(null);

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected createAccount(): void {
    this.run(
      this.store.create(this.request()),
      (created) => {
        this.adding.set(false);
        this.name.set('');
        this.institution.set('');
        this.startEntry(created);
      },
      'Kontot kunde inte sparas. Försök igen senare.',
    );
  }

  /** Opens the history sheet of the manual account with this id. */
  openHistory(id: number): void {
    this.showAllOfFirst.set(false);
    this.actionFailed.set(null);
    this.historyId.set(id);
  }

  protected closeHistory(): void {
    this.historyId.set(null);
    this.actionFailed.set(null);
  }

  /** Opens the entry form for a new balance entry on the manual account with this id. */
  openEntry(id: number): void {
    const account = this.accounts().find((a) => a.id === id);
    if (account) this.startEntry(account);
  }

  openAdd(): void {
    this.name.set('');
    this.institution.set('');
    this.renamingId.set(null);
    this.actionFailed.set(null);
    this.adding.set(true);
  }

  protected closeAccountForm(): void {
    this.name.set('');
    this.institution.set('');
    this.actionFailed.set(null);
    this.adding.set(false);
    this.renamingId.set(null);
  }

  /** The account sheet adds a new account, or renames the one it was opened for. */
  protected saveAccount(): void {
    const account = this.renamingAccount();
    if (account === null) this.createAccount();
    else this.rename(account);
  }

  protected startRename(account: ManualSavingsAccount): void {
    this.name.set(account.name);
    this.institution.set(account.institution ?? '');
    this.adding.set(false);
    this.actionFailed.set(null);
    this.renamingId.set(account.id);
  }

  protected rename(account: ManualSavingsAccount): void {
    this.run(
      this.store.rename(account.id, this.request()),
      () => {
        this.renamingId.set(null);
      },
      'Namnet kunde inte sparas. Försök igen senare.',
    );
  }

  protected close(account: ManualSavingsAccount): void {
    this.run(
      this.store.close(account.id, { date: this.closeDate() }),
      () => {
        this.closingId.set(null);
        if (this.entryFormFor() === account.id) this.entryFormFor.set(null);
      },
      'Kontot kunde inte avslutas. Försök igen senare.',
    );
  }

  protected reopen(account: ManualSavingsAccount): void {
    this.run(
      this.store.reopen(account.id),
      () => undefined,
      'Kontot kunde inte öppnas igen. Försök igen senare.',
    );
  }

  protected deleteAccount(account: ManualSavingsAccount): void {
    this.run(
      this.store.delete(account.id),
      () => {
        this.deletingAccount.set(null);
        this.closeHistory();
      },
      'Kontot kunde inte tas bort. Försök igen senare.',
      () => this.deletingAccount.set(null),
    );
  }

  /** Opens the entry form for a new entry, or for correcting `entry`. */
  protected startEntry(account: ManualSavingsAccount, entry: BalanceEntry | null = null): void {
    this.editingEntry.set(entry);
    this.entryError.set(null);
    this.entryDate.set(entry?.date ?? today());
    this.entryBalance.set(entry ? formatAmountInput(entry.balance) : '');
    this.entryDeposits.set(entry?.netDeposits != null ? formatAmountInput(entry.netDeposits) : '');
    this.entryFormFor.set(account.id);
  }

  protected saveEntry(account: ManualSavingsAccount): void {
    const balance = parseAmount(this.entryBalance());
    const depositsText = this.entryDeposits().trim();
    const netDeposits = depositsText === '' ? null : parseAmount(depositsText);
    if (balance === null) {
      this.entryError.set('Ange saldot som ett belopp, t.ex. 409 500.');
      return;
    }
    if (depositsText !== '' && netDeposits === null) {
      this.entryError.set('Ange insatt som ett belopp, eller lämna det tomt.');
      return;
    }
    if (this.entryDate() === '') {
      this.entryError.set('Ange ett datum.');
      return;
    }
    if (this.entryDate() > today()) {
      this.entryError.set('Datumet kan inte vara i framtiden.');
      return;
    }
    this.entryError.set(null);
    const request = { date: this.entryDate(), balance, netDeposits };
    const editing = this.editingEntry();
    this.busy.set(true);
    (editing
      ? this.store.updateEntry(account.id, editing.id, request)
      : this.store.addEntry(account.id, request)
    ).subscribe({
      next: () => {
        this.busy.set(false);
        this.entryFormFor.set(null);
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.entryError.set(
          (error as { status?: number }).status === 409
            ? 'Det finns redan en saldonotering för det datumet.'
            : saveFailureMessage(error, 'Saldonoteringen kunde inte sparas. Försök igen senare.'),
        );
      },
    });
  }

  protected deleteEntry(account: ManualSavingsAccount, entry: BalanceEntry): void {
    this.run(
      this.store.deleteEntry(account.id, entry.id),
      () => {
        this.deleting.set(null);
      },
      'Saldonoteringen kunde inte tas bort. Försök igen senare.',
      () => this.deleting.set(null),
    );
  }

  private request() {
    return { name: this.name().trim(), institution: this.institution().trim() || null };
  }

  private run<T>(
    call: Observable<T>,
    done: (result: T) => void,
    message: string,
    failedToo?: () => void,
  ): void {
    this.busy.set(true);
    this.actionFailed.set(null);
    call.subscribe({
      next: (result) => {
        this.busy.set(false);
        done(result);
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.actionFailed.set(saveFailureMessage(error, message));
        failedToo?.();
      },
    });
  }
}
