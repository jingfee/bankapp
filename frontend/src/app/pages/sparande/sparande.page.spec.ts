import { TestBed } from '@angular/core/testing';
import type { SavingsAccount, SavingsMonth, SavingsResponse } from '@bankapp/shared';
import { routes } from '../../app.routes';
import { FakeSavingsStore } from '../../stores/savings.store.fake';
import { SavingsStore } from '../../stores/savings.store';
import { SparandePage } from './sparande.page';

const account = (
  key: string,
  name: string,
  over: Partial<SavingsAccount> = {},
): SavingsAccount => ({
  key,
  name,
  institution: null,
  kind: 'manual',
  manualId: 1,
  closedOn: null,
  balance: 1000,
  netDeposits: 800,
  growth: 200,
  growthPercent: 25,
  approximate: false,
  lastUpdated: '2026-12-01',
  ...over,
});

const month = (
  m: string,
  accounts: [string, number, number | null][],
  over: Partial<SavingsMonth> = {},
): SavingsMonth => ({
  month: m,
  accounts: accounts.map(([key, balance, netDeposits]) => ({
    key,
    balance,
    netDeposits,
    growth: null,
  })),
  balance: accounts.reduce((sum, [, balance]) => sum + balance, 0),
  netDeposits: accounts.every(([, , d]) => d === null)
    ? null
    : accounts.reduce((sum, [, , d]) => sum + (d ?? 0), 0),
  growth: 10,
  approximate: false,
  ...over,
});

const RESPONSE: SavingsResponse = {
  accounts: [
    account('connected-1', 'Sparkonto', {
      kind: 'connected',
      manualId: null,
      institution: 'Swedbank',
    }),
    account('manual-1', 'Avanza ISK', { institution: 'Avanza', balance: 3000, netDeposits: 2000 }),
    account('manual-2', 'Gammal ISK', {
      closedOn: '2026-11-05',
      balance: 0,
      netDeposits: null,
      growth: null,
      growthPercent: null,
    }),
  ],
  months: [
    month('2026-10', [
      ['connected-1', 900, 800],
      ['manual-1', 2800, 2000],
    ]),
    month('2026-11', [
      ['connected-1', 950, 800],
      ['manual-1', 2900, 2000],
    ]),
    month('2026-12', [
      ['connected-1', 1000, 800],
      ['manual-1', 3000, 2000],
    ]),
  ],
  totals: {
    balance: 4000,
    netDeposits: 2800,
    growth: 1200,
    growthPercent: 42.9,
    approximate: false,
  },
  reminders: [],
};

