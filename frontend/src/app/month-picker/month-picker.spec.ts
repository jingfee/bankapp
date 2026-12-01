import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MonthPicker } from './month-picker';

@Component({
  imports: [MonthPicker],
  template: `<app-month-picker
    [month]="month()"
    [first]="first()"
    current="2026-11"
    (picked)="picked.push($event)"
    >oktober 2026</app-month-picker
  >`,
})
class Host {
  readonly month = signal('2026-10');
  readonly first = signal<string | null>('2025-03');
  readonly picked: string[] = [];
}

describe('MonthPicker', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.querySelectorAll('app-sheet').forEach((el) => el.remove());
  });

  async function render() {
    const fixture = TestBed.createComponent(Host);
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const title = el.querySelector<HTMLButtonElement>('[data-month-title]')!;
    const panel = () => document.querySelector<HTMLElement>('[data-month-picker]');
    const find = (selector: string) => panel()!.querySelector<HTMLButtonElement>(selector)!;
    const click = async (button: HTMLElement) => {
      button.click();
      await fixture.whenStable();
    };
    const months = () => Array.from(panel()!.querySelectorAll<HTMLButtonElement>('[data-pick]'));
    return {
      fixture,
      host: fixture.componentInstance,
      title,
      panel,
      months,
      click,
      open: () => click(title),
      year: () => find('[data-year]').textContent!.trim(),
      previousYear: () => find('[data-previous-year]'),
      nextYear: () => find('[data-next-year]'),
      thisMonth: () => find('[data-this-month]'),
      pick: (month: string) => find(`[data-pick="${month}"]`),
      enabled: () => months().flatMap((m) => (m.disabled ? [] : [m.textContent!.trim()])),
    };
  }

  it('is closed until the title is clicked', async () => {
    const { title, panel, open } = await render();
    expect(title.textContent!.trim()).toBe('oktober 2026');
    expect(title.getAttribute('aria-expanded')).toBe('false');
    expect(panel()).toBeNull();

    await open();

    expect(title.getAttribute('aria-expanded')).toBe('true');
    expect(panel()).not.toBeNull();
  });

  it('opens on the year of the month shown, with it selected and the current one marked', async () => {
    const { open, year, months, pick } = await render();
    await open();

    expect(year()).toBe('2026');
    expect(months().map((m) => m.textContent!.trim())).toEqual(
      'jan feb mar apr maj jun jul aug sep okt nov dec'.split(' '),
    );
    expect(months().filter((m) => m.getAttribute('aria-pressed') === 'true')).toEqual([
      pick('2026-10'),
    ]);
    expect(pick('2026-11').getAttribute('aria-current')).toBe('date');
    expect(document.activeElement).toBe(pick('2026-10'));
  });

  it('picks a month, closes and returns focus to the title', async () => {
    const { host, title, panel, open, click, pick } = await render();
    await open();

    await click(pick('2026-04'));

    expect(host.picked).toEqual(['2026-04']);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(title);
  });

  it('cannot pick a month after the current one', async () => {
    const { open, enabled, nextYear } = await render();
    await open();

    expect(enabled()).toEqual('jan feb mar apr maj jun jul aug sep okt nov'.split(' '));
    expect(nextYear().disabled).toBe(true);
  });

  it('changes year, down to the first month with data', async () => {
    const { host, open, click, year, enabled, previousYear, nextYear, pick } = await render();
    await open();

    await click(previousYear());

    expect(year()).toBe('2025');
    expect(enabled()).toEqual('mar apr maj jun jul aug sep okt nov dec'.split(' '));
    expect(previousYear().disabled).toBe(true);
    // The arrow that was clicked is now disabled; focus stays inside the picker.
    expect(document.activeElement).toBe(nextYear());

    await click(pick('2025-03'));
    expect(host.picked).toEqual(['2025-03']);
  });

  it('takes focus when no month of the year shown can be picked', async () => {
    const { host, fixture, panel, open } = await render();
    host.month.set('2024-12');
    await fixture.whenStable();

    await open();

    expect(document.activeElement).toBe(panel()!.closest('[role="dialog"]'));
  });

  it('offers only the current month when there is no data', async () => {
    const { host, fixture, open, enabled, previousYear } = await render();
    host.first.set(null);
    await fixture.whenStable();
    await open();

    expect(enabled()).toEqual(['nov']);
    expect(previousYear().disabled).toBe(true);
  });

  it('jumps to the current month with Denna månad', async () => {
    const { host, panel, open, click, previousYear, thisMonth } = await render();
    await open();
    await click(previousYear());

    await click(thisMonth());

    expect(host.picked).toEqual(['2026-11']);
    expect(panel()).toBeNull();
  });

  it('opens on the year shown again after being closed on another', async () => {
    const { open, click, year, previousYear, title } = await render();
    await open();
    await click(previousYear());
    await click(title);

    await open();

    expect(year()).toBe('2026');
  });

  for (const [how, dismiss] of [
    ['Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
    [
      'a click outside',
      () => document.querySelector<HTMLElement>('[data-month-picker-backdrop]')!.click(),
    ],
  ] as const) {
    it(`closes on ${how} without picking, and returns focus to the title`, async () => {
      const { host, fixture, title, panel, open } = await render();
      await open();

      dismiss();
      await fixture.whenStable();

      expect(panel()).toBeNull();
      expect(host.picked).toEqual([]);
      expect(document.activeElement).toBe(title);
    });
  }

  it('opens as a sheet on a phone', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { fixture, host, title, panel, open, click, pick } = await render();
    await open();

    expect(panel()!.closest('app-sheet')).not.toBeNull();
    expect(document.activeElement).toBe(pick('2026-10'));

    await click(pick('2026-04'));
    await fixture.whenStable();

    expect(host.picked).toEqual(['2026-04']);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(title);
  });
});
