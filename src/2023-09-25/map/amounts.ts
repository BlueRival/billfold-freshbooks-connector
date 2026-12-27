// The amount of a line, as FreshBooks works it out: the quantity times the price, rounded half away
// from zero to the digits of the currency (test company, 2026-12-26: 1.005 gave 1.01, 1.025 gave 1.03
// and -1.005 gave -1.01).

import { fromMinorUnits, toMinorUnits } from '@billfold/server';
import type { CurrencyCode } from '@billfold/server';

/** An amount as FreshBooks takes it. A currency without amounts gives nothing. */
export function moneyTo(amount: number, code: CurrencyCode) {
  const value = fromMinorUnits(amount, code);
  return { amount: value.ok ? value.value : '', code };
}

const placesOf = (decimal: string): number => {
  const point = decimal.indexOf('.');
  return point < 0 ? 0 : decimal.length - point - 1;
};
const wholeOf = (decimal: string): bigint => BigInt(decimal.replace('.', ''));

const ten = (power: number): bigint => 10n ** BigInt(power);

/** The quantity times the price, in minor units. */
export function lineAmount(
  quantity: string,
  unitPrice: string,
  currency: CurrencyCode,
): number {
  const one = toMinorUnits('1', currency);
  const top =
    wholeOf(quantity) *
    wholeOf(unitPrice) *
    BigInt(one.ok ? Math.round(one.value) : 0);
  const bottom = ten(placesOf(quantity) + placesOf(unitPrice));
  const sign = top < 0n ? -1n : 1n;
  return Number(((top * sign + bottom / 2n) / bottom) * sign);
}
