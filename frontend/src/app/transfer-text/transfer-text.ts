import { Component, computed, inject, input } from '@angular/core';
import { transferParties } from '../balance-display';
import { Names } from '../names';

/**
 * _Att överföra: Partner → Jag_ (`short`: just the names and arrow), or _Ni är kvitt_. The arrow is drawn (the bundled fonts have no
 * → glyph, and the fallback font's sits low), set just above the middle of the lowercase
 * letters, and the two names stay on one line with it.
 */
@Component({
  selector: 'app-transfer-text',
  host: { 'data-transfer': '' },
  template: `@if (parties(); as p) {
      @if (!short()) {
        Att överföra:
      }
      <span class="whitespace-nowrap"
        >{{ p.from
        }}<svg
          aria-hidden="true"
          class="mx-1 inline-block size-[1em] align-[-0.16em]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M5 12h14" />
          <path d="m12 5 7 7-7 7" /></svg
        ><span class="sr-only"> → </span>{{ p.to }}</span
      >
    } @else {
      Ni är kvitt
    }`,
})
export class TransferText {
  readonly balance = input.required<number>();
  readonly short = input(false);
  private readonly names = inject(Names).names;
  protected readonly parties = computed(() => transferParties(this.balance(), this.names()));
}
