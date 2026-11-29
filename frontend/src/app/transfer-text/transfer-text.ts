import { Component, computed, inject, input } from '@angular/core';
import { transferParties } from '../balance-display';
import { Names } from '../names';

/**
 * _Att överföra: Partner → Jag_, or _Ni är kvitt_. The arrow is drawn (the bundled fonts have no
 * → glyph, and the fallback font's sits low), centred on the minus sign and the lowercase letters
 * rather than the capitals, and the two names stay on one line with it.
 */
@Component({
  selector: 'app-transfer-text',
  host: { 'data-transfer': '' },
  template: `@if (parties(); as p) {
      Att överföra:
      <span class="whitespace-nowrap"
        >{{ p.from
        }}<svg
          aria-hidden="true"
          class="mx-1 inline-block size-[1em] align-[-0.21em]"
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
  private readonly names = inject(Names).names;
  protected readonly parties = computed(() => transferParties(this.balance(), this.names()));
}
