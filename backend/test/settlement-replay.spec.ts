import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ShareOption } from '@bankapp/shared';
import {
  replaySettlement,
  type ReplayInput,
  type ReplaySetting,
  type ReplayTransaction,
} from '../src/settlement/replay';

const TODAY = '2026-11-15';

let counter = 0;
/** A purchase on the 50/50 card, paid by the owner. */
function tx(
  date: string,
  amount: number,
  values: Partial<ReplayTransaction> = {},
): ReplayTransaction {
  counter += 1;
  return {
    id: counter,
    date,
    description: `Köp ${counter}`,
    amount,
    paidBy: 'owner',
    status: 'booked',
    shareOption: 'half' as ShareOption,
    sharePercent: 50,
    kind: 'expense',
    categoryName: 'Mat',
    subcategoryName: 'Livsmedel',
    accountName: 'Coop Mastercard',
    icon: null,
    colour: null,
    ...values,
  };
}
const settlement = (amount: number, date: string, values: Partial<ReplayTransaction> = {}) =>
  tx(date, amount, {
    kind: 'transfer',
    categoryName: 'Överföring',
    subcategoryName: 'Avräkning delade utgifter',
    shareOption: 'me',
    sharePercent: 100,
    accountName: 'Lönekonto',
    ...values,
  });
const setting = (id: number, amount: number, asOf: string): ReplaySetting => ({ id, amount, asOf });

function replay(input: Partial<ReplayInput>) {
  return replaySettlement({ settings: [], transactions: [], today: TODAY, ...input });
}
const balanceOf = (input: Partial<ReplayInput>) => replay(input).balance;

describe('replaySettlement: balance settings', () => {
  it('has no balance before the first setting', () => {
    expect(replay({ transactions: [tx('2026-11-10', -1000)] })).toEqual({
      balance: null,
      periods: [],
      balanceSettings: [],
    });
  });

  it.each([
    {
      name: 'a setting made later wins even when its day is earlier',
      settings: [setting(1, 5000, '2026-11-15'), setting(2, 4000, '2026-11-10')],
      transactions: [tx('2026-11-12', -1000)],
      balance: 4500,
      history: [4000, 5000],
    },
    {
      name: 'the latest setting is the balance, earlier ones stay in the history',
      settings: [setting(1, 100, '2026-11-01'), setting(2, 50, '2026-11-10')],
      transactions: [tx('2026-11-05', -1000)],
      balance: 50,
      history: [50, 100],
    },
  ])('$name', ({ settings, transactions, balance, history }) => {
    const result = replay({ settings, transactions });
    expect(result.balance).toBe(balance);
    expect(result.balanceSettings.map((s) => s.amount)).toEqual(history);
  });

  it('counts only transactions dated on or after the setting’s day', () => {
    expect(
      balanceOf({
        settings: [setting(1, 100, '2026-11-01')],
        transactions: [tx('2026-10-31', -1000), tx('2026-11-01', -1000)],
      }),
    ).toBe(600);
  });
});

describe('replaySettlement: what moves the balance', () => {
  const from = [setting(1, 0, '2026-11-01')];

  it.each([
    { name: 'the partner’s part of a 50/50 purchase', t: tx('2026-11-10', -1000), balance: 500 },
    {
      name: 'minus the partner’s part of a refund or income',
      t: tx('2026-11-02', 200),
      balance: -100,
    },
    {
      name: 'the owner’s part of a purchase the partner paid, as a debt',
      t: tx('2026-11-02', -1000, { paidBy: 'partner' }),
      balance: -500,
    },
    {
      name: 'not a not-shared transaction',
      t: tx('2026-11-02', -1000, { shareOption: 'me', sharePercent: 100 }),
      balance: 0,
    },
    {
      name: 'a not-shared transaction paid by the partner, whole',
      t: tx('2026-11-02', -1000, { shareOption: 'me', sharePercent: 100, paidBy: 'partner' }),
      balance: -1000,
    },
    {
      name: 'a partner-share purchase in full',
      t: tx('2026-11-02', -1000, { shareOption: 'partner', sharePercent: 0 }),
      balance: 1000,
    },
    {
      name: 'not a card payment, which is a transfer',
      t: tx('2026-11-12', 1000, { kind: 'transfer', subcategoryName: 'Kortbetalning' }),
      balance: 0,
    },
    {
      name: 'an uncategorised transaction',
      t: tx('2026-11-02', -100, { kind: null, categoryName: null, subcategoryName: null }),
      balance: 50,
    },
    {
      name: 'a pending transaction',
      t: tx('2026-11-03', -300, { status: 'pending' }),
      balance: 150,
    },
    {
      name: 'a settlement, lowering it, booked or pending',
      t: settlement(300, '2026-11-05', { status: 'pending' }),
      balance: -300,
    },
    {
      name: 'the owner paying the partner, raising it',
      t: settlement(-200, '2026-11-05'),
      balance: 200,
    },
  ])('$name', ({ t, balance }) => {
    expect(balanceOf({ settings: from, transactions: [t] })).toBe(balance);
  });

  it('lets a settlement leave the balance negative', () => {
    expect(
      balanceOf({
        settings: [setting(1, 100, '2026-11-01')],
        transactions: [settlement(400, '2026-11-05')],
      }),
    ).toBe(-300);
  });

  it('rounds to whole öre', () => {
    expect(balanceOf({ settings: from, transactions: [tx('2026-11-02', -10.05)] })).toBe(5.02);
  });

  it('names a manual transaction Manuell and keeps icon and colour', () => {
    const { periods } = replay({
      settings: from,
      transactions: [
        tx('2026-11-02', -100, {
          accountName: null,
          icon: 'car',
          colour: 'green',
        }),
      ],
    });
    expect(periods[0]?.items[0]).toMatchObject({
      accountName: 'Manuell',
      icon: 'car',
      colour: 'green',
    });
  });
});

