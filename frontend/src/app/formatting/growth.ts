import { APP_LOCALE } from './locale';
import { MoneyPipe } from './money.pipe';

const money = new MoneyPipe();
const PERCENT = new Intl.NumberFormat(APP_LOCALE, { maximumFractionDigits: 1 });

/** A growth in kr with a plus sign when it is positive, e.g. `+28 900,00 kr`. */
export const signedMoney = (value: number): string =>
  `${value > 0 ? '+' : ''}${money.transform(value)}`;

/** A growth in percent with a plus sign when it is positive, e.g. `+15,8 %`. */
export const signedPercent = (value: number): string =>
  `${value > 0 ? '+' : ''}${PERCENT.format(value)} %`;

/** The text colour of a growth: green when it grew, red when it fell, plain at zero. */
export const growthTone = (value: number): string =>
  value > 0 ? 'text-positive' : value < 0 ? 'text-danger' : '';
