// Reads tax rates.
// Written from https://www.freshbooks.com/api/taxes: `amount` is the rate in percent, as text, and
// `number` the tax number of the company, which is no code of the rate. A tax is deleted for good, so
// each one that is read is active.

import { TaxRate as UnifiedTaxRate } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { present } from './map/common';
import type { Mapped } from './map/common';
import { NewYorkTime } from './map/times';
import { readsOf } from './reads';

const Tax = z.object({
  id: z.int(),
  name: z.string(),
  amount: z.string(),
  updated: NewYorkTime.nullish(),
});

export const taxFrom = ({
  id,
  name,
  amount,
  updated,
}: z.infer<typeof Tax>): Mapped<UnifiedTaxRate> =>
  UnifiedTaxRate.safeParse(
    present({
      id: String(id),
      status: 'active',
      name,
      ratePercent: amount,
      updatedAt: updated,
    }),
  ).data;

export const taxRates: HandlerOf<'tax_rate'> = readsOf({
  path: 'taxes/taxes',
  names: ['taxes', 'tax'],
  type: 'tax_rate',
  searches: true,
  schema: Tax,
  map: taxFrom,
});
