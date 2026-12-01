import type { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type {
  CategoriesResponse,
  TransactionCategory,
  TransactionDetails,
  TransactionsResponse,
} from '@bankapp/shared';
import { DATABASE } from '../src/db/database.module';
import type { AppDatabase } from '../src/db/database';
import { accounts, connections, transactions } from '../src/db/schema';
import { createApp } from '../src/app';
import { FakeEnableBankingClient, testConfig, api, storeOffset } from './support';

describe('categorising a transaction by hand', () => {
  let app: INestApplication;
  let db: AppDatabase;

  beforeEach(async () => {
    app = await createApp({
      config: testConfig,
      enableBanking: new FakeEnableBankingClient(),
      database: { inMemory: true },
    });
    await app.init();
    db = app.get<AppDatabase>(DATABASE);
    db.insert(connections)
      .values({ bankName: 'Swedbank', sessionId: 's', validUntil: new Date('2027-01-01') })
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
    db.insert(transactions)
      .values({
        accountId: 1,
        status: 'booked',
        amount: -250,
        currency: 'SEK',
        date: '2026-11-08',
        description: 'ICA Nara Hornstull',
        dedupKey: 'k1',
        raw: '{}',
        fetchedAt: new Date('2026-11-10T12:00:00Z'),
      })
      .run();
  });

  afterEach(() => app.close());

  async function subcategoryId(name: string, category: string): Promise<number> {
    const body = (await api(app).get('/api/categories').expect(200)).body as CategoriesResponse;
    const found = body.categories
      .find((c) => c.name === category)
      ?.subcategories.find((s) => s.name === name);
    if (!found) throw new Error(`No subcategory ${category} / ${name}`);
    return found.id;
  }

  const detail = async (id = 1): Promise<TransactionDetails> =>
    (await api(app).get(`/api/transactions/${id}`).expect(200)).body;
  const listed = async () =>
    ((await api(app).get('/api/transactions').expect(200)).body as TransactionsResponse)
      .transactions[0];
  const put = (body: unknown, id: string | number = 1) =>
    api(app)
      .put(`/api/transactions/${id}/category`)
      .send(body as object);

  it('starts out uncategorised', async () => {
    expect((await detail()).category).toBeNull();
    expect((await listed()).category).toBeNull();
  });

  it('saves the chosen subcategory as confirmed and shows it in the list and on the detail page', async () => {
    const livsmedel = await subcategoryId('Livsmedel', 'Mat & Dryck');

    const response = await put({ subcategoryId: livsmedel }).expect(200);

    const expected: TransactionCategory = {
      category: { id: expect.any(Number) as number, name: 'Mat & Dryck', colour: 'green' },
      subcategory: { id: livsmedel, name: 'Livsmedel', icon: 'shopping-basket' },
      confirmed: true,
    };
    expect(response.body).toEqual({ category: expected, updatedSimilar: 0, others: [] });
    expect((await detail()).category).toEqual(expected);
    expect((await listed()).category).toEqual(expected);
  });

  it('can be changed to another subcategory', async () => {
    await put({ subcategoryId: await subcategoryId('Livsmedel', 'Mat & Dryck') }).expect(200);

    await put({ subcategoryId: await subcategoryId('Alkohol', 'Mat & Dryck') }).expect(200);

    expect((await detail()).category?.subcategory.name).toBe('Alkohol');
  });

  it('can be removed, making the transaction uncategorised', async () => {
    await put({ subcategoryId: await subcategoryId('Livsmedel', 'Mat & Dryck') }).expect(200);

    const response = await put({ subcategoryId: null }).expect(200);

    expect(response.body).toEqual({ category: null, updatedSimilar: 0, others: [] });
    expect((await detail()).category).toBeNull();
  });

  it('refuses an unknown subcategory or a malformed body', async () => {
    await put({ subcategoryId: 9999 }).expect(400);
    await put({ subcategoryId: 'Livsmedel' }).expect(400);
    await put({}).expect(400);
    expect((await detail()).category).toBeNull();
  });

  it('answers 404 for an unknown transaction', async () => {
    const livsmedel = await subcategoryId('Livsmedel', 'Mat & Dryck');
    await put({ subcategoryId: livsmedel }, 99).expect(404);
    await put({ subcategoryId: livsmedel }, 'abc').expect(404);
  });

  describe('spreading to transactions with the same description', () => {
    const add = (
      id: number,
      description: string,
      extra: Partial<typeof transactions.$inferInsert> = {},
    ) =>
      db
        .insert(transactions)
        .values({
          accountId: 1,
          status: 'booked',
          amount: -100,
          currency: 'SEK',
          date: '2026-11-0' + id,
          description,
          dedupKey: `k${id}`,
          raw: '{}',
          fetchedAt: new Date('2026-11-10T12:00:00Z'),
          ...extra,
        })
        .run();
    const stored = (id: number) =>
      db.select().from(transactions).where(eq(transactions.id, id)).get()!;

    it('re-guesses guessed and uncategorised neighbours, and reports how many changed', async () => {
      const livsmedel = await subcategoryId('Livsmedel', 'Mat & Dryck');
      const alkohol = await subcategoryId('Alkohol', 'Mat & Dryck');
      add(2, 'ICA NARA HORNSTULL 123'); // uncategorised, same normalised description
      add(3, 'ica nara hornstull', { subcategoryId: alkohol }); // guessed differently
      add(4, 'ICA Nara Hornstull', { subcategoryId: livsmedel }); // guessed already the same
      add(5, 'Spotify'); // different description

      const response = await put({ subcategoryId: livsmedel }).expect(200);

      expect(response.body.updatedSimilar).toBe(2);
      for (const id of [2, 3, 4]) {
        expect(stored(id)).toMatchObject({ subcategoryId: livsmedel, categoryConfirmed: false });
      }
      expect(stored(5).subcategoryId).toBeNull();
    });

    it('reports the other transactions it changed, with their category now', async () => {
      const livsmedel = await subcategoryId('Livsmedel', 'Mat & Dryck');
      add(2, 'ICA Nara Hornstull');
      add(3, 'Spotify');
      add(4, 'Refund', { amount: 100 });
      storeOffset(db, 4, 1, 100);

      const response = await put({ subcategoryId: livsmedel }).expect(200);

      const others = response.body.others as { id: number; category: unknown }[];
      expect(others.map((o) => o.id).sort()).toEqual([2, 4]);
      for (const other of others) {
        expect(other.category).toMatchObject({ subcategory: { id: livsmedel } });
      }
      expect(others.find((o) => o.id === 4)?.category).toMatchObject({ confirmed: true });
      expect(others.find((o) => o.id === 2)?.category).toMatchObject({ confirmed: false });
    });

    it('reports refunds that become unconfirmed when the purchase loses its category', async () => {
      const livsmedel = await subcategoryId('Livsmedel', 'Mat & Dryck');
      await put({ subcategoryId: livsmedel }).expect(200);
      add(4, 'Refund', { amount: 100 });
      storeOffset(db, 2, 1, 100);
      await put({ subcategoryId: livsmedel }).expect(200);

      const response = await put({ subcategoryId: null }).expect(200);

      expect(response.body.others).toEqual([{ id: 2, category: null }]);
    });

    it('leaves confirmed neighbours alone, also those without a category', async () => {
      const livsmedel = await subcategoryId('Livsmedel', 'Mat & Dryck');
      const alkohol = await subcategoryId('Alkohol', 'Mat & Dryck');
      add(2, 'ICA Nara Hornstull', { subcategoryId: alkohol, categoryConfirmed: true });
      add(3, 'ICA Nara Hornstull', { subcategoryId: null, categoryConfirmed: true });

      const response = await put({ subcategoryId: livsmedel }).expect(200);

      expect(response.body.updatedSimilar).toBe(0);
      expect(stored(2)).toMatchObject({ subcategoryId: alkohol, categoryConfirmed: true });
      expect(stored(3)).toMatchObject({ subcategoryId: null, categoryConfirmed: true });
    });

    it('does not spread when the category is removed', async () => {
      const alkohol = await subcategoryId('Alkohol', 'Mat & Dryck');
      add(2, 'ICA Nara Hornstull', { subcategoryId: alkohol });

      const response = await put({ subcategoryId: null }).expect(200);

      expect(response.body).toEqual({ category: null, updatedSimilar: 0, others: [] });
      expect(stored(2).subcategoryId).toBe(alkohol);
    });
  });
});
