import type { INestApplication } from '@nestjs/common';
import type {
  CategoriesResponse,
  OffsetCandidatesResponse,
  OverviewResponse,
  TransactionDetails,
  TransactionReviewResponse,
} from '@bankapp/shared';
import { DATABASE } from '../src/db/database.module';
import type { AppDatabase } from '../src/db/database';
import { accounts, connections, transactions } from '../src/db/schema';
import { createApp } from '../src/app';
import { FakeEnableBankingClient, testConfig, api } from './support';

describe('kvitta a refund against its purchase', () => {
  let app: INestApplication;
  let db: AppDatabase;
  let ids: Map<string, number>;

  beforeEach(async () => {
    app = await createApp({
      config: testConfig,
      enableBanking: new FakeEnableBankingClient(),
      database: { inMemory: true },
      now: () => new Date('2026-12-15T12:00:00Z'),
    });
    await app.init();
    db = app.get<AppDatabase>(DATABASE);
    db.insert(connections)
      .values({ bankName: 'Swedbank', sessionId: 's', validUntil: new Date('2027-06-01') })
      .run();
    db.insert(accounts)
      .values({
        connectionId: 1,
        identificationHash: 'h1',
        uid: 'u1',
        name: 'Lönekonto',
        type: 'payment',
        currency: 'SEK',
      })
      .run();
    const body = (await api(app).get('/api/categories').expect(200)).body as CategoriesResponse;
    ids = new Map(body.categories.flatMap((c) => c.subcategories).map((s) => [s.name, s.id]));
  });

  afterEach(() => app.close());

  let counter = 0;
  function store(
    amount: number,
    date: string,
    description: string,
    options: { subcategory?: string; confirmed?: boolean; status?: 'booked' | 'pending' } = {},
  ): number {
    counter += 1;
    return db
      .insert(transactions)
      .values({
        accountId: 1,
        status: options.status ?? 'booked',
        amount,
        currency: 'SEK',
        date,
        description,
        dedupKey: `k${counter}`,
        raw: '{}',
        fetchedAt: new Date('2026-12-10T12:00:00Z'),
        subcategoryId: options.subcategory === undefined ? null : ids.get(options.subcategory),
        categoryConfirmed: options.confirmed ?? false,
      })
      .returning({ id: transactions.id })
      .get().id;
  }

  /** Offsets the refund against each purchase at its offset amount; no parts removes the offset. */
  const link = (refund: number, ...parts: [purchaseId: number, amount: number][]) =>
    api(app)
      .put(`/api/transactions/${refund}/offset`)
      .send({ offsets: parts.map(([purchaseId, amount]) => ({ purchaseId, amount })) });
  const detail = async (id: number) =>
    (await api(app).get(`/api/transactions/${id}`).expect(200)).body as TransactionDetails;
  const spending = async (month: string, subcategory = 'Kläder & skor') => {
    const body = (await api(app).get('/api/overview').query({ month }).expect(200))
      .body as OverviewResponse;
    return {
      total: body.totals.spending,
      sub: body.categories.flatMap((c) => c.subcategories).find((s) => s.name === subcategory)
        ?.total,
    };
  };
  const review = async () =>
    (
      (await api(app).get('/api/transactions/review').expect(200)).body as TransactionReviewResponse
    ).transactions.map((t) => t.id);
  const candidates = async (id: number, q?: string) =>
    (
      (
        await api(app)
          .get(`/api/transactions/${id}/offset-candidates`)
          .query(q === undefined ? {} : { q })
          .expect(200)
      ).body as OffsetCandidatesResponse
    ).transactions.map((t) => t.id);

  it('gives the refund the purchase’s subcategory as confirmed, and follows later changes', async () => {
    const purchase = store(-500, '2026-11-10', 'Zalando', {
      subcategory: 'Kläder & skor',
      confirmed: true,
    });
    const refund = store(500, '2026-12-05', 'Zalando');

    const body = (await link(refund, [purchase, 500]).expect(200)).body as TransactionDetails;

    expect(body.category?.subcategory.name).toBe('Kläder & skor');
    expect(body.category?.confirmed).toBe(true);
    expect(body.offsets).toEqual([
      {
        purchase: {
          id: purchase,
          description: 'Zalando',
          amount: { amount: -500, currency: 'SEK' },
          date: '2026-11-10',
        },
        amount: { amount: 500, currency: 'SEK' },
        category: body.category,
      },
    ]);

    await api(app)
      .put(`/api/transactions/${purchase}/category`)
      .send({ subcategoryId: ids.get('Elektronik') })
      .expect(200);
    expect((await detail(refund)).category?.subcategory.name).toBe('Elektronik');
  });

  it('refuses to change a linked refund’s category directly', async () => {
    const purchase = store(-500, '2026-11-10', 'Zalando', {
      subcategory: 'Kläder & skor',
      confirmed: true,
    });
    const refund = store(500, '2026-12-05', 'Zalando');
    await link(refund, [purchase, 500]).expect(200);

    await api(app)
      .put(`/api/transactions/${refund}/category`)
      .send({ subcategoryId: ids.get('Elektronik') })
      .expect(409);
  });

  it('nets a full refund to 0 in the purchase’s month, across a month boundary', async () => {
    const purchase = store(-500, '2026-11-28', 'Zalando', {
      subcategory: 'Kläder & skor',
      confirmed: true,
    });
    const refund = store(500, '2026-12-05', 'Zalando');
    expect(await spending('2026-12')).toEqual({ total: 0, sub: undefined });

    await link(refund, [purchase, 500]).expect(200);

    expect(await spending('2026-11')).toEqual({ total: 0, sub: 0 });
    expect(await spending('2026-12')).toEqual({ total: 0, sub: undefined });
  });

  it('counts two partial refunds against one purchase, and shows the net amount', async () => {
    const purchase = store(-900, '2026-11-20', 'Restaurang Smak', {
      subcategory: 'Restaurang',
      confirmed: true,
    });
    const first = store(300, '2026-11-22', 'Swish Anna');
    const second = store(300, '2026-12-02', 'Swish Bo');
    await link(first, [purchase, 300]).expect(200);
    await link(second, [purchase, 300]).expect(200);

    expect(await spending('2026-11', 'Restaurang')).toEqual({ total: 300, sub: 300 });
    expect(await spending('2026-12', 'Restaurang')).toEqual({ total: 0, sub: undefined });

    const details = await detail(purchase);
    expect(details.refunds.map((r) => r.refund.id)).toEqual([second, first]);
    expect(details.netAmount).toEqual({ amount: -300, currency: 'SEK' });
    expect((await detail(first)).netAmount).toBeNull();
  });

  it('lists the refunds in the purchase’s month under its subcategory', async () => {
    const purchase = store(-500, '2026-11-28', 'Zalando', {
      subcategory: 'Kläder & skor',
      confirmed: true,
    });
    const refund = store(200, '2026-12-05', 'Zalando');
    await link(refund, [purchase, 200]).expect(200);

    const body = (
      await api(app)
        .get('/api/overview/transactions')
        .query({ month: '2026-11', subcategoryId: ids.get('Kläder & skor') })
        .expect(200)
    ).body as { transactions: { id: number }[] };
    expect(body.transactions.map((t) => t.id).sort()).toEqual([purchase, refund].sort());
  });

  it('restores the refund’s own month when the link is removed, keeping its category', async () => {
    const purchase = store(-500, '2026-11-28', 'Zalando', {
      subcategory: 'Kläder & skor',
      confirmed: true,
    });
    const refund = store(500, '2026-12-05', 'Zalando');
    await link(refund, [purchase, 500]).expect(200);

    const body = (await link(refund).expect(200)).body as TransactionDetails;

    expect(body.offsets).toEqual([]);
    expect(body.category?.subcategory.name).toBe('Kläder & skor');
    expect(body.category?.confirmed).toBe(true);
    expect(await spending('2026-11')).toEqual({ total: 500, sub: 500 });
    expect(await spending('2026-12')).toEqual({ total: -500, sub: -500 });
    expect((await detail(purchase)).refunds).toEqual([]);
  });

  it('hides a linked pair from Att granska once the purchase has a category', async () => {
    const guessed = store(-500, '2026-11-10', 'Zalando', { subcategory: 'Kläder & skor' });
    const refund = store(500, '2026-12-05', 'Zalando');
    expect(await review()).toEqual([refund, guessed]);

    await link(refund, [guessed, 500]).expect(200);

    expect(await review()).toEqual([]);
  });

  it('keeps only the purchase in Att granska while it has no category', async () => {
    const purchase = store(-500, '2026-11-10', 'Zalando');
    const refund = store(500, '2026-12-05', 'Zalando');

    await link(refund, [purchase, 500]).expect(200);

    expect(await review()).toEqual([purchase]);
    await api(app)
      .put(`/api/transactions/${purchase}/category`)
      .send({ subcategoryId: ids.get('Kläder & skor') })
      .expect(200);
    expect(await review()).toEqual([]);
  });

  it('only links a booked refund to a booked purchase of the right sign', async () => {
    const purchase = store(-500, '2026-11-10', 'Zalando', { subcategory: 'Kläder & skor' });
    const other = store(-100, '2026-11-11', 'Kiosk');
    const refund = store(500, '2026-12-05', 'Zalando');
    const pending = store(50, '2026-12-05', 'Zalando', { status: 'pending' });
    await link(refund, [purchase, 500]).expect(200);

    await link(purchase, [other, 500]).expect(400); // money out is not a refund
    await link(pending, [purchase, 50]).expect(400);
    await link(refund, [refund, 500]).expect(400); // a refund is not a purchase
    await link(other, [9999, 100]).expect(400);
    await link(9999, [purchase, 500]).expect(404);
  });

  describe('against several purchases', () => {
    /** An employer paying back a hotel in full and 90% of a taxi in one sum. */
    function expenses() {
      const hotel = store(-1000, '2026-11-10', 'Scandic', {
        subcategory: 'Hotell & boende',
        confirmed: true,
      });
      const taxi = store(-500, '2026-11-12', 'Taxi Stockholm', {
        subcategory: 'Taxi',
        confirmed: true,
      });
      const refund = store(1450, '2026-12-05', 'Lön utlägg');
      return { hotel, taxi, refund };
    }

    it('counts each offset amount under its purchase’s subcategory, leaving the rest as spending', async () => {
      const { hotel, taxi, refund } = expenses();

      await link(refund, [hotel, 1000], [taxi, 450]).expect(200);

      expect(await spending('2026-11', 'Hotell & boende')).toEqual({ total: 50, sub: 0 });
      expect((await spending('2026-11', 'Taxi')).sub).toBe(50);
      expect(await spending('2026-12', 'Taxi')).toEqual({ total: 0, sub: undefined });
    });

    it('lists the refund in each purchase’s drill-down at that offset amount only', async () => {
      const { hotel, taxi, refund } = expenses();
      await link(refund, [hotel, 1000], [taxi, 450]).expect(200);

      const body = (
        await api(app)
          .get('/api/overview/transactions')
          .query({ month: '2026-11', subcategoryId: ids.get('Taxi') })
          .expect(200)
      ).body as { transactions: { id: number; amount: { amount: number } }[] };
      expect(body.transactions.map((t) => [t.id, t.amount.amount])).toEqual([
        [refund, 450],
        [taxi, -500],
      ]);
    });

    it('lists the refund once in a drill-down where two of its purchases share the subcategory', async () => {
      const { hotel, taxi, refund } = expenses();
      const ride = store(-200, '2026-11-14', 'Taxi Göteborg', {
        subcategory: 'Taxi',
        confirmed: true,
      });
      await link(refund, [hotel, 1000], [taxi, 300], [ride, 150]).expect(200);

      const body = (
        await api(app).get('/api/overview/transactions').query({ month: '2026-11' }).expect(200)
      ).body as { transactions: { id: number; amount: { amount: number } }[] };
      expect(body.transactions.map((t) => [t.id, t.amount.amount])).toEqual([
        [refund, 1000],
        [refund, 450],
        [ride, -200],
        [taxi, -500],
        [hotel, -1000],
      ]);
    });

    it('shows each purchase with its offset amount and subcategory, and Flera kategorier in lists', async () => {
      const { hotel, taxi, refund } = expenses();

      const body = (await link(refund, [hotel, 1000], [taxi, 450]).expect(200))
        .body as TransactionDetails;

      expect(body.category).toBeNull();
      expect(
        body.offsets.map((o) => [o.purchase.id, o.amount.amount, o.category?.subcategory.name]),
      ).toEqual([
        [hotel, 1000, 'Hotell & boende'],
        [taxi, 450, 'Taxi'],
      ]);
      expect((await detail(taxi)).refunds.map((r) => [r.refund.id, r.amount.amount])).toEqual([
        [refund, 450],
      ]);
      expect((await detail(taxi)).netAmount).toEqual({ amount: -50, currency: 'SEK' });
      const listed = (
        (await api(app).get('/api/transactions').expect(200)).body as {
          transactions: { id: number; offsetCount: number; category: unknown }[];
        }
      ).transactions.find((t) => t.id === refund)!;
      expect(listed).toMatchObject({ offsetCount: 2, category: null });
      expect(await review()).toEqual([]);
    });

    it('is not listed as uncategorised, nor counted twice as such in the overview', async () => {
      const hotel = store(-1000, '2026-11-10', 'Scandic');
      const taxi = store(-500, '2026-11-12', 'Taxi Stockholm');
      const refund = store(1450, '2026-11-20', 'Lön utlägg');
      await link(refund, [hotel, 1000], [taxi, 450]).expect(200);

      const listed = (
        (await api(app).get('/api/transactions').query({ categories: 'none' }).expect(200))
          .body as { transactions: { id: number }[] }
      ).transactions.map((t) => t.id);
      expect(listed.sort()).toEqual([hotel, taxi].sort());
      const body = (await api(app).get('/api/overview').query({ month: '2026-11' }).expect(200))
        .body as OverviewResponse;
      expect(body.uncategorised).toBe(3);
    });

    it('refuses offset amounts that do not add up to the refund, or exceed what is left', async () => {
      const { hotel, taxi, refund } = expenses();
      await link(store(100, '2026-11-20', 'Swish'), [taxi, 100]).expect(200);

      await link(refund, [hotel, 1000], [taxi, 449]).expect(400);
      await link(refund, [hotel, 1000], [taxi, 451]).expect(400);
      await link(refund, [hotel, 1050], [taxi, 400]).expect(400); // more than the hotel
      await link(refund, [hotel, 950], [taxi, 500]).expect(400); // 100 of the taxi is offset already
      await link(refund, [hotel, 1000], [hotel, 450]).expect(400);
      await link(refund, [hotel, 1000], [taxi, 0]).expect(400);
      expect((await detail(refund)).offsets).toEqual([]);
      await link(refund, [hotel, 1000], [taxi, 450]).expect(400); // still 50 short
      await link(
        refund,
        [hotel, 1000],
        [taxi, 400],
        [store(-50, '2026-11-01', 'Parkering'), 50],
      ).expect(200);
    });

    it('edits an offset in place', async () => {
      const { hotel, taxi, refund } = expenses();
      await link(refund, [hotel, 1000], [taxi, 450]).expect(200);

      await link(refund, [hotel, 950], [taxi, 500]).expect(200);

      expect((await detail(refund)).offsets.map((o) => o.amount.amount)).toEqual([950, 500]);
      expect((await spending('2026-11', 'Hotell & boende')).sub).toBe(50);
    });

    it('returns the refund to Att granska, guessed again, when the offset is removed', async () => {
      const { hotel, taxi, refund } = expenses();
      await link(refund, [hotel, 1000], [taxi, 450]).expect(200);

      const body = (await link(refund).expect(200)).body as TransactionDetails;

      expect(body.offsets).toEqual([]);
      expect(body.category?.confirmed ?? false).toBe(false);
      expect(await review()).toEqual([refund]);
      expect(await spending('2026-11', 'Taxi')).toEqual({ total: 1500, sub: 500 });
    });

    it('becomes a single offset again with its purchase’s category', async () => {
      const { hotel, taxi, refund } = expenses();
      await link(refund, [hotel, 1000], [taxi, 450]).expect(200);
      const single = store(-1450, '2026-11-15', 'Resa', { subcategory: 'Taxi', confirmed: true });

      const body = (await link(refund, [single, 1450]).expect(200)).body as TransactionDetails;

      expect(body.category).toMatchObject({ subcategory: { name: 'Taxi' }, confirmed: true });
    });
  });

  describe('suggestions', () => {
    it('lists purchases with something left from the 90 days before, a matching amount on top, then by date', async () => {
      const refund = store(300, '2026-12-05', 'Utlägg');
      const older = store(-900, '2026-10-20', 'Hotell');
      const near = store(-305, '2026-11-01', 'Zalando'); // within max(2 kr, 2%) of 300
      const closest = store(-120, '2026-12-01', 'Taxi');
      const smaller = store(-50, '2026-11-30', 'Kiosken'); // less than the refund, still listed
      const used = store(-200, '2026-12-02', 'Lunch');
      await link(store(200, '2026-12-03', 'Swish'), [used, 200]); // nothing left of it
      store(-300, '2026-08-01', 'Zalando'); // outside the window
      store(-300, '2026-12-06', 'Zalando'); // after the refund

      expect(await candidates(refund)).toEqual([near, closest, smaller, older]);
    });

    it('says what is left of each purchase, and lists the refund’s own purchases first', async () => {
      const refund = store(300, '2026-12-05', 'Utlägg');
      const half = store(-400, '2026-11-20', 'Hotell');
      const other = store(-100, '2026-12-01', 'Taxi');
      await link(store(150, '2026-11-25', 'Swish'), [half, 150]);
      await link(refund, [half, 250], [other, 50]);

      const body = (await api(app).get(`/api/transactions/${refund}/offset-candidates`).expect(200))
        .body as OffsetCandidatesResponse;
      expect(body.transactions.map((t) => [t.id, t.remaining])).toEqual([
        [other, 100],
        [half, 250],
      ]);
    });

    it('does not suggest purchases that are refunds themselves or for money out', async () => {
      const refund = store(300, '2026-12-05', 'Zalando');
      store(100, '2026-11-30', 'Zalando');
      expect(await candidates(refund)).toEqual([]);
      const purchase = store(-300, '2026-11-30', 'Zalando');
      expect(await candidates(purchase)).toEqual([]);
    });

    it('searches any purchase by description when given a text, newest first', async () => {
      const refund = store(300, '2026-12-05', 'Swish Anna');
      const old = store(-50, '2025-01-02', 'Restaurang Smak');
      const recent = store(-900, '2026-11-20', 'RESTAURANG Smak AB');
      store(-900, '2026-11-20', 'Kiosken');

      expect(await candidates(refund, 'restaurang')).toEqual([recent, old]);
    });
  });
});
