import { transferParties } from './balance-display';

describe('who transfers the balance', () => {
  const names = { owner: 'Kim', partner: 'Robin' };

  it.each([
    [120, { from: 'Robin', to: 'Kim' }],
    [-0.01, { from: 'Kim', to: 'Robin' }],
    [0, null],
  ])('says who transfers to whom for %d', (balance, expected) => {
    expect(transferParties(balance, names)).toEqual(expected);
  });

  it('falls back to Partner and Jag without names', () => {
    expect(transferParties(50)).toEqual({ from: 'Partner', to: 'Jag' });
  });
});
