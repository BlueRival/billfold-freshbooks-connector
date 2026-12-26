// Amounts of money. FreshBooks gives each as a decimal text with its currency:
// https://www.freshbooks.com/api/payments, "string-decimal amount".

import { toMinorUnits } from '@billfold/server';
import type { CurrencyCode } from '@billfold/server';
import { z } from 'zod';

export const Money = z.object({ amount: z.string() });

/** The amount in minor units, or nothing when the currency does not allow it. */
export type Minor = (money: z.infer<typeof Money>) => number | undefined;

export const minorIn =
  (currency: CurrencyCode): Minor =>
  ({ amount }) => {
    const minor = toMinorUnits(amount, currency);
    return minor.ok ? minor.value : undefined;
  };