describe('SparandePage', () => {
  let store: FakeSavingsStore;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-15T12:00:00'));
    store = new FakeSavingsStore();
    TestBed.configureTestingModule({
      imports: [SparandePage],
      providers: [{ provide: SavingsStore, useValue: store }],
    });
  });
  afterEach(() => vi.useRealTimers());

  async function render(response: SavingsResponse = RESPONSE) {
    store.savingsAnswer.set(response);
    store.manualSavingsAnswer.set({
      accounts: [
        {
          id: 1,
          name: 'Avanza ISK',
          institution: 'Avanza',
          closedOn: null,
          entries: [{ id: 5, date: '2026-12-01', balance: 3000, netDeposits: 2000 }],
          balance: 3000,
          netDeposits: 2000,
          growth: 1000,
          growthApproximate: false,
        },
      ],
    });
    const fixture = TestBed.createComponent(SparandePage);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const text = (selector: string) =>
      root.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
    const click = async (selector: string) => {
      root.querySelector<HTMLElement>(selector)!.click();
      await fixture.whenStable();
    };
    return { fixture, root, text, click };
  }

  it('is reachable at /sparande', () => {
    expect(routes[1]!.children!.find((r) => r.path === 'sparande')?.component).toBe(SparandePage);
  });

  it('shows Saldo and Utveckling, and no Insatt', async () => {
    const { root, text } = await render();
    expect(text('[data-total-balance]')).toContain('4 000');
    expect(text('[data-total-growth]')).toContain('1 200');
    expect(text('[data-total-growth-note]')).toBe('42,9 % · Sparkonto och Avanza ISK');
    expect(root.querySelector('[data-total-deposits]')).toBeNull();
    expect(root.querySelector('[data-account-deposits]')).toBeNull();
    expect(text('[data-totals]')).not.toContain('Insatt');
  });

  it('marks approximate growth with ≈', async () => {
    const { text } = await render({
      ...RESPONSE,
      totals: { ...RESPONSE.totals, approximate: true },
    });
    expect(text('[data-total-growth]')).toContain('≈');
  });

  it('shows only the Saldo tile when no account has deposits', async () => {
    const { root } = await render({
      ...RESPONSE,
      totals: { ...RESPONSE.totals, netDeposits: null, growth: null, growthPercent: null },
    });
    expect(root.querySelector('[data-total-balance]')).not.toBeNull();
    expect(root.querySelector('[data-total-growth]')).toBeNull();
    expect(root.querySelectorAll('[data-totals] .stat-tile')).toHaveLength(1);
  });

  it('stacks every account', async () => {
    const { root } = await render();
    expect(
      [...root.querySelectorAll('[data-area]')].map((a) => a.getAttribute('data-area')),
    ).toEqual(['connected-1', 'manual-1']);
  });

  it('opens with every chip on and draws the deposits line only for one account with deposits', async () => {
    const { root, click } = await render();
    expect(root.querySelector('[data-chip-all]')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-line="deposits"]')).toBeNull();
    await click('[data-chip="connected-1"]');
    expect(root.querySelector('[data-line="deposits"]')).not.toBeNull();
  });

  it('redraws the stack as chips are toggled and Alla turns them all on', async () => {
    const { root, click } = await render();
    const areas = () =>
      [...root.querySelectorAll('[data-area]')].map((a) => a.getAttribute('data-area'));
    await click('[data-chip="connected-1"]');
    expect(areas()).toEqual(['manual-1']);
    expect(root.querySelector('[data-chip-all]')?.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('[data-chip="connected-1"]')?.getAttribute('aria-pressed')).toBe(
      'false',
    );
    await click('[data-chip-all]');
    expect(areas()).toEqual(['connected-1', 'manual-1']);
    expect(root.querySelector('[data-chip-all]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('turns every account off with Alla when all are on, to pick from none', async () => {
    const { root, text, click } = await render();
    expect(root.querySelector('[data-chart-summary]')).toBeNull();
    await click('[data-chip-all]');
    expect(root.querySelectorAll('[data-chip][aria-pressed="true"]')).toHaveLength(0);
    expect(root.querySelector('[data-chip-all]')?.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelectorAll('[data-area]')).toHaveLength(0);
    expect(text('[data-chart-summary]')).toBe('Välj minst ett konto att visa.');

    await click('[data-chip="manual-1"]');
    expect(root.querySelectorAll('[data-area]')).toHaveLength(1);
    expect(root.querySelector('[data-chart-summary]')).toBeNull();

    await click('[data-chip="manual-1"]');
    await click('[data-chip-all]');
    expect(root.querySelectorAll('[data-area]')).toHaveLength(2);
  });

  it('shows a month with its accounts, net deposits and growth on hover', async () => {
    const { root, text, fixture } = await render();
    root.querySelector('[data-chart-column="2026-11"]')!.dispatchEvent(new Event('pointerenter'));
    await fixture.whenStable();
    const tooltip = text('[data-chart-tooltip]')!;
    expect(tooltip).toContain('november 2026');
    expect(tooltip).toContain('Sparkonto (Swedbank) 950');
    expect(tooltip).toContain('Avanza ISK (Avanza) 2 900');
    expect(tooltip).toContain('Totalt 3 850');
    expect(tooltip).toContain('Insatt 2 800');
    expect(tooltip).toContain('Utveckling i månaden 10');
  });

  it('shows one year by default and all months with Allt', async () => {
    const months = Array.from({ length: 15 }, (_, i) => {
      const number = i + 1;
      const label =
        number <= 12
          ? `2025-${String(number).padStart(2, '0')}`
          : `2026-${String(number - 12).padStart(2, '0')}`;
      return month(label, [['manual-1', 100 + i, null]]);
    });
    const { root, click } = await render({ ...RESPONSE, months });
    expect(root.querySelectorAll('[data-chart-column]')).toHaveLength(12);
    await click('[data-range="all"]');
    expect(root.querySelectorAll('[data-chart-column]')).toHaveLength(15);
    await click('[data-range="year"]');
    expect(root.querySelectorAll('[data-chart-column]')).toHaveLength(12);
  });

  it('lists each account, with closed ones collapsed under Avslutade', async () => {
    const { root, text, click } = await render();
    const open = [...root.querySelectorAll('[data-accounts] > ul [data-account-name]')].map(
      (n) => n.textContent,
    );
    expect(open).toEqual(['Sparkonto (Swedbank)', 'Avanza ISK (Avanza)']);
    const toggle = '[data-closed-accounts] [data-disclosure-toggle]';
    expect(root.querySelector(toggle)?.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('[data-closed-accounts]')?.textContent).not.toContain('Gammal ISK');
    expect(text(toggle)).toContain('Avslutade');
    await click(toggle);
    expect(root.querySelector('[data-closed-accounts]')?.textContent).toContain('Gammal ISK');
    expect(text('[data-account-row][data-key="manual-1"] [data-account-updated]')).toContain(
      '1 dec',
    );
    expect(text('[data-account-row][data-key="manual-1"]')).toContain('Utveckling');
  });

  it('has one list of accounts, with no separate manual section and no entries on the page', async () => {
    const { root } = await render();
    expect(root.querySelector('[data-manual-savings]')).toBeNull();
    expect(root.querySelector('[data-entry]')).toBeNull();
    expect(root.querySelector('[data-accounts] [data-open-add-account]')).not.toBeNull();
  });

  it('puts a colour dot, Senast and the warning colour on a row with a reminder', async () => {
    const { root, text } = await render({
      ...RESPONSE,
      reminders: [{ key: 'manual-1', name: 'Avanza ISK', month: '2026-11' }],
    });
    const row = '[data-account-row][data-key="manual-1"]';
    expect(root.querySelector(`${row} i`)).not.toBeNull();
    expect(text(`${row} [data-account-updated]`)).toBe('Senast 1 dec');
    expect(root.querySelector(`${row} [data-account-updated]`)?.classList).toContain(
      'text-warning',
    );
    const quiet = '[data-account-row][data-key="connected-1"] [data-account-updated]';
    expect(root.querySelector(quiet)?.classList).not.toContain('text-warning');
  });

  it('opens the account history from the row, and + Ny notering opens the entry form', async () => {
    const { root, click } = await render();
    const row = '[data-account-row][data-key="manual-1"]';
    await click(`${row} [data-account-open]`);
    expect(root.ownerDocument.querySelector('[data-history-sheet]')).not.toBeNull();
    expect(root.ownerDocument.querySelector('[data-entry]')).not.toBeNull();
    root.ownerDocument.querySelector<HTMLElement>('[data-history-done]')!.click();
    await click(`${row} [data-new-entry]`);
    expect(root.ownerDocument.querySelector('[data-entry-form]')).not.toBeNull();
    expect(root.ownerDocument.querySelector('[data-history-sheet]')).toBeNull();
  });

  it('opens a closed account in the same sheet, without + Ny notering', async () => {
    const { root, click } = await render();
    await click('[data-closed-accounts] [data-disclosure-toggle]');
    const row = '[data-account-row][data-key="manual-2"]';
    expect(root.querySelector(`${row} [data-new-entry]`)).toBeNull();
    expect(root.querySelector(`${row} [data-account-open]`)).not.toBeNull();
  });

  it('colours Utveckling green when it grew and red when it fell, with a plus sign when positive', async () => {
    const { root, text } = await render({
      ...RESPONSE,
      accounts: [
        RESPONSE.accounts[0]!,
        account('manual-1', 'Avanza ISK', { growth: -50, growthPercent: -2.5 }),
      ],
    });
    const grew = '[data-account-row][data-key="connected-1"] [data-account-growth] .amount';
    const fell = '[data-account-row][data-key="manual-1"] [data-account-growth] .amount';
    expect(text(grew)).toContain('+200');
    expect(text(grew)).toContain('(+25 %)');
    expect(root.querySelector(grew)?.classList).toContain('text-positive');
    expect(root.querySelector(fell)?.classList).toContain('text-danger');
    expect(text(fell)).not.toContain('+');
    expect(root.querySelector('[data-total-growth]')?.classList).toContain('text-positive');
  });

  it('shows a reminder for a manual account not updated in the month that ended', async () => {
    const { root } = await render({
      ...RESPONSE,
      reminders: [{ key: 'manual-1', name: 'Avanza ISK', month: '2026-11' }],
    });
    expect(root.querySelector('[data-reminder]')?.textContent?.trim()).toBe(
      'Avanza ISK är inte uppdaterat i november',
    );
  });

  it('shows no chart without any balance', async () => {
    const { root } = await render({ ...RESPONSE, accounts: [], months: [] });
    expect(root.querySelector('[data-chart-section]')).toBeNull();
    expect(root.textContent).toContain('Inga sparkonton ännu');
  });
});
