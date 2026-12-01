import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  DestroyRef,
  type ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { trapFocus } from '../focus-trap';
import { registerOverlay } from '../overlays';
import { isPhone } from '../phone';
import { Sheet } from '../sheet/sheet';

const MONTHS = 'jan feb mar apr maj jun jul aug sep okt nov dec'.split(' ');

interface MonthOption {
  /** `YYYY-MM`. */
  value: string;
  label: string;
  disabled: boolean;
}

/**
 * A month title that is itself the button that picks another month: a popover under the title on
 * desktop and a sheet on phones, with the year's twelve months and _Denna månad_. Months before
 * `first` and after `current` cannot be picked. Escape and a click outside close it, and focus
 * returns to the title. The content is the title's text; it takes the font of what it sits in.
 */
@Component({
  selector: 'app-month-picker',
  imports: [NgTemplateOutlet, Sheet],
  host: { class: 'relative inline-block', '(document:keydown.escape)': 'onEscape()' },
  template: `
    <button
      #title
      type="button"
      data-month-title
      class="rounded-xl px-2.5 py-1 whitespace-nowrap capitalize hover:bg-surface-2"
      aria-haspopup="dialog"
      [attr.aria-expanded]="mode() !== null"
      (click)="toggle()"
    >
      <ng-content />
    </button>

    @switch (mode()) {
      @case ('popover') {
        <button
          type="button"
          data-month-picker-backdrop
          tabindex="-1"
          aria-hidden="true"
          class="fixed inset-0 z-50 cursor-default"
          (click)="close()"
        ></button>
        <div
          #popover
          role="dialog"
          aria-modal="true"
          aria-label="Välj månad"
          tabindex="-1"
          class="absolute top-full left-0 z-50 mt-1 w-72 rounded-[14px] border border-line-strong bg-surface-1 p-3.5 text-left font-sans text-base font-normal tracking-normal whitespace-normal normal-case shadow-2xl"
          (keydown)="trapTab($event, popover)"
        >
          <ng-container [ngTemplateOutlet]="picker" />
        </div>
      }
      @case ('sheet') {
        <app-sheet heading="Välj månad" size="small" (closed)="close()">
          <ng-container [ngTemplateOutlet]="picker" />
        </app-sheet>
      }
    }

    <ng-template #picker>
      <div #content data-month-picker class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <button
            type="button"
            data-previous-year
            aria-label="Föregående år"
            class="btn btn-ghost size-10 px-0 text-2xl"
            [disabled]="!canGoBack()"
            (click)="stepYear(-1)"
          >
            ‹
          </button>
          <span data-year class="card-title" aria-live="polite">{{ year() }}</span>
          <button
            type="button"
            data-next-year
            aria-label="Nästa år"
            class="btn btn-ghost size-10 px-0 text-2xl"
            [disabled]="!canGoForward()"
            (click)="stepYear(1)"
          >
            ›
          </button>
        </div>
        <div class="grid grid-cols-3 gap-1.5">
          @for (option of options(); track option.value) {
            <button
              type="button"
              class="month-option"
              [class.month-option-current]="option.value === current()"
              [attr.data-pick]="option.value"
              [attr.aria-pressed]="option.value === month()"
              [attr.aria-current]="option.value === current() ? 'date' : null"
              [disabled]="option.disabled"
              (click)="pick(option.value)"
            >
              {{ option.label }}
            </button>
          }
        </div>
        <button
          type="button"
          data-this-month
          class="btn btn-ghost btn-sm self-end"
          (click)="pick(current())"
        >
          Denna månad
        </button>
      </div>
    </ng-template>
  `,
})
export class MonthPicker {
  /** The month shown, `YYYY-MM`. */
  readonly month = input.required<string>();
  /** The current month, `YYYY-MM`: the last that can be picked. */
  readonly current = input.required<string>();
  /** The first month with data; when there is none, only the current month can be picked. */
  readonly first = input.required<string | null>();
  /** A month other than the one shown was picked. */
  readonly picked = output<string>();

  /** How the picker is open, or null when closed; settled when it opens. */
  protected readonly mode = signal<'popover' | 'sheet' | null>(null);
  protected readonly year = signal(0);

  private readonly earliest = computed(() => this.first() ?? this.current());
  protected readonly canGoBack = computed(() => this.year() > Number(this.earliest().slice(0, 4)));
  protected readonly canGoForward = computed(
    () => this.year() < Number(this.current().slice(0, 4)),
  );
  protected readonly options = computed<MonthOption[]>(() =>
    MONTHS.map((label, i) => {
      const value = `${this.year()}-${String(i + 1).padStart(2, '0')}`;
      return { value, label, disabled: value < this.earliest() || value > this.current() };
    }),
  );

  private readonly title = viewChild.required<ElementRef<HTMLButtonElement>>('title');
  private readonly popover = viewChild<ElementRef<HTMLElement>>('popover');
  private readonly content = viewChild<ElementRef<HTMLElement>>('content');
  private readonly injector = inject(Injector);
  /** The popover's place among the open overlays; the sheet registers its own. */
  private overlay: ReturnType<typeof registerOverlay> | null = null;

  protected readonly trapTab = trapFocus;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.overlay?.release());
  }

  protected toggle(): void {
    if (this.mode() !== null) {
      this.close();
      return;
    }
    // Safari does not focus a clicked button, and the sheet returns focus to what had it.
    this.title().nativeElement.focus();
    this.year.set(Number(this.month().slice(0, 4)));
    const phone = isPhone();
    if (!phone) this.overlay = registerOverlay();
    this.mode.set(phone ? 'sheet' : 'popover');
    this.afterRender(() => {
      const target =
        this.find('[aria-pressed="true"]:not([disabled])') ?? this.find('[data-pick]:enabled');
      // Before the data starts no month is enabled; the sheet then keeps focus on itself.
      (target ?? this.popover()?.nativeElement)?.focus();
    });
  }

  protected close(): void {
    this.mode.set(null);
    this.overlay?.release();
    this.overlay = null;
    this.title().nativeElement.focus();
  }

  protected onEscape(): void {
    if (this.overlay?.isTop()) this.close();
  }

  protected pick(month: string): void {
    this.close();
    if (month !== this.month()) this.picked.emit(month);
  }

  protected stepYear(by: -1 | 1): void {
    this.year.update((year) => year + by);
    const stillEnabled = by === -1 ? this.canGoBack() : this.canGoForward();
    // A disabled button loses focus to the page, behind the picker.
    if (!stillEnabled) {
      this.afterRender(() =>
        this.find(by === -1 ? '[data-next-year]' : '[data-previous-year]')?.focus(),
      );
    }
  }

  private find(selector: string): HTMLElement | null {
    return this.content()?.nativeElement.querySelector<HTMLElement>(selector) ?? null;
  }

  private afterRender(run: () => void): void {
    afterNextRender(run, { injector: this.injector });
  }
}
