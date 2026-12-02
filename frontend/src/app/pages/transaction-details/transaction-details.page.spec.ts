import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type {
  Category,
  HouseholdRatioEntry,
  TransactionCategory,
  TransactionDetails,
} from '@bankapp/shared';
import { of, throwError } from 'rxjs';
import { CategoriesService } from '../../categories.service';
import { Offline } from '../../offline/offline.service';
import { SharesStore } from '../../stores/shares.store';
import { FakeSharesStore } from '../../stores/shares.store.fake';
import { TransactionsStore } from '../../stores/transactions.store';
import { FakeTransactionsStore } from '../../stores/transactions.store.fake';
import { ToastService } from '../../toast/toast.service';
import { Names } from '../../names';
import { FROM_REVIEW } from '../../review-origin';
import { TransactionDetailsPage } from './transaction-details.page';

describe('TransactionDetailsPage', () => {
  let store: FakeTransactionsStore;
  let sharesStore: FakeSharesStore;
  /** What the categories read answers; a function so a test can make it fail first. */
  let listCategories: () => ReturnType<CategoriesService['list']>;

  beforeEach(() => {
    store = new FakeTransactionsStore();
    sharesStore = new FakeSharesStore();
    listCategories = () => of([]);
    TestBed.configureTestingModule({
      imports: [TransactionDetailsPage],
      providers: [
        provideRouter([{ path: '**', children: [] }]),
        { provide: TransactionsStore, useValue: store },
        { provide: SharesStore, useValue: sharesStore },
        { provide: CategoriesService, useValue: { list: () => listCategories() } },
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ id: '5' })), url: of([]) },
        },
      ],
    });
  });

  const details = (overrides: Partial<TransactionDetails> = {}): TransactionDetails => ({
    id: 5,
    status: 'booked',
    amount: { amount: -12.5, currency: 'SEK' },
    description: 'Lunch Rom',
    account: { id: 7, name: 'Lönekonto', bank: 'Swedbank', type: 'payment' },
    category: null,
    share: { option: 'me', percent: 100, source: 'default' },
    ownerPart: -12.5,
    paidBy: 'owner',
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
    raw: '{"a":1}',
    ...overrides,
  });

  async function render(
    response: TransactionDetails | { httpStatus: number },
    ratio: HouseholdRatioEntry[] = [{ from: '2026-01-01', percent: 60 }] as HouseholdRatioEntry[],
  ) {
    store.detailsById.set({
      '5': 'httpStatus' in response ? (response.httpStatus === 404 ? 'gone' : 'error') : response,
    });
    sharesStore.householdRatio.set(ratio);
    const fixture = TestBed.createComponent(TransactionDetailsPage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const field = (key: string) =>
      page.querySelector(`[data-field="${key}"]`)?.textContent?.trim() ?? null;
    return { fixture, page, field };
  }

  /** The arguments of each call the page made to the store's method. */
  const callsTo = (method: string) =>
    store.calls.filter((c) => c.method === method).map((c) => c.args);

  it('reads the transaction of the id in the URL, and the household ratio while shown', async () => {
    const { fixture } = await render(details());

    expect(store.detailsRequested).toEqual(['5']);
    // The page and its Andel card each follow the shares, and each lets go when they go.
    const calls = (method: string) => sharesStore.calls.filter((c) => c.method === method).length;
    expect(calls('activate')).toBeGreaterThan(0);
    expect(calls('deactivate')).toBe(0);
    fixture.destroy();
    expect(calls('deactivate')).toBe(calls('activate'));
  });

  it('shows the details in Swedish', async () => {
    const { page, field } = await render(
      details({
        status: 'pending',
        transactionDate: '2026-11-08',
        bookingDate: '2026-11-10',
        counterparty: 'Café Roma',
        originalAmount: { amount: -1.12, currency: 'EUR' },
        exchangeRate: 11.2,
        remittanceInformation: ['Lunch', 'Rome'],
        referenceNumber: '12345',
        note: 'Team trip',
      }),
    );

    expect(page.querySelector('[data-description]')?.textContent?.trim()).toBe('Lunch Rom');
    expect(page.querySelector('[data-amount]')?.textContent?.trim()).toMatch(/^−12,50\skr$/);
    expect(page.querySelector('[data-status-pill]')?.textContent?.trim()).toBe('Reserverad');
    expect(page.querySelector('[data-pending-note]')?.textContent).toContain(
      'banken har inte bokfört köpet än',
    );
    expect(page.querySelector('[data-amount]')?.classList).toContain('text-pending');
    expect(field('paidBy')).toBe('Jag');
    expect(field('bank')).toBe('Swedbank');
    expect(field('account')).toBe('Lönekonto (Betalkonto)');
    expect(field('transactionDate')).toBe('Söndag 8 november 2026');
    expect(field('bookingDate')).toBe('Tisdag 10 november 2026');
    expect(field('counterparty')).toBe('Café Roma');
    expect(field('originalAmount')).toMatch(/^−1,12\s€$/);
    expect(field('exchangeRate')).toBe('11,2');
    expect(field('remittanceInformation')).toBe('Lunch Rome');
    expect(field('referenceNumber')).toBe('12345');
    expect(field('note')).toBe('Team trip');
  });

  it('shows Bokförd for booked transactions and hides what the bank did not send', async () => {
    const { page } = await render(details());

    expect(page.querySelector('[data-status-pill]')?.textContent?.trim()).toBe('Bokförd');
    expect(page.querySelector('[data-pending-note]')).toBeNull();
    expect(page.querySelector('[data-share-pill]')).toBeNull();
    expect(page.querySelector('[data-manual-pill]')).toBeNull();
    const shown = Array.from(page.querySelectorAll('[data-field]')).map((d) =>
      d.getAttribute('data-field'),
    );
    expect(shown).toEqual(['bank', 'account', 'paidBy']);
  });

  describe('share', () => {
    const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();
    const shareText = (page: HTMLElement, key: string) =>
      text(page.querySelector(`[data-share-${key}]`));

    it('shows the effective share, where it comes from and the owner’s part in kr', async () => {
      const { page } = await render(
        details({
          amount: { amount: -250, currency: 'SEK' },
          share: { option: 'half', percent: 50, source: 'account' },
          ownerPart: -125,
        }),
      );

      expect(shareText(page, 'name')).toBe('50/50');
      expect(shareText(page, 'source')).toBe('Från kontot');
      expect(shareText(page, 'part')).toMatch(/^−125,00\skr$/);
      expect(shareText(page, 'partner-part')).toMatch(/^−125,00\skr$/);
      expect(page.querySelector<HTMLElement>('[data-share-bar]')?.style.width).toBe('50%');
      expect(text(page.querySelector('[data-share-pill]'))).toBe('Delad · 50/50');
    });

    it('calls the owner and the partner by name', async () => {
      TestBed.inject(Names).set({ owner: 'Kim', partner: 'Robin' });
      const { page, field } = await render(
        details({
          account: null,
          paidBy: 'partner',
          share: { option: 'partner', percent: 0, source: 'transaction' },
        }),
      );
      localStorage.clear();

      expect(field('paidBy')).toBe('Robin');
      expect(shareText(page, 'name')).toBe('Robin');
      expect(text(page.querySelector('[data-share-pill]'))).toBe('Delad · Robin');
      expect(text(page.querySelector('[data-share-part]')?.previousElementSibling ?? null)).toBe(
        'Kims del',
      );
      expect(
        text(page.querySelector('[data-share-partner-part]')?.previousElementSibling ?? null),
      ).toBe('Robins del');
    });

    it('names the household ratio and the other sources', async () => {
      const household = details({ share: { option: 'household', percent: 60, source: 'default' } });
      expect(shareText((await render(household)).page, 'name')).toBe('Hushåll (60/40)');
    });

    it.each([
      [
        'subcategory',
        'Från underkategorin',
        {
          category: {
            category: { id: 2, name: 'Mat & Dryck', colour: 'green' },
            subcategory: { id: 12, name: 'Livsmedel', icon: 'shopping-basket' },
            confirmed: true,
          } as TransactionCategory,
        },
      ],
      ['transaction', 'Egen andel', {}],
    ] as const)('says a share from the %s is %s', async (source, expected, extra) => {
      const { page } = await render(
        details({ ...extra, share: { option: 'partner', percent: 0, source } }),
      );
      expect(shareText(page, 'source')).toBe(expected);
    });

    const openChoices = (response: TransactionDetails) => render(response);

    const optionButtons = (page: HTMLElement) =>
      Array.from(page.querySelectorAll<HTMLButtonElement>('button[data-share]'));

    it('offers the four options, marking the current one', async () => {
      const { page } = await openChoices(
        details({ share: { option: 'half', percent: 50, source: 'account' } }),
      );

      expect(optionButtons(page).map((b) => [b.dataset['share'], text(b)])).toEqual([
        ['me', 'Jag'],
        ['half', '50/50'],
        ['household', 'Hushåll'],
        ['partner', 'Partner'],
      ]);
      expect(optionButtons(page).map((b) => b.getAttribute('aria-pressed'))).toEqual([
        'false',
        'true',
        'false',
        'false',
      ]);
    });

    it('sets the chosen option and shows the new share', async () => {
      const { page, fixture } = await openChoices(details());
      store.responses['setShare'] = details({
        share: { option: 'partner', percent: 0, source: 'transaction' },
      });

      optionButtons(page)[3]!.click();
      expect(callsTo('setShare')).toEqual([[5, 'partner']]);
      await fixture.whenStable();

      expect(shareText(page, 'name')).toBe('Partner');
      expect(shareText(page, 'source')).toBe('Egen andel');
      expect(TestBed.inject(ToastService).message()).toBe('Andelen sparades');
    });

    it('removes the own share to go back to the inherited one', async () => {
      const { page, fixture } = await render(
        details({ share: { option: 'partner', percent: 0, source: 'transaction' } }),
      );
      store.responses['setShare'] = details({
        share: { option: 'half', percent: 50, source: 'account' },
      });

      (page.querySelector('[data-remove-share]') as HTMLButtonElement).click();
      expect(callsTo('setShare')).toEqual([[5, null]]);
      await fixture.whenStable();

      expect(shareText(page, 'name')).toBe('50/50');
      expect(page.querySelector('[data-remove-share]')).toBeNull();
    });

    it('offers no removal while the share is inherited', async () => {
      const { page } = await render(details());
      expect(page.querySelector('[data-remove-share]')).toBeNull();
    });

    it('disables Hushåll while there is no household ratio', async () => {
      const rendered = await render(details(), []);

      const household = optionButtons(rendered.page).find(
        (b) => b.dataset['share'] === 'household',
      );
      expect(household?.disabled).toBe(true);
    });

    it('shows an error when saving fails', async () => {
      const { page, fixture } = await openChoices(details());
      store.failures['setShare'] = new Error('failed');
      optionButtons(page)[1]!.click();
      await fixture.whenStable();

      expect(page.querySelector('[data-share-error]')?.textContent).toContain('kunde inte sparas');
      expect(shareText(page, 'name')).toBe('Jag');
    });

    it('is locked on an offset refund, which links to its purchase', async () => {
      const { page } = await render(
        details({
          amount: { amount: 50, currency: 'SEK' },
          share: { option: 'half', percent: 50, source: 'purchase' },
          offsets: [
            {
              purchase: {
                id: 3,
                description: 'Kläder',
                amount: { amount: -200, currency: 'SEK' },
                date: '2026-11-01',
              },
              amount: { amount: 50, currency: 'SEK' },
              category: null,
            },
          ],
        }),
      );

      expect(shareText(page, 'source')).toBe('Följer köpet');
      expect(page.querySelector('[data-share-purchase]')?.getAttribute('href')).toBe(
        '/transaktioner/3',
      );
      expect(optionButtons(page)).toHaveLength(0);
      expect(page.querySelector('[data-remove-share]')).toBeNull();
    });
  });

  describe('category', () => {
    const livsmedel: TransactionCategory = {
      category: { id: 2, name: 'Mat & Dryck', colour: 'green' },
      subcategory: { id: 12, name: 'Livsmedel', icon: 'shopping-basket' },
      confirmed: true,
    };

    const categoryText = (page: HTMLElement) =>
      page.querySelector('[data-category-name]')?.textContent?.replace(/\s+/g, ' ').trim();

    it('shows the category and subcategory with its icon', async () => {
      const { page } = await render(details({ category: livsmedel }));

      expect(categoryText(page)).toBe('Mat & Dryck / Livsmedel');
      expect(page.querySelector('[data-category] [data-badge]')?.getAttribute('aria-label')).toBe(
        'Livsmedel',
      );
    });

    it('shows a guessed category dimmed and confirms it with one tap', async () => {
      const guess = { ...livsmedel, confirmed: false };
      const rendered = await render(details({ category: guess }));
      const { page } = rendered;

      expect(page.querySelector('[data-category] [data-guessed]')).not.toBeNull();
      expect(page.querySelector('[data-category-guessed-note]')?.textContent?.trim()).toBe(
        'Gissad',
      );
      expect(page.querySelector('[data-guess-bar]')?.textContent).toContain('Stämmer gissningen?');

      store.responses['setCategory'] = { category: livsmedel, updatedSimilar: 0, others: [] };
      (page.querySelector('[data-confirm-category]') as HTMLButtonElement).click();
      expect(callsTo('setCategory')).toEqual([[5, 12]]);
      await rendered.fixture.whenStable();

      expect(page.querySelector('[data-category] [data-guessed]')).toBeNull();
      expect(page.querySelector('[data-confirm-category]')).toBeNull();
      expect(page.querySelector('[data-category-guessed-note]')).toBeNull();
      expect(TestBed.inject(ToastService).message()).toBe('Kategorin bekräftades');
    });

    it('says how many similar transactions were updated, if any', async () => {
      const rendered = await render(details({ category: { ...livsmedel, confirmed: false } }));
      const { page } = rendered;
      expect(page.querySelector('[data-similar-updated]')).toBeNull();

      store.responses['setCategory'] = { category: livsmedel, updatedSimilar: 1, others: [] };
      (page.querySelector('[data-confirm-category]') as HTMLButtonElement).click();
      await rendered.fixture.whenStable();
      rendered.fixture.detectChanges();

      expect(page.querySelector('[data-similar-updated]')?.textContent?.trim()).toBe(
        '1 liknande transaktion uppdaterades',
      );
    });

    it('offers no Stämmer for a confirmed category', async () => {
      const { page } = await render(details({ category: livsmedel }));

      expect(page.querySelector('[data-confirm-category]')).toBeNull();
      expect(page.querySelector('[data-category] [data-guessed]')).toBeNull();
    });

    it('says Okategoriserad when there is none', async () => {
      const { page } = await render(details());

      expect(categoryText(page)).toBe('Okategoriserad');
      expect(page.querySelector('[data-category] [data-uncategorised]')).not.toBeNull();
    });

    const restaurang: TransactionCategory = {
      category: { id: 2, name: 'Mat & Dryck', colour: 'green' },
      subcategory: { id: 13, name: 'Restaurang', icon: 'utensils-crossed' },
      confirmed: true,
    };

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
          { id: 16, name: 'Övrigt', icon: 'circle-ellipsis' },
        ],
      },
      {
        id: 3,
        name: 'Transport',
        kind: 'expense',
        colour: 'blue',
        icon: 'bus',
        fixed: false,
        subcategories: [
          { id: 20, name: 'Kollektivtrafik', icon: 'train-front' },
          { id: 21, name: 'Taxi', icon: 'car-taxi-front' },
        ],
      },
    ];

    async function openPicker(rendered: Awaited<ReturnType<typeof render>>) {
      listCategories = () => of(categories);
      (rendered.page.querySelector('[data-category-button]') as HTMLButtonElement).click();
      await rendered.fixture.whenStable();
    }

    const tileNames = (page: HTMLElement) =>
      Array.from(page.querySelectorAll('[data-picker-category]')).map((tile) =>
        tile.querySelector('[data-picker-category-name]')?.textContent?.trim(),
      );
    const chips = (page: HTMLElement) =>
      Array.from(page.querySelectorAll('[data-subcategory]')).map((c) => c.textContent?.trim());

    it('opens a picker with a tile per category in order, then the subcategories of the chosen one', async () => {
      const rendered = await render(details());
      expect(rendered.page.querySelector('[data-picker]')).toBeNull();

      await openPicker(rendered);
      expect(tileNames(rendered.page)).toEqual(['Mat & Dryck', 'Transport']);
      expect(chips(rendered.page)).toEqual([]);

      (rendered.page.querySelector('[data-category-tile="3"]') as HTMLButtonElement).click();
      await rendered.fixture.whenStable();
      expect(chips(rendered.page)).toEqual(['Kollektivtrafik', 'Taxi']);
    });

    it('opens on the current category', async () => {
      const rendered = await render(details({ category: livsmedel }));
      await openPicker(rendered);

      expect(chips(rendered.page)).toEqual(['Livsmedel', 'Restaurang', 'Övrigt']);
    });

    it('saves the chosen subcategory as confirmed and shows it', async () => {
      const rendered = await render(details({ category: livsmedel }));
      await openPicker(rendered);
      store.responses['setCategory'] = { category: restaurang, updatedSimilar: 0, others: [] };

      (rendered.page.querySelector('[data-subcategory="13"]') as HTMLButtonElement).click();
      expect(callsTo('setCategory')).toEqual([[5, 13]]);
      await rendered.fixture.whenStable();

      expect(categoryText(rendered.page)).toBe('Mat & Dryck / Restaurang');
      expect(rendered.page.querySelector('[data-picker]')).toBeNull();
      expect(TestBed.inject(ToastService).message()).toBe('Kategorin sparades');
    });

    it('removes the category, making the transaction uncategorised', async () => {
      const rendered = await render(details({ category: livsmedel }));

      store.responses['setCategory'] = { category: null, updatedSimilar: 0, others: [] };
      (rendered.page.querySelector('[data-remove-category]') as HTMLButtonElement).click();
      expect(callsTo('setCategory')).toEqual([[5, null]]);
      await rendered.fixture.whenStable();

      expect(categoryText(rendered.page)).toBe('Okategoriserad');
      expect(rendered.page.querySelector('[data-remove-category]')).toBeNull();
      expect(TestBed.inject(ToastService).message()).toBe('Kategorin togs bort');
    });

    it('says so when the categories cannot be fetched, and tries again on the next tap', async () => {
      const rendered = await render(details());
      const button = rendered.page.querySelector('[data-category-button]') as HTMLButtonElement;

      listCategories = () => throwError(() => new Error('failed'));
      button.click();
      await rendered.fixture.whenStable();
      expect(rendered.page.querySelector('[role="alert"]')?.textContent).toContain(
        'Kategorierna kunde inte hämtas',
      );
      expect(rendered.page.querySelector('[data-picker]')).toBeNull();

      listCategories = () => of(categories);
      button.click();
      await rendered.fixture.whenStable();
      expect(rendered.page.querySelector('[role="alert"]')).toBeNull();
      expect(rendered.page.querySelector('[data-picker]')).not.toBeNull();
    });

    it('keeps the category and says so when it cannot be saved', async () => {
      const rendered = await render(details({ category: livsmedel }));
      await openPicker(rendered);

      store.failures['setCategory'] = new Error('failed');
      (rendered.page.querySelector('[data-subcategory="13"]') as HTMLButtonElement).click();
      await rendered.fixture.whenStable();

      expect(categoryText(rendered.page)).toBe('Mat & Dryck / Livsmedel');
      expect(rendered.page.querySelector('[role="alert"]')?.textContent).toContain(
        'Kategorin kunde inte sparas',
      );
    });
  });

  describe('kvittning', () => {
    const purchase = {
      id: 3,
      description: 'Zalando',
      amount: { amount: -500, currency: 'SEK' },
      date: '2026-11-10',
    };
    const taxi = {
      id: 4,
      description: 'Taxi',
      amount: { amount: -300, currency: 'SEK' },
      date: '2026-11-12',
    };
    const refund = {
      id: 8,
      description: 'Zalando retur',
      amount: { amount: 200, currency: 'SEK' },
      date: '2026-12-05',
    };
    const sek = (amount: number) => ({ amount, currency: 'SEK' });
    const offsetsOf = (...parts: [typeof purchase, number][]): TransactionDetails['offsets'] =>
      parts.map(([p, amount]) => ({ purchase: p, amount: sek(amount), category: null }));
    const candidate = (p: typeof purchase, remaining = -p.amount.amount) => ({
      ...details(),
      ...p,
      offsetCount: 0,
      remaining,
    });
    const click = (selector: string) =>
      (document.querySelector(selector) as HTMLButtonElement).click();
    const saveButton = () => document.querySelector('[data-offset-save]') as HTMLButtonElement;
    const amountInput = (id: number) =>
      document.querySelector(`[data-offset-input="${id}"]`) as HTMLInputElement;

    async function openSheet(t: TransactionDetails, candidates = [candidate(purchase)]) {
      const rendered = await render(t);
      store.responses['offsetCandidates'] = { transactions: candidates };
      (
        rendered.page.querySelector('[data-offset-toggle], [data-edit-offset]') as HTMLButtonElement
      ).click();
      await rendered.fixture.whenStable();
      return rendered;
    }

    it('shows a purchase’s refunds at their offset amounts and its net amount', async () => {
      const { page } = await render(
        details({
          refunds: [{ refund, amount: sek(150) }],
          netAmount: { amount: -350, currency: 'SEK' },
        }),
      );

      expect(page.querySelector('[data-refund="8"]')?.getAttribute('href')).toBe(
        '/transaktioner/8',
      );
      expect(page.querySelector('[data-refund="8"]')?.textContent).toMatch(/150,00\skr/);
      expect(page.querySelector('[data-net-amount]')?.textContent?.trim()).toMatch(/^−350,00\skr$/);
      expect(page.querySelector('[data-offset-picker]')).toBeNull();
    });

    it('shows the purchase a refund is offset against, without a way to change its category', async () => {
      const { page } = await render(
        details({ amount: refund.amount, offsets: offsetsOf([purchase, 200]) }),
      );

      expect(page.querySelector('[data-offsets-purchase="3"]')?.getAttribute('href')).toBe(
        '/transaktioner/3',
      );
      expect(page.querySelector('[data-category-button]')).toBeNull();
      expect(page.querySelector('[data-remove-category]')).toBeNull();
    });

    it('shows each purchase of a refund offset against several, as Flera kategorier', async () => {
      const { page } = await render(
        details({
          amount: sek(500),
          ownerPart: 350,
          offsets: offsetsOf([purchase, 200], [taxi, 300]),
        }),
      );

      expect(
        page.querySelector('[data-category-name]')?.textContent?.replace(/\s+/g, ' ').trim(),
      ).toBe('Flera kategorier');
      expect(page.querySelector('[data-offsets] h2')?.textContent?.trim()).toBe(
        'Kvittad mot 2 köp',
      );
      expect(
        [...page.querySelectorAll('[data-offset-amount]')].map((e) => e.textContent?.trim()),
      ).toEqual([expect.stringMatching(/^200,00\skr$/), expect.stringMatching(/^300,00\skr$/)]);
      expect(page.querySelector('[data-share-purchases]')).not.toBeNull();
      expect(page.querySelectorAll('button[data-share]')).toHaveLength(0);
    });

    it('offers suggestions on a money-in transaction and saves the chosen purchase at the full refund', async () => {
      const rendered = await openSheet(details({ amount: refund.amount }));
      expect(callsTo('offsetCandidates')).toEqual([[5, '']]);
      expect(saveButton().disabled).toBe(true);

      click('[data-offset-candidate="3"]');
      rendered.fixture.detectChanges();
      expect(amountInput(3).value).toBe('200');
      expect(saveButton().disabled).toBe(false);

      store.responses['setOffset'] = details({
        amount: refund.amount,
        offsets: offsetsOf([purchase, 200]),
      });
      saveButton().click();
      expect(callsTo('setOffset')).toEqual([[5, [{ purchaseId: 3, amount: 200 }]]]);
      await rendered.fixture.whenStable();

      expect(rendered.page.querySelector('[data-offsets-purchase="3"]')).not.toBeNull();
      expect(TestBed.inject(ToastService).message()).toBe('Kvittningen sparades');
    });

    it('divides a refund over several purchases, saving only when the amounts add up', async () => {
      const rendered = await openSheet(details({ amount: sek(450) }), [
        candidate(purchase, 150),
        candidate(taxi),
      ]);

      click('[data-offset-candidate="3"]');
      click('[data-offset-candidate="4"]');
      rendered.fixture.detectChanges();
      expect([amountInput(3).value, amountInput(4).value]).toEqual(['150', '300']);
      expect(saveButton().disabled).toBe(false);

      amountInput(4).value = '250';
      amountInput(4).dispatchEvent(new Event('input'));
      rendered.fixture.detectChanges();
      expect(document.querySelector('[data-offset-left]')?.textContent?.trim()).toMatch(
        /^50,00\skr$/,
      );
      expect(saveButton().disabled).toBe(true);

      amountInput(3).value = '200';
      amountInput(3).dispatchEvent(new Event('input'));
      rendered.fixture.detectChanges();
      expect(document.querySelector('[data-offset-over]')).not.toBeNull();
      expect(saveButton().disabled).toBe(true);

      // Enter in an amount submits the sheet, which saves only amounts Spara would.
      (document.querySelector('[data-form]') as HTMLFormElement).dispatchEvent(new Event('submit'));
      expect(callsTo('setOffset')).toEqual([]);

      expect(document.querySelector('[data-offset-candidate="3"]')).toBeNull();
      click('[data-offset-unpick="3"]'); // removed: its amount is not divided anew
      rendered.fixture.detectChanges();
      expect(amountInput(3)).toBeNull();
      expect(document.querySelector('[data-offset-candidate="3"]')).not.toBeNull();
      expect(amountInput(4).value).toBe('250');
      expect(saveButton().disabled).toBe(true);
    });

    it('keeps the sheet and its amounts when saving fails, and removes a pick from the list of amounts', async () => {
      const rendered = await openSheet(details({ amount: sek(450) }), [
        candidate(purchase, 150),
        candidate(taxi),
      ]);
      click('[data-offset-candidate="3"]');
      click('[data-offset-candidate="4"]');
      rendered.fixture.detectChanges();
      store.failures['setOffset'] = new Error('failed');

      saveButton().click();
      await rendered.fixture.whenStable();

      expect(document.querySelector('[data-offset-error]')?.textContent).toContain(
        'kunde inte sparas',
      );
      expect(amountInput(4).value).toBe('300');
      click('[data-offset-unpick="3"]');
      rendered.fixture.detectChanges();
      expect(amountInput(3)).toBeNull();
    });

    it('edits an existing offset with its current amounts', async () => {
      const rendered = await openSheet(
        details({ amount: sek(500), offsets: offsetsOf([purchase, 200], [taxi, 300]) }),
        [candidate(taxi), candidate(purchase, 200)],
      );

      expect([amountInput(3).value, amountInput(4).value]).toEqual(['200', '300']);
      amountInput(3).value = '250';
      amountInput(3).dispatchEvent(new Event('input'));
      amountInput(4).value = '250';
      amountInput(4).dispatchEvent(new Event('input'));
      rendered.fixture.detectChanges();
      expect(document.querySelector('[data-offset-over]')).not.toBeNull();

      amountInput(3).value = '200';
      amountInput(3).dispatchEvent(new Event('input'));
      amountInput(4).value = '300';
      amountInput(4).dispatchEvent(new Event('input'));
      rendered.fixture.detectChanges();
      store.responses['setOffset'] = details({ amount: sek(500) });
      saveButton().click();
      expect(callsTo('setOffset')).toEqual([
        [
          5,
          [
            { purchaseId: 3, amount: 200 },
            { purchaseId: 4, amount: 300 },
          ],
        ],
      ]);
    });

    it('searches for any purchase', async () => {
      const rendered = await openSheet(details({ amount: refund.amount }), []);

      const input = document.querySelector('[data-offset-search]') as HTMLInputElement;
      input.value = 'zal';
      input.dispatchEvent(new Event('input'));
      await rendered.fixture.whenStable();

      expect(callsTo('offsetCandidates')).toEqual([
        [5, ''],
        [5, 'zal'],
      ]);
      expect(document.querySelector('[data-offset-empty]')?.textContent?.trim()).toBe(
        'Inga träffar',
      );
    });

    it('removes the offset', async () => {
      const rendered = await render(
        details({ amount: refund.amount, offsets: offsetsOf([purchase, 200]) }),
      );
      store.responses['setOffset'] = details({ amount: refund.amount });

      (rendered.page.querySelector('[data-remove-offset]') as HTMLButtonElement).click();
      expect(callsTo('setOffset')).toEqual([[5, []]]);
      await rendered.fixture.whenStable();

      expect(rendered.page.querySelector('[data-offsets]')).toBeNull();
      expect(rendered.page.querySelector('[data-offset-picker]')).not.toBeNull();
      expect(TestBed.inject(ToastService).message()).toBe('Kvittningen togs bort');
    });
  });

  it('has a collapsed Rådata section with pretty-printed JSON', async () => {
    const { page, fixture } = await render(details({ raw: '{"a":{"b":1}}' }));

    const raw = page.querySelector('[data-raw]') as HTMLElement;
    const toggle = raw.querySelector<HTMLButtonElement>('[data-disclosure-toggle]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent?.trim()).toBe('Rådata');
    expect(raw.querySelector('[data-raw-json]')).toBeNull();
    toggle.click();
    fixture.detectChanges();
    expect(raw.querySelector('[data-raw-json]')?.textContent).toBe(
      JSON.stringify({ a: { b: 1 } }, null, 2),
    );
  });

  it('says the transaction is gone, with a link to the list, when the id is unknown', async () => {
    const { page } = await render({ httpStatus: 404 });

    expect(page.querySelector('h1')?.textContent?.trim()).toBe('Transaktionen finns inte längre');
    expect(page.querySelector('a')?.getAttribute('href')).toBe('/transaktioner');
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('says Inte sparad for a transaction that was never opened while offline', async () => {
    TestBed.inject(Offline).markOffline();
    const { page } = await render({ httpStatus: 0 });

    expect(page.querySelector('[data-not-saved]')?.textContent).toContain('Inte sparad');
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows an error for other failures', async () => {
    const { page } = await render({ httpStatus: 500 });

    expect(page.querySelector('[role="alert"]')?.textContent).toContain('kunde inte hämtas');
  });

  it('goes back in history when the owner came from the list', async () => {
    const { fixture, page } = await render(details());
    const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => {});
    const router = TestBed.inject((await import('@angular/router')).Router);
    await router.navigateByUrl('/a');
    await router.navigateByUrl('/b');

    (page.querySelector('[data-back]') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(back).toHaveBeenCalled();
  });

  it('leads back to Att granska when the owner opened it from there', async () => {
    vi.spyOn(TestBed.inject(Location), 'getState').mockReturnValue(FROM_REVIEW);
    const { fixture, page } = await render(details());
    const router = TestBed.inject((await import('@angular/router')).Router);
    const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);

    expect(page.querySelector('[data-back]')?.textContent?.trim()).toBe('← Att granska');
    (page.querySelector('[data-back]') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(navigate).toHaveBeenCalledWith('/granska');
  });

  it('leads back to Transaktioner otherwise', async () => {
    const { page } = await render(details());

    expect(page.querySelector('[data-back]')?.textContent?.trim()).toBe('← Transaktioner');
  });

  describe('a manual transaction', () => {
    it('shows Manuell as its account, with edit and a confirmed delete, and no raw data', async () => {
      const { fixture, page, field } = await render(details({ account: null, raw: '{}' }));

      expect(field('account')).toBe('Manuell');
      expect(page.querySelector('[data-manual-pill]')?.textContent?.trim()).toBe('Manuell');
      expect(field('bank')).toBeNull();
      expect(page.querySelector('[data-raw]')).toBeNull();

      (page.querySelector('[data-menu-trigger]') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(page.querySelector('[data-edit]')?.getAttribute('href')).toBe(
        '/transaktioner/5/redigera',
      );
      expect(page.querySelector('[data-delete]')?.textContent?.trim()).toBe('Ta bort…');

      (page.querySelector('[data-delete]') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(callsTo('deleteManual')).toEqual([]);
      expect(document.querySelector('[role="alertdialog"] [data-confirm]')).not.toBeNull();
      (document.querySelector('[role="alertdialog"] [data-cancel]') as HTMLButtonElement).click();
      await fixture.whenStable();
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    });

    it('is deleted once confirmed', async () => {
      const { fixture, page } = await render(details({ account: null }));

      (page.querySelector('[data-menu-trigger]') as HTMLButtonElement).click();
      await fixture.whenStable();
      (page.querySelector('[data-delete]') as HTMLButtonElement).click();
      await fixture.whenStable();
      (document.querySelector('[data-confirm]') as HTMLButtonElement).click();
      expect(callsTo('deleteManual')).toEqual([[5]]);
      expect(TestBed.inject(ToastService).message()).toBe('Transaktionen togs bort');
    });

    it('offers neither for a bank transaction', async () => {
      const { page } = await render(details());

      expect(page.querySelector('[data-manual-actions]')).toBeNull();
    });
  });
});
