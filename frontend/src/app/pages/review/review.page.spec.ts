import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type {
  Category,
  Transaction,
  TransactionCategory,
  TransactionDetails,
  TransactionReviewResponse,
} from '@bankapp/shared';
import { of } from 'rxjs';
import { CategoriesService } from '../../categories.service';
import { Offline } from '../../offline/offline.service';
import { TransactionsStore } from '../../stores/transactions.store';
import { FakeTransactionsStore } from '../../stores/transactions.store.fake';
import { SharesStore } from '../../stores/shares.store';
import { FakeSharesStore } from '../../stores/shares.store.fake';
import { ReviewPage } from './review.page';

describe('ReviewPage', () => {
  let store: FakeTransactionsStore;
  let shares: FakeSharesStore;
  const isOffline = signal(false);

  beforeEach(() => {
    isOffline.set(false);
    store = new FakeTransactionsStore();
    shares = new FakeSharesStore();
    TestBed.configureTestingModule({
      imports: [ReviewPage],
      providers: [
        { provide: TransactionsStore, useValue: store },
        { provide: SharesStore, useValue: shares },
        { provide: CategoriesService, useValue: { list: () => of(categories) } },
        { provide: Offline, useValue: { isOffline: isOffline.asReadonly() } },
        provideRouter([]),
      ],
    });
  });

  const guess: TransactionCategory = {
    category: { id: 2, name: 'Mat & Dryck', colour: 'green' },
    subcategory: { id: 12, name: 'Livsmedel', icon: 'shopping-basket' },
    confirmed: false,
  };

  const transaction = (id: number, overrides: Partial<Transaction> = {}): Transaction => ({
    id,
    status: 'booked',
    amount: { amount: -10, currency: 'SEK' },
    date: '2026-11-10',
    description: `Köp ${id}`,
    account: { id: 7, name: 'Lönekonto', bank: 'Swedbank', type: 'payment' },
    category: null,
    share: { option: 'me', percent: 100, source: 'default' },
    ownerPart: -10,
    paidBy: 'owner',
    offsetCount: 0,
    ...overrides,
  });

  const categories: Category[] = [
    {
      id: 2,
      name: 'Mat & Dryck',
      kind: 'expense',
      colour: 'green',
      icon: 'utensils',
      fixed: false,
      subcategories: [
        { id: 12, name: 'Livsmedel', icon: 'shopping-basket' },
        { id: 13, name: 'Restaurang', icon: 'utensils-crossed' },
      ],
    },
  ];

  type Body = Omit<TransactionReviewResponse, 'replacements'> &
    Partial<Pick<TransactionReviewResponse, 'replacements'>>;

  const answer = (body: Body): TransactionReviewResponse => ({ replacements: [], ...body });

  async function render(body: Body | 'error') {
    const fixture = TestBed.createComponent(ReviewPage);
    await fixture.whenStable();
    store.reviewAnswer.set(body === 'error' ? 'error' : answer(body));
    if (body !== 'error') store.reviewCount.set(body.count);
    await fixture.whenStable();
    return { fixture, page: fixture.nativeElement as HTMLElement };
  }

  /** What the store does after a mutation: the `transactions` fact refreshes the read and the count. */
  async function refreshed(fixture: { whenStable: () => Promise<unknown> }, body: Body) {
    store.reviewAnswer.set(answer(body));
    store.reviewCount.set(body.count);
    await fixture.whenStable();
  }

  const calls = (method: string) => store.calls.filter((c) => c.method === method);
  const saved = { category: { ...guess, confirmed: true }, updatedSimilar: 0, others: [] };

  /** Ids of the rows still open; a row collapsing away after being handled does not count. */
  const ids = (root: ParentNode) =>
    Array.from(root.querySelectorAll('li[data-transaction]:not([data-leaving])')).map((li) =>
      li.getAttribute('data-id'),
    );

  it('lists guesses before uncategorised transactions in one Bekräfta kategori section', async () => {
    const { page } = await render({
      count: 4,
      transactions: [
        transaction(4, { category: guess }),
        transaction(3),
        transaction(2, { category: guess }),
        transaction(1),
      ],
    });

    const section = page.querySelector('section[data-categories]') as HTMLElement;
    expect(section.querySelector('h2')?.textContent?.trim()).toBe('Bekräfta kategori');
    expect(section.querySelector('[data-section-count]')?.textContent?.trim()).toBe(
      '4 gissade eller okategoriserade',
    );
    expect(ids(section)).toEqual(['4', '2', '3', '1']);
  });

  it('disables every change while offline, keeps reading open, and enables them again when back online', async () => {
    const { fixture, page } = await render({
      count: 2,
      transactions: [transaction(2, { category: guess }), transaction(1)],
      replacements: [{ manual: transaction(8), bank: transaction(9) }],
    });
    const changes = () =>
      Array.from(
        page.querySelectorAll<HTMLButtonElement>(
          '[data-confirm], [data-change], [data-replace], [data-not-same]',
        ),
      );
    expect(changes()).toHaveLength(5);
    expect(changes().every((button) => !button.disabled)).toBe(true);

    isOffline.set(true);
    await fixture.whenStable();
    expect(changes().every((button) => button.disabled)).toBe(true);
    changes()[0]!.click();
    expect(calls('setCategory')).toHaveLength(0);
    // Reading stays possible: the rows still link to their details.
    expect(page.querySelector('li[data-id="2"] a[href="/transaktioner/2"]')).not.toBeNull();

    isOffline.set(false);
    await fixture.whenStable();
    expect(changes().every((button) => !button.disabled)).toBe(true);
  });

  it('says the app is offline, not a generic error, when a save fails because it went offline', async () => {
    store.failures['setCategory'] = new HttpErrorResponse({ status: 0 });
    const { fixture, page } = await render({
      count: 1,
      transactions: [transaction(2, { category: guess })],
    });

    (page.querySelector('li[data-id="2"] [data-confirm]') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(page.textContent).toContain('Du är offline');
    expect(page.textContent).not.toContain('Försök igen.');
  });

  it('shows a skeleton while the review is being read', async () => {
    const fixture = TestBed.createComponent(ReviewPage);
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('labels the guess, or says there is none', async () => {
    const { page } = await render({
      count: 2,
      transactions: [transaction(2, { category: guess }), transaction(1)],
    });

    expect(page.querySelector('li[data-id="2"] [data-guess-tag]')?.textContent?.trim()).toBe(
      'Gissad: Livsmedel',
    );
    expect(page.querySelector('li[data-id="2"] [data-guess-tag] [data-guess-mark]')).toBeNull();
    expect(page.querySelector('li[data-id="1"] [data-guess-tag]')?.textContent?.trim()).toBe(
      'Ingen gissning',
    );
    expect(page.querySelector('li[data-id="2"] [data-change]')?.textContent?.trim()).toBe('Ändra');
    expect(page.querySelector('li[data-id="1"] [data-change]')?.textContent?.trim()).toBe(
      'Välj kategori',
    );
  });

  it('shows the share as the transaction list does, and none when the owner bears it all', async () => {
    const { page } = await render({
      count: 3,
      transactions: [
        transaction(3, { share: { option: 'half', percent: 50, source: 'subcategory' } }),
        transaction(2, { share: { option: 'household', percent: 60, source: 'default' } }),
        transaction(1),
      ],
    });
    const badge = (id: number) =>
      page.querySelector(`li[data-id="${id}"] [data-share-badge]`)?.textContent?.trim();

    expect(badge(3)).toBe('50/50');
    expect(badge(2)).toBe('Hushåll');
    expect(badge(1)).toBeUndefined();
  });

  describe('the Ändra sheet', () => {
    const sheet = () => document.querySelector('[data-sheet]') as HTMLElement | null;
    const inSheet = (selector: string) => sheet()?.querySelector(selector) ?? null;
    const click = (selector: string) => (inSheet(selector) as HTMLElement).click();
    const done = () => inSheet('[data-edit-done]')?.textContent?.trim();

    /** The details the sheet reads for a review row. */
    const detailsOf = (
      t: Transaction,
      overrides: Partial<TransactionDetails> = {},
    ): TransactionDetails => {
      const rest: Partial<Transaction> = { ...t };
      delete rest.date;
      delete rest.offsetCount;
      return {
        ...(rest as Omit<Transaction, 'date' | 'offsetCount'>),
        transactionDate: null,
        bookingDate: null,
        counterparty: null,
        originalAmount: null,
        exchangeRate: null,
        remittanceInformation: [],
        referenceNumber: null,
        note: null,
        offsets: [],
        refunds: [],
        netAmount: null,
        raw: '{}',
        ...overrides,
      };
    };

    async function open(
      fixture: { whenStable: () => Promise<unknown>; detectChanges: () => void },
      page: HTMLElement,
      details: TransactionDetails,
    ) {
      store.detailsById.update((all) => ({ ...all, [String(details.id)]: details }));
      (page.querySelector(`li[data-id="${details.id}"] [data-change]`) as HTMLElement).click();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
    }

    async function pickSubcategory(
      fixture: { whenStable: () => Promise<unknown>; detectChanges: () => void },
      id: number,
    ) {
      click('[data-category-tile="2"]');
      await fixture.whenStable();
      fixture.detectChanges();
      click(`[data-subcategory="${id}"]`);
      await fixture.whenStable();
    }

    it('opens on the category picker, with the share below and nothing to remove', async () => {
      const t = transaction(1, { category: guess, description: 'ICA Maxi' });
      const { fixture, page } = await render({ count: 1, transactions: [t] });

      await open(fixture, page, detailsOf(t));

      expect(sheet()?.querySelector('[data-title]')?.textContent?.trim()).toBe('ICA Maxi');
      expect(inSheet('[data-category] app-category-tiles')).not.toBeNull();
      expect(inSheet('[data-category-search]')).not.toBeNull();
      expect(
        inSheet('[data-share] [data-share][aria-pressed="true"]')?.getAttribute('data-share'),
      ).toBe('me');
      // A purchase has no kvittning, and the sheet keeps to changing things.
      expect(inSheet('[data-offset-picker], [data-offsets]')).toBeNull();
      expect(inSheet('[data-guess-bar], [data-remove-category], [data-remove-share]')).toBeNull();
      expect(inSheet('[data-open-transaction]')?.getAttribute('href')).toBe('/transaktioner/1');
      expect(done()).toBe('Stäng');
    });

    it('preselects the guessed category and marks its subcategory as current', async () => {
      const t = transaction(2, { category: guess });
      const { fixture, page } = await render({ count: 1, transactions: [t] });

      await open(fixture, page, detailsOf(t));

      expect(inSheet('[data-category-tile="2"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(inSheet('[data-subcategory="12"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(inSheet('[data-subcategory="13"]')?.getAttribute('aria-pressed')).toBe('false');
    });

    it('searches subcategories by name, and shows a whole category for its name', async () => {
      const t = transaction(1);
      const { fixture, page } = await render({ count: 1, transactions: [t] });
      await open(fixture, page, detailsOf(t));

      const search = async (query: string) => {
        const input = inSheet('[data-category-search]') as HTMLInputElement;
        input.value = query;
        input.dispatchEvent(new Event('input'));
        await fixture.whenStable();
        fixture.detectChanges();
        return Array.from(sheet()!.querySelectorAll('[data-subcategory]')).map((e) =>
          e.getAttribute('data-subcategory'),
        );
      };

      expect(await search('REST')).toEqual(['13']);
      expect(await search('mat')).toEqual(['12', '13']);
      expect(await search('zzz')).toEqual([]);
      expect(inSheet('[data-picker-empty]')).not.toBeNull();
      expect(await search('')).toEqual([]);
      expect(inSheet('[data-category-tile="2"]')).not.toBeNull();
    });

    it('keeps a row settled in the sheet until the sheet closes, then collapses it', async () => {
      const t = transaction(1);
      const { fixture, page } = await render({
        count: 2,
        transactions: [transaction(2, { category: guess }), t],
      });
      await open(fixture, page, detailsOf(t));

      store.responses['setCategory'] = {
        category: {
          ...guess,
          subcategory: { id: 13, name: 'Restaurang', icon: 'utensils-crossed' },
          confirmed: true,
        },
        updatedSimilar: 0,
        others: [],
      };
      await pickSubcategory(fixture, 13);
      expect(calls('setCategory')).toEqual([{ method: 'setCategory', args: [1, 13] }]);
      // The store drops the row at once; it stays while the sheet is open.
      await refreshed(fixture, { count: 1, transactions: [transaction(2, { category: guess })] });
      expect(ids(page)).toEqual(['2', '1']);
      expect(inSheet('[data-edit-settled]')).not.toBeNull();
      expect(inSheet('app-category-tiles')).toBeNull();
      expect(done()).toBe('Klar');

      // The share can still be changed before closing.
      store.responses['setShare'] = detailsOf(t, {
        category: { ...guess, confirmed: true },
        share: { option: 'half', percent: 50, source: 'transaction' },
      });
      click('[data-share="half"]');
      await fixture.whenStable();
      expect(calls('setShare')).toEqual([{ method: 'setShare', args: [1, 'half'] }]);
      expect(sheet()).not.toBeNull();

      click('[data-edit-done]');
      await fixture.whenStable();
      expect(sheet()).toBeNull();
      expect(ids(page)).toEqual(['2']);
      expect(page.querySelector('[data-remaining]')?.textContent?.trim()).toBe(
        '1 kvar att bekräfta',
      );
    });

    it('leaves a row that is still to be confirmed when the sheet closes', async () => {
      const t = transaction(1, { category: guess });
      const { fixture, page } = await render({ count: 1, transactions: [t] });
      await open(fixture, page, detailsOf(t));
      store.responses['setShare'] = detailsOf(t, {
        share: { option: 'partner', percent: 0, source: 'transaction' },
      });

      click('[data-share="partner"]');
      await fixture.whenStable();
      click('[data-edit-done]');
      await fixture.whenStable();

      expect(sheet()).toBeNull();
      expect(ids(page)).toEqual(['1']);
    });

    it('offers Kvitta mot köp for money in, above the category, and settles the row with it', async () => {
      const refund = transaction(1, { amount: { amount: 215, currency: 'SEK' }, ownerPart: 215 });
      const { fixture, page } = await render({ count: 1, transactions: [refund] });
      await open(fixture, page, detailsOf(refund));

      const toggle = inSheet('[data-offset-toggle]') as HTMLElement;
      const category = inSheet('[data-category]') as HTMLElement;
      expect(
        toggle.compareDocumentPosition(category) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      const dinner = {
        id: 7,
        description: 'Restaurang Tranan',
        amount: { amount: -860, currency: 'SEK' },
        date: '2026-11-08',
      };
      store.responses['offsetCandidates'] = {
        transactions: [{ ...transaction(7), ...dinner, remaining: 860 }],
      };
      toggle.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(sheet()?.querySelector('[data-title]')?.textContent?.trim()).toBe('Kvitta mot köp');

      click('[data-offset-candidate="7"]');
      await fixture.whenStable();
      fixture.detectChanges();
      store.responses['setOffset'] = detailsOf(refund, {
        category: { ...guess, confirmed: true },
        share: { option: 'half', percent: 50, source: 'purchase' },
        offsets: [{ purchase: dinner, amount: { amount: 215, currency: 'SEK' }, category: guess }],
      });
      click('[data-offset-save]');
      await fixture.whenStable();
      fixture.detectChanges();

      expect(calls('setOffset')).toEqual([
        { method: 'setOffset', args: [1, [{ purchaseId: 7, amount: 215 }]] },
      ]);
      expect(sheet()?.querySelector('[data-title]')?.textContent?.trim()).toBe(refund.description);
      expect(inSheet('[data-offsets]')).not.toBeNull();
      expect(inSheet('[data-edit-settled]')).not.toBeNull();
      // A kvittad refund follows its purchase: no picker, no share of its own.
      expect(inSheet('app-category-tiles, [data-category-button], app-share-control')).toBeNull();

      click('[data-edit-done]');
      await fixture.whenStable();
      expect(ids(page)).toEqual([]);
    });

    it('says why money in that is not yet booked cannot be offset', async () => {
      const pending = transaction(1, {
        status: 'pending',
        amount: { amount: 150, currency: 'SEK' },
        ownerPart: 150,
      });
      const { fixture, page } = await render({ count: 1, transactions: [pending] });
      await open(fixture, page, detailsOf(pending));

      expect(inSheet('[data-offset-toggle]')).toBeNull();
      expect(inSheet('[data-offset-pending]')?.textContent).toContain('när banken har bokfört');
    });

    it('says so when the transaction cannot be read', async () => {
      const t = transaction(1);
      const { fixture, page } = await render({ count: 1, transactions: [t] });
      store.detailsById.set({ '1': 'error' });
      (page.querySelector('li[data-id="1"] [data-change]') as HTMLElement).click();
      await fixture.whenStable();

      expect(sheet()?.textContent).toContain('Transaktionen kunde inte hämtas');
    });
  });

  it('says how many are left and how far along the visit is', async () => {
    const { fixture, page } = await render({
      count: 4,
      transactions: [
        transaction(4, { category: guess }),
        transaction(3, { category: guess }),
        transaction(2),
        transaction(1),
      ],
    });
    const bar = () => page.querySelector('[data-progress]') as HTMLElement;

    expect(page.querySelector('h1')?.textContent?.trim()).toBe('Att granska');
    expect(page.querySelector('[data-remaining]')?.textContent?.trim()).toBe('4 kvar att bekräfta');
    expect(bar().getAttribute('aria-valuenow')).toBe('0');
    expect(bar().getAttribute('aria-valuemax')).toBe('4');

    store.responses['setCategory'] = saved;
    (page.querySelector('li[data-id="4"] [data-confirm]') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(page.querySelector('[data-remaining]')?.textContent?.trim()).toBe('3 kvar att bekräfta');
    expect(bar().getAttribute('aria-valuenow')).toBe('1');
    expect(bar().getAttribute('aria-valuemax')).toBe('4');
  });

  describe('long lists', () => {
    const thirteen = Array.from({ length: 13 }, (_, i) =>
      transaction(13 - i, i === 0 ? { category: guess } : {}),
    );

    it('shows the first 5 and a Visa alla button, and keeps 5 showing as rows are confirmed', async () => {
      const { fixture, page } = await render({ count: 13, transactions: thirteen });
      expect(ids(page)).toEqual(['13', '12', '11', '10', '9']);
      expect(page.querySelector('[data-show-all]')?.textContent?.trim()).toBe('Visa alla 13');

      store.responses['setCategory'] = saved;
      (page.querySelector('li[data-id="13"] [data-confirm]') as HTMLButtonElement).click();
      await fixture.whenStable();

      expect(ids(page)).toEqual(['12', '11', '10', '9', '8']);
      expect(page.querySelector('[data-show-all]')?.textContent?.trim()).toBe('Visa alla 12');
    });

    it('shows every row after Visa alla', async () => {
      const { fixture, page } = await render({ count: 13, transactions: thirteen });

      (page.querySelector('[data-show-all]') as HTMLButtonElement).click();
      await fixture.whenStable();

      expect(ids(page)).toHaveLength(13);
      expect(page.querySelector('[data-show-all]')).toBeNull();
    });
  });

  it('collapses a confirmed row away before removing it, even once the store has dropped it', async () => {
    const { fixture, page } = await render({
      count: 1,
      transactions: [transaction(1, { category: guess })],
    });
    vi.useFakeTimers();
    try {
      store.responses['setCategory'] = saved;
      (page.querySelector('[data-confirm]') as HTMLButtonElement).click();
      store.reviewAnswer.set(answer({ count: 0, transactions: [] }));
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      expect(page.querySelector('li[data-id="1"]')?.hasAttribute('data-leaving')).toBe(true);

      await vi.advanceTimersByTimeAsync(500);
      fixture.detectChanges();
      expect(page.querySelector('li[data-id="1"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers one-tap confirm on guesses only', async () => {
    const { page } = await render({
      count: 2,
      transactions: [transaction(2, { category: guess }), transaction(1)],
    });

    expect(page.querySelector('li[data-id="2"] [data-confirm]')).not.toBeNull();
    expect(page.querySelector('li[data-id="1"] [data-confirm]')).toBeNull();
  });

  it('confirms a guess with one tap, and the row and the header count follow the store', async () => {
    const { fixture, page } = await render({
      count: 2,
      transactions: [transaction(2, { category: guess }), transaction(1)],
    });
    expect(store.reviewCount()).toBe(2);

    store.responses['setCategory'] = saved;
    (page.querySelector('li[data-id="2"] [data-confirm]') as HTMLButtonElement).click();
    expect(calls('setCategory')).toEqual([{ method: 'setCategory', args: [2, 12] }]);
    await refreshed(fixture, { count: 1, transactions: [transaction(1)] });

    expect(ids(page)).toEqual(['1']);
    expect(page.querySelector('[data-remaining]')?.textContent?.trim()).toBe('1 kvar att bekräfta');
    expect(store.reviewCount()).toBe(1);
  });

  it('asks for the review once, and never refreshes it or the count itself', async () => {
    const { fixture, page } = await render({
      count: 1,
      transactions: [transaction(1, { category: guess })],
    });

    store.responses['setCategory'] = { ...saved, updatedSimilar: 1 };
    (page.querySelector('[data-confirm]') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(store.reviewReads).toBe(1);
    expect(calls('refreshReviewCount')).toEqual([]);
  });

  it('says how many similar transactions were updated, and shows their new guess', async () => {
    const { fixture, page } = await render({
      count: 3,
      transactions: [
        transaction(3, { category: guess }),
        transaction(2, { category: guess }),
        transaction(1),
      ],
    });

    store.responses['setCategory'] = { ...saved, updatedSimilar: 2 };
    (page.querySelector('li[data-id="3"] [data-confirm]') as HTMLButtonElement).click();
    await refreshed(fixture, {
      count: 2,
      transactions: [transaction(2, { category: guess }), transaction(1, { category: guess })],
    });
    fixture.detectChanges();

    expect(page.querySelector('[data-similar-updated]')?.textContent?.trim()).toBe(
      '2 liknande transaktioner uppdaterades',
    );
    expect(ids(page)).toEqual(['2', '1']);
  });

  it('keeps the row and says so when saving fails', async () => {
    const { fixture, page } = await render({
      count: 1,
      transactions: [transaction(2, { category: guess })],
    });

    store.failures['setCategory'] = new Error('offline');
    (page.querySelector('[data-confirm]') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(ids(page)).toEqual(['2']);
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('kunde inte sparas');
  });

  it('celebrates when nothing is left to review, with a way back to the overview', async () => {
    const { page } = await render({ count: 0, transactions: [] });

    expect(page.querySelector('[data-empty]')?.textContent).toContain('Allt är granskat');
    expect(page.querySelector('[data-empty] a')?.getAttribute('href')).toBe('/');
    expect(page.querySelector('[data-empty] a')?.textContent?.trim()).toBe('Till översikten');
    expect(page.querySelector('[data-progress]')).toBeNull();
  });

  describe('suggested replacements', () => {
    const pair = {
      manual: transaction(1, {
        description: 'Coop',
        amount: { amount: -245, currency: 'SEK' },
        account: null,
        category: { ...guess, confirmed: true },
      }),
      bank: transaction(2, {
        description: 'COOP KONSUM',
        amount: { amount: -247.5, currency: 'SEK' },
      }),
    };

    it('shows both rows with Ersätt med banktransaktionen and Inte samma', async () => {
      const { page } = await render({ count: 1, transactions: [], replacements: [pair] });

      const rows = Array.from(page.querySelectorAll('[data-replacement-row]')).map((row) =>
        row.textContent?.replace(/\s+/g, ' ').trim(),
      );
      expect(rows[0]).toContain('Coop');
      expect(rows[0]).toContain('Manuell');
      expect(rows[1]).toContain('COOP KONSUM');
      expect(page.querySelector('[data-replace]')?.textContent?.trim()).toBe(
        'Ersätt med banktransaktionen',
      );
      expect(page.querySelector('[data-not-same]')?.textContent?.trim()).toBe('Inte samma');
      expect(page.querySelector('[data-empty]')).toBeNull();
      expect(page.querySelector('[data-section-count]')?.textContent?.trim()).toBe(
        '1 förslag · en manuell transaktion som verkar ha kommit från banken',
      );
      expect(page.querySelector('[data-remaining]')?.textContent?.trim()).toBe(
        '1 kvar att bekräfta',
      );
    });

    it('leaves the section out when there are no suggestions', async () => {
      const { page } = await render({ count: 1, transactions: [transaction(1)] });
      expect(page.querySelector('[data-replacements]')).toBeNull();
    });

    it('replaces the manual transaction, and the pair and the count follow the store', async () => {
      const { fixture, page } = await render({
        count: 1,
        transactions: [],
        replacements: [pair],
      });

      (page.querySelector('[data-replace]') as HTMLButtonElement).click();
      expect(calls('replace')).toEqual([{ method: 'replace', args: [{ manualId: 1, bankId: 2 }] }]);
      await refreshed(fixture, { count: 0, transactions: [], replacements: [] });

      expect(page.querySelector('[data-replacement]:not([data-leaving])')).toBeNull();
      expect(page.querySelector('[data-replacement]')?.hasAttribute('data-leaving')).toBe(true);
      expect(page.querySelector('[data-remaining]')).toBeNull();
      expect(store.reviewCount()).toBe(0);
    });

    it('stores Inte samma and drops the pair', async () => {
      const { fixture, page } = await render({
        count: 1,
        transactions: [],
        replacements: [pair],
      });

      (page.querySelector('[data-not-same]') as HTMLButtonElement).click();
      expect(calls('notSame')).toEqual([{ method: 'notSame', args: [{ manualId: 1, bankId: 2 }] }]);
      await refreshed(fixture, { count: 0, transactions: [], replacements: [] });

      expect(page.querySelector('[data-replacement]:not([data-leaving])')).toBeNull();
    });

    it('keeps the pair and says so when saving fails', async () => {
      const { fixture, page } = await render({
        count: 1,
        transactions: [],
        replacements: [pair],
      });

      store.failures['replace'] = new Error('offline');
      (page.querySelector('[data-replace]') as HTMLButtonElement).click();
      await fixture.whenStable();

      expect(page.querySelector('[data-replacement]')).not.toBeNull();
      expect(page.querySelector('[role="alert"]')?.textContent).toContain(
        'Det gick inte att spara',
      );
    });
  });

  it('says so when the list cannot be fetched', async () => {
    const { page } = await render('error');

    expect(page.querySelector('[role="alert"]')?.textContent).toContain('kunde inte hämtas');
  });
});
