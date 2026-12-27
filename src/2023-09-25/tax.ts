// Reads, creates, changes and deletes tax rates.
// Written from https://www.freshbooks.com/api/taxes: `amount` is the rate in percent, as text, and
// `number` the tax number of the company, which is no code of the rate. A tax is deleted for good, so
// each one that is read is active. A tax belongs to no authority and to no line of a tax return.
// Test company, 2026-12-27: FreshBooks rounds a rate to 4 decimals without saying so, so one with more
// is refused here.

import { TaxRate as UnifiedTaxRate } from '@billfold/server';
import type { TaxRateUpdate } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { HandlerOf, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { given } from './map/body';
import type { Body } from './map/body';
import { present } from './map/common';
import type { Mapped } from './map/common';
import { NewYorkTime } from './map/times';
import { readsOf } from './reads';
import type { Endpoint } from './reads';
import { changeOne, createOne, eraseOne } from './writes';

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

const TAXES: Endpoint<z.infer<typeof Tax>, UnifiedTaxRate> = {
  path: 'taxes/taxes',
  names: ['taxes', 'tax'],
  type: 'tax_rate',
  searches: true,
  schema: Tax,
  map: taxFrom,
};

const LONG_RATE = {
  path: 'ratePercent',
  message: 'Give a percentage with at most 4 decimals.',
};

function taxBody({ name, ratePercent }: TaxRateUpdate): Result<Body> {
  const [, decimals = ''] = (ratePercent ?? '').split('.');
  return decimals.length > 4
    ? err(createError('unsupported', { issues: [LONG_RATE] }))
    : ok(given({ name, amount: ratePercent }));
}

export const taxRates: HandlerOf<'tax_rate'> = {
  ...readsOf(TAXES),
  create: async (ctx, input) => {
    const body = taxBody(input);
    return body.ok ? await createOne(ctx, TAXES, body.value) : body;
  },
  update: async (ctx, id, changes) => {
    const body = taxBody(changes);
    return body.ok
      ? await changeOne(ctx, TAXES, { id, body: body.value })
      : body;
  },
  delete: async (ctx, id) => await eraseOne(ctx, TAXES, id),
};
