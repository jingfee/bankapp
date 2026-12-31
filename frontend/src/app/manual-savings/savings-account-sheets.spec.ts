import { TestBed } from '@angular/core/testing';
import type { ManualSavingsAccount } from '@bankapp/shared';
import { FakeSavingsStore } from '../stores/savings.store.fake';
import { SavingsStore } from '../stores/savings.store';
import { SavingsAccountSheets } from './savings-account-sheets';

const ISK: ManualSavingsAccount = {
  id: 7,
  name: 'Avanza ISK',
  institution: 'Avanza',
  closedOn: null,
  entries: [
    { id: 2, date: '2025-11-27', balance: 409500, netDeposits: 305000 },
    { id: 1, date: '2025-10-28', balance: 400000, netDeposits: null },
  ],
  balance: 409500,
  netDeposits: 305000,
  growth: 104500,
  growthApproximate: true,
};

describe('SavingsAccountSheets', () => {
  let store: FakeSavingsStore;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-15T12:00:00'));
    store = new FakeSavingsStore();
    TestBed.configureTestingModule({ providers: [{ provide: SavingsStore, useValue: store }] });
  });
  afterEach(() => vi.useRealTimers());

  /** What the section sent to the store for a mutation, in order. */
  const sent = (method: string) =>
    store.calls.filter((c) => c.method === method).map((c) => c.args);

  async function render(accounts: ManualSavingsAccount[] = [ISK]) {
    const fixture = TestBed.createComponent(SavingsAccountSheets);
    store.manualSavingsAnswer.set({ accounts });
    await fixture.whenStable();
    const sheets = fixture.componentInstance;
    // The Sparande page opens these from its account rows.
    const open = async (what: 'history' | 'entry' | 'add' = 'history', id = 7) => {
      if (what === 'history') sheets.openHistory(id);
      else if (what === 'entry') sheets.openEntry(id);
      else sheets.openAdd();
      await fixture.whenStable();
    };
    // Sheets and confirmations open in <body>, outside the section.
    const root = document.body;
    const click = async (selector: string) => {
      root.querySelector<HTMLElement>(selector)!.click();
      await fixture.whenStable();
    };
    const type = async (selector: string, text: string) => {
      const input = root.querySelector<HTMLInputElement>(selector)!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    /** Opens the ⋯ menu of the first element matching `scope`. */
    const openMenu = (scope: string) => click(`${scope} [data-menu-trigger]`);
    return { fixture, root, click, type, openMenu, open };
  }

  it('draws nothing until a sheet is opened', async () => {
    const { root } = await render();
    expect(root.querySelector('[data-entry]')).toBeNull();
    expect(root.querySelector('[data-history-sheet]')).toBeNull();
  });

  it('opens the history with the entries grouped by year, the newest year first', async () => {
    const { root, open } = await render([
      {
        ...ISK,
        entries: [
          { id: 4, date: '2026-03-01', balance: 5, netDeposits: null },
          { id: 3, date: '2026-02-01', balance: 4, netDeposits: null },
          ...ISK.entries,
        ],
      },
    ]);
    await open();
    expect(root.querySelector('[data-history-sheet] [data-title]')?.textContent).toContain(
      'Avanza ISK',
    );
    expect(root.querySelector('[data-history-institution]')?.textContent).toContain('Avanza');
    expect(root.querySelector('[data-history-sparkline]')).not.toBeNull();
    expect(root.querySelector('[data-history-growth]')).not.toBeNull();
    const years = Array.from(root.querySelectorAll('[data-entry-year]')).map((y) =>
      y.getAttribute('data-entry-year'),
    );
    expect(years).toEqual(['2026', '2025']);
    const days = Array.from(root.querySelectorAll('[data-entry-day]')).map((d) => d.textContent);
    expect(days).toEqual(['1 mars', '1 feb']);
    // Older years are disclosures, closed until opened.
    await root
      .querySelector<HTMLElement>('[data-entry-year="2025"] [data-disclosure-toggle]')!
      .click();
  });

  it('shows the latest three of the year, the rest after Visa N till', async () => {
    const entries = Array.from({ length: 5 }, (_, i) => ({
      id: 10 - i,
      date: `2026-0${5 - i}-01`,
      balance: 100 + i,
      netDeposits: null,
    }));
    const { root, click, open } = await render([{ ...ISK, entries }]);
    await open();
    expect(root.querySelectorAll('[data-entry]')).toHaveLength(3);
    expect(root.querySelector('[data-show-more-entries]')?.textContent).toContain('Visa 2 till');
    await click('[data-show-more-entries]');
    expect(root.querySelectorAll('[data-entry]')).toHaveLength(5);
    expect(root.querySelector('[data-show-more-entries]')).toBeNull();
  });

  it('shows Insatt on each entry, muted, with a dash when blank', async () => {
    const { root, open } = await render([
      {
        ...ISK,
        entries: [
          { ...ISK.entries[0]!, date: '2026-02-02' },
          { ...ISK.entries[1]!, id: 9, date: '2026-01-02' },
        ],
      },
    ]);
    await open();
    const notes = Array.from(root.querySelectorAll('[data-entry-deposits-note]')).map((n) =>
      n.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(notes[0]).toContain('Insatt 305');
    expect(notes[1]).toBe('Insatt –');
  });

  it('sends a new entry with Swedish-format amounts and leaves blank net deposits null', async () => {
    const { root, click, type, open } = await render();
    await open('entry');
    expect(root.textContent).toContain('Som det står hos banken');
    await type('[data-entry-balance]', '410 000,50');
    await click('[data-save-entry]');
    const [id, request] = sent('addEntry')[0] as [number, { date: string }];
    expect(id).toBe(7);
    expect(request).toMatchObject({ balance: 410000.5, netDeposits: null });
    expect(request.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('adds an entry from the history sheet, which stays open', async () => {
    const { root, click, type, open } = await render();
    await open();
    await click('[data-history-new-entry]');
    await type('[data-entry-balance]', '1000');
    await click('[data-save-entry]');
    expect(sent('addEntry')).toHaveLength(1);
    expect(root.querySelector('[data-entry-form]')).toBeNull();
    expect(root.querySelector('[data-history-sheet]')).not.toBeNull();
  });

  it('sends net deposits when given', async () => {
    const { click, type, open } = await render();
    await open('entry');
    await type('[data-entry-balance]', '1000');
    await type('[data-entry-deposits]', '900,5');
    await click('[data-save-entry]');
    expect(sent('addEntry')[0]![1]).toMatchObject({ balance: 1000, netDeposits: 900.5 });
  });

  it('refuses a missing or non-numeric balance without calling the server', async () => {
    const { root, click, type, open } = await render();
    await open('entry');
    await click('[data-save-entry]');
    expect(root.querySelector('[data-entry-error]')).not.toBeNull();
    await type('[data-entry-balance]', 'abc');
    await click('[data-save-entry]');
    expect(root.querySelector('[data-entry-error]')).not.toBeNull();
    await type('[data-entry-balance]', '100');
    await type('[data-entry-deposits]', 'x');
    await click('[data-save-entry]');
    expect(root.querySelector('[data-entry-error]')?.textContent).toContain('insatt');
  });

  it('corrects an entry in place, prefilled', async () => {
    const { root, click, type, openMenu, open } = await render();
    await open();
    await openMenu('[data-entry]');
    await click('[data-edit-entry]');
    expect(root.querySelector<HTMLInputElement>('[data-entry-balance]')!.value).toBe('409500');
    expect(root.querySelector<HTMLInputElement>('[data-entry-deposits]')!.value).toBe('305000');
    await type('[data-entry-balance]', '409600');
    await click('[data-save-entry]');
    expect(sent('updateEntry')[0]).toMatchObject([7, 2, { date: '2025-11-27', balance: 409600 }]);
  });

  it('says so when a day already has an entry', async () => {
    const { fixture, root, click, type, openMenu, open } = await render();
    store.failures['updateEntry'] = { status: 409 };
    await open();
    await openMenu('[data-entry]');
    await click('[data-edit-entry]');
    await type('[data-entry-balance]', '1');
    await click('[data-save-entry]');
    await fixture.whenStable();
    expect(root.querySelector('[data-entry-error]')?.textContent).toContain('redan');
  });

  it('adds an account with a name and optional institution', async () => {
    const { click, type, open } = await render([]);
    await open('add');
    store.responses['create'] = { ...ISK, entries: [], balance: null };
    await type('[data-account-name-input]', 'Avanza ISK');
    await click('[data-save-account]');
    expect(sent('create')).toEqual([[{ name: 'Avanza ISK', institution: null }]]);
  });

  it('closes an account on a date and reopens a closed one, from its history', async () => {
    const { fixture, root, click, openMenu, open } = await render();
    await open();
    await openMenu('[data-history-sheet]');
    await click('[data-menu] [data-close]');
    await click('[data-confirm-close]');
    const [id, request] = sent('close')[0] as [number, { date: string }];
    expect(id).toBe(7);
    expect(request.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // The `savings` fact the store fires makes the read answer with the closed account.
    store.manualSavingsAnswer.set({
      accounts: [{ ...ISK, closedOn: '2026-12-15', balance: 0, growth: null }],
    });
    await fixture.whenStable();
    expect(root.querySelector('[data-closed]')).not.toBeNull();
    expect(root.querySelector('[data-history-new-entry]')).toBeNull();
    await openMenu('[data-history-sheet]');
    await click('[data-reopen]');
    expect(sent('reopen')).toEqual([[7]]);
  });

  it('deletes a closed account for good once confirmed, and does not offer it for an open one', async () => {
    const { root, click, openMenu, open } = await render([
      ISK,
      { ...ISK, id: 8, name: 'Gammal ISK', closedOn: '2026-01-15', balance: 0, growth: null },
    ]);
    await open();
    await openMenu('[data-history-sheet]');
    expect(root.querySelector('[data-close]')).not.toBeNull();
    expect(root.querySelector('[data-delete-account]')).toBeNull();
    await click('[data-history-done]');

    await open('history', 8);
    await openMenu('[data-history-sheet]');
    await click('[data-delete-account]');
    expect(root.querySelector('[role=alertdialog] [data-title]')?.textContent).toContain(
      'Ta bort Gammal ISK helt?',
    );
    expect(sent('delete')).toEqual([]);
    await click('[role=alertdialog] [data-confirm]');
    expect(sent('delete')).toEqual([[8]]);
    expect(root.querySelector('[role=alertdialog]')).toBeNull();
    expect(root.querySelector('[data-history-sheet]')).toBeNull();
  });

  it('renames an account from the menu of its history', async () => {
    const { click, type, openMenu, open } = await render();
    await open();
    await openMenu('[data-history-sheet]');
    await click('[data-rename]');
    await type('[data-rename-input]', 'Nordnet ISK');
    await click('[data-save-account]');
    expect(sent('rename')).toEqual([[7, { name: 'Nordnet ISK', institution: 'Avanza' }]]);
  });

  it('asks before removing an entry, and sends nothing when cancelled', async () => {
    const { fixture, root, click, openMenu, open } = await render();
    await open();
    await openMenu('[data-entry]');
    await click('[data-delete-entry]');
    expect(sent('deleteEntry')).toEqual([]);
    expect(root.querySelector('[role=alertdialog] [data-title]')?.textContent).toContain(
      'Ta bort saldonoteringen?',
    );
    await click('[role=alertdialog] [data-cancel]');
    expect(root.querySelector('[role=alertdialog]')).toBeNull();

    await openMenu('[data-entry]');
    await click('[data-delete-entry]');
    await click('[role=alertdialog] [data-confirm]');
    expect(sent('deleteEntry')).toEqual([[7, 2]]);
    await fixture.whenStable();
    expect(root.querySelector('[role=alertdialog]')).toBeNull();
  });
});
