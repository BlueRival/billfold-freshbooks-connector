// The lines of what goes to a client: an invoice or a credit.
// Written from https://www.freshbooks.com/api/invoices and https://www.freshbooks.com/api/credits. The amount
// is the quantity times the price, without tax. A line has a name and a description, either of which
// may be empty, and up to two taxes by name and percent.

import { z } from 'zod';
import { taxRateIdOf } from '../known';
import type { Tax } from '../known';
import { Money } from './money';
import type { Minor } from './money';

const Text = z.string().nullish();

/** A percent, as text. */
const Percent = z.coerce.number().nullish();

export const Line = z.object({
  name: Text,
  description: Text,
  qty: z.string(),
  unit_cost: Money,
  amount: Money,
  taxName1: Text,
  taxAmount1: Percent,
  taxName2: Text,
  taxAmount2: Percent,
});
type Line = z.infer<typeof Line>;

export const lineFrom = (id: number | string, line: Line, minor: Minor) => ({
  id: String(id),
  description: [line.name, line.description].filter(Boolean).join('\n'),
  quantity: line.qty,
  unitPrice: line.unit_cost.amount,
  amount: minor(line.amount),
});

/** The id of the tax rate of a line, when it has one that is there. */
export const taxOf = (line: Line, taxes: readonly Tax[]): string | undefined =>
  taxRateIdOf(
    {
      name1: line.taxName1,
      percent1: line.taxAmount1,
      name2: line.taxName2,
      percent2: line.taxAmount2,
    },
    taxes,
  );

export const areTaxed = (lines: readonly Line[]): boolean =>
  lines.some(
    ({ taxName1, taxName2 }) => Boolean(taxName1) || Boolean(taxName2),
  );

interface Amount {
  readonly amount: number | undefined;
}

export const sumOf = (lines: readonly Amount[]): number =>
  lines.reduce((sum, { amount = Number.NaN }) => sum + amount, 0);
