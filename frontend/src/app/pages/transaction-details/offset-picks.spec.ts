import type { OffsetTransaction } from '@bankapp/shared';
import { offsetStatus, pick, unpick, type OffsetPick } from './offset-picks';

const purchase = (id: number, amount: number): OffsetTransaction => ({
  id,
  description: `Köp ${id}`,
  amount: { amount, currency: 'SEK' },
  date: '2026-11-01',
});
const texts = (picks: OffsetPick[]) => picks.map((p) => [p.purchase.id, p.text]);

describe('offset picks', () => {
  it('gives a single purchase the full refund', () => {
    expect(texts(pick([], purchase(1, -2000), 2000, 1450))).toEqual([[1, '1450']]);
  });

  it('prefills each with what is left of it in the order picked, the last taking the rest', () => {
    let picks = pick([], purchase(1, -1000), 1000, 1450);
    picks = pick(picks, purchase(2, -500), 500, 1450);
    expect(texts(picks)).toEqual([
      [1, '1000'],
      [2, '450'],
    ]);
    picks = pick(picks, purchase(3, -300), 300, 1450);
    expect(texts(picks)).toEqual([
      [1, '1000'],
      [2, '450'],
      [3, '0'],
    ]);
  });

  it('uses what other refunds have left of a purchase', () => {
    let picks = pick([], purchase(1, -1000), 250.5, 600);
    picks = pick(picks, purchase(2, -500), 500, 600);
    expect(texts(picks)).toEqual([
      [1, '250,5'],
      [2, '349,5'],
    ]);
  });

  it('does not redistribute an unticked purchase’s amount', () => {
    let picks = pick([], purchase(1, -1000), 1000, 1450);
    picks = pick(picks, purchase(2, -500), 500, 1450);
    picks = unpick(picks, 2);
    expect(texts(picks)).toEqual([[1, '1000']]);
    expect(offsetStatus(picks, 1450)).toEqual({ left: 450, over: [], valid: false });
  });

  it('can be saved only when the amounts add up to the refund and each is within its purchase', () => {
    const picks: OffsetPick[] = [
      { purchase: purchase(1, -1000), remaining: 1000, text: '1000' },
      { purchase: purchase(2, -500), remaining: 500, text: '450' },
    ];
    expect(offsetStatus(picks, 1450)).toEqual({ left: 0, over: [], valid: true });
    expect(offsetStatus([picks[0]!, { ...picks[1]!, text: '449,99' }], 1450)).toEqual({
      left: 0.01,
      over: [],
      valid: false,
    });
    expect(
      offsetStatus(
        [
          { ...picks[0]!, text: '1050' },
          { ...picks[1]!, text: '400' },
        ],
        1450,
      ),
    ).toEqual({ left: 0, over: [1], valid: false });
    expect(offsetStatus([picks[0]!, { ...picks[1]!, text: 'x' }], 1450).valid).toBe(false);
    expect(
      offsetStatus(
        [
          { ...picks[0]!, text: '1450' },
          { ...picks[1]!, text: '0' },
        ],
        1450,
      ).valid,
    ).toBe(false);
    expect(offsetStatus([], 1450).valid).toBe(false);
  });
});
