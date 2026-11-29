import type { PartyNames } from '@bankapp/shared';
import { DEFAULT_NAMES } from './names';

/**
 * Who transfers the settlement balance to whom, as in _Att överföra: Partner → Jag_; null when
 * they are even. Positive means the partner transfers to the owner.
 */
export function transferParties(
  balance: number,
  names: PartyNames = DEFAULT_NAMES,
): { from: string; to: string } | null {
  if (balance === 0) return null;
  const [from, to] = balance > 0 ? [names.partner, names.owner] : [names.owner, names.partner];
  return { from, to };
}