describe('replaySettlement: periods are calendar months', () => {
  const summary = (periods: ReturnType<typeof replay>['periods']) =>
    periods.map((p) => [p.month, p.current, p.carriedIn, p.paid, p.carriedOut]);

  it('has one current period for today’s month when the setting was made this month', () => {
    const { periods } = replay({ settings: [setting(1, 100, '2026-11-01')] });
    expect(summary(periods)).toEqual([['2026-11', true, 0, 0, 100]]);
  });

  it('lists every month from the first setting to today, newest first, carrying the balance on', () => {
    const first = tx('2026-09-05', -1000);
    const { periods, balance } = replay({
      settings: [setting(1, 100, '2026-09-01')],
      transactions: [first, settlement(550, '2026-09-20'), tx('2026-11-02', -400)],
    });
    expect(balance).toBe(250);
    expect(summary(periods)).toEqual([
      ['2026-11', true, 50, 0, 250],
      ['2026-10', false, 50, 0, 50],
      ['2026-09', false, 0, 550, 50],
    ]);
    expect(periods[2]?.items).toMatchObject([
      { transactionId: first.id, amount: -1000, share: 'half', partnerPart: 500 },
    ]);
    expect(periods[2]?.balanceSettings).toEqual([{ amount: 100, asOf: '2026-09-01' }]);
  });

  it('does not split a month by settlements, which are listed as payments', () => {
    const purchase = tx('2026-11-05', -1000);
    const a = settlement(100, '2026-11-14');
    const b = settlement(200, '2026-11-12');
    const { periods, balance } = replay({
      settings: [setting(1, 0, '2026-11-01')],
      transactions: [purchase, a, b],
    });
    expect(balance).toBe(200);
    expect(periods).toHaveLength(1);
    expect(periods[0]).toMatchObject({ paid: 300, carriedIn: 0, carriedOut: 200 });
    expect(periods[0]?.payments.map((p) => [p.transactionId, p.date, p.amount])).toEqual([
      [b.id, '2026-11-12', 200],
      [a.id, '2026-11-14', 100],
    ]);
    expect(periods[0]?.items.map((i) => i.transactionId)).toEqual([purchase.id]);
  });

  it('carries out what was spent after a settlement on the 28th into the next month', () => {
    const { periods } = replay({
      settings: [setting(1, 0, '2026-10-01')],
      transactions: [
        tx('2026-10-05', -1000),
        settlement(500, '2026-10-28'),
        tx('2026-10-30', -300),
        tx('2026-11-03', -100),
      ],
    });
    expect(summary(periods)).toEqual([
      ['2026-11', true, 150, 0, 200],
      ['2026-10', false, 0, 500, 150],
    ]);
  });

  it('puts each transaction in its own date’s month, the 1st and the last day included', () => {
    const last = tx('2026-10-31', -200);
    const first = tx('2026-11-01', -200);
    const { periods } = replay({
      settings: [setting(1, 0, '2026-10-01')],
      transactions: [first, last],
    });
    expect(periods[0]?.items.map((i) => i.transactionId)).toEqual([first.id]);
    expect(periods[1]?.items.map((i) => i.transactionId)).toEqual([last.id]);
  });

  it('counts a transaction dated after today in the current month', () => {
    const later = tx('2026-12-02', -200);
    const { periods } = replay({
      settings: [setting(1, 0, '2026-11-01')],
      transactions: [later],
    });
    expect(periods.map((p) => p.month)).toEqual(['2026-11']);
    expect(periods[0]?.items.map((i) => i.transactionId)).toEqual([later.id]);
  });

  it('shows a balance setting in the month where it applies', () => {
    const { periods } = replay({
      settings: [setting(1, 100, '2026-10-01'), setting(2, 700, '2026-11-01')],
      transactions: [settlement(100, '2026-10-05')],
    });
    expect(periods[0]?.balanceSettings).toEqual([{ amount: 700, asOf: '2026-11-01' }]);
    expect(periods[1]?.balanceSettings).toEqual([{ amount: 100, asOf: '2026-10-01' }]);
    expect(summary(periods)).toEqual([
      ['2026-11', true, 0, 0, 700],
      ['2026-10', false, 0, 100, 0],
    ]);
  });
});

describe('the replay module', () => {
  it('imports no database, clock, filesystem or Nest code', () => {
    const source = readFileSync(join(__dirname, '../src/settlement/replay.ts'), 'utf8');
    const imports = [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.filter((i) => /nestjs|drizzle|\/db\/|clock|^node:|reports/.test(i!))).toEqual(
      [],
    );
    expect(imports.length).toBeGreaterThan(0);
  });
});
