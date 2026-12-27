// What the writes of an invoice, a bill and a credit have in common.
// Written from https://www.freshbooks.com/api/invoices, https://www.freshbooks.com/api/bills and
// https://www.freshbooks.com/api/credits (opened 2026-12-26). FreshBooks works out every amount itself,
// so an amount that it would not come to is refused before anything is sent.

import type {
  BillfoldError,
  CurrencyCode,
  DocumentLineWrite,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { readTaxes } from '../known';
import type { Tax } from '../known';
import type { Body } from './body';
import { lineAmount, moneyTo } from './amounts';

export type Issue = NonNullable<BillfoldError['issues']>[number];

export const NO_VALUE = 'This connection cannot write this value.';
const NOT_THE_AMOUNT = 'The amount is not the quantity times the price.';
const NOT_THERE = 'There is no such record.';

export const unsupported = (issues: readonly Issue[]) =>
  err(createError('unsupported', { issues }));
export const rejected = (issues: readonly Issue[]) =>
  err(createError('rejected', { reason: 'other', issues }));

export const notThere = (path: string): Issue => ({ path, message: NOT_THERE });

/** What the lines of a document are written with. */
export interface LineSetting {
  readonly currency: CurrencyCode;
  readonly taxMode?: string | undefined;
  readonly taxes: readonly Tax[];
}

/** The quantity, the price and the tax of a line, before they get the names of the document. */
export function lineTo(line: DocumentLineWrite, setting: LineSetting) {
  const { quantity = '1', unitPrice, amount, taxRateId } = line;
  const price = unitPrice ?? moneyTo(amount, setting.currency).amount;
  const tax = setting.taxes.find(({ id }) => String(id) === taxRateId);
  return {
    description: line.description ?? '',
    quantity,
    price: { amount: price, code: setting.currency },
    taxName: tax?.name ?? null,
    taxPercent: tax?.amount ?? null,
    amount: lineAmount(quantity, price, setting.currency),
  };
}

/** What FreshBooks would not keep of the lines. */
const amountIssues = (
  lines: readonly DocumentLineWrite[],
  setting: LineSetting,
): readonly Issue[] =>
  lines.flatMap((line, index) => [
    ...(lineTo(line, setting).amount === line.amount
      ? []
      : [{ path: `lines.${String(index)}.amount`, message: NOT_THE_AMOUNT }]),
    ...(setting.taxMode === 'none' && line.taxRateId !== undefined
      ? [{ path: `lines.${String(index)}.taxRateId`, message: NO_VALUE }]
      : []),
  ]);

/** The tax rates of the lines that are not there. */
const taxIssues = (
  lines: readonly DocumentLineWrite[],
  taxes: readonly Tax[],
): readonly Issue[] =>
  lines.flatMap(({ taxRateId }, index) =>
    taxRateId === undefined || taxes.some(({ id }) => String(id) === taxRateId)
      ? []
      : [notThere(`lines.${String(index)}.taxRateId`)],
  );

const DAY_MS = 86_400_000;

/** The days from the day of a document to the day it is due. FreshBooks takes no other due day. */
const daysTo = (issueDate: string, dueDate: string): number =>
  (Date.parse(dueDate) - Date.parse(issueDate)) / DAY_MS;

/** The number in a unified contact id with this role, or nothing. */
function contactNumber(
  role: 'customer' | 'vendor',
  id: string,
): string | undefined {
  const number = id.startsWith(`${role}:`) ? id.slice(role.length + 1) : '';
  return /^[1-9][0-9]*$/.test(number) ? number : undefined;
}

/** A line of what goes to a client: an invoice or a credit. */
export function saleLine(line: DocumentLineWrite, setting: LineSetting): Body {
  const { description, quantity, price, taxName, taxPercent } = lineTo(
    line,
    setting,
  );
  return {
    name: '',
    description,
    qty: quantity,
    unit_cost: price,
    taxName1: taxName,
    taxAmount1: taxPercent,
  };
}

/** What a write says of a document besides its lines. */
interface Head {
  readonly currency?: CurrencyCode;
  readonly taxMode?: string;
  readonly issueDate?: string;
  readonly dueDate?: string;
  readonly lines?: readonly DocumentLineWrite[];
}

/** The document as it is before a change. */
export interface Now {
  readonly currency: CurrencyCode;
  readonly taxMode: string;
  readonly issueDate: string;
  readonly dueDate?: string | null | undefined;
}

/** The days to the due day, when either day is written: FreshBooks keeps the days and not the day. */
export function dueDays(fields: Head, now?: Now): number | undefined {
  if (fields.issueDate === undefined && fields.dueDate === undefined) {
    return undefined;
  }
  const { issueDate, dueDate } = { ...now, ...fields };
  return issueDate === undefined || typeof dueDate !== 'string'
    ? undefined
    : daysTo(issueDate, dueDate);
}

/** The currency and the tax of a document are those of its lines, so neither changes without them. */
const aloneIssues = (fields: Head, now: Now): readonly Issue[] =>
  (['currency', 'taxMode'] as const)
    .filter(name => fields[name] !== undefined && fields[name] !== now[name])
    .map(path => ({ path, message: NO_VALUE }));

/** What cannot be written of a document. */
export const headIssues = (fields: Head, now?: Now): readonly Issue[] => [
  ...(now === undefined || fields.lines !== undefined
    ? []
    : aloneIssues(fields, now)),
  ...((dueDays(fields, now) ?? 0) < 0
    ? [{ path: 'dueDate', message: NO_VALUE }]
    : []),
];

/** The taxes that the lines need: none are read for lines without one. */
const taxesFor = async (
  ctx: CallContext,
  lines: readonly DocumentLineWrite[],
): Promise<Result<readonly Tax[]>> =>
  lines.some(({ taxRateId }) => taxRateId !== undefined)
    ? await readTaxes(ctx)
    : ok([]);

/** The lines of a write in the document's own names, when it has lines, or why they cannot be written. */
export async function linesFor(
  ctx: CallContext,
  { lines, ...head }: Pick<Head, 'lines' | 'taxMode'> & Pick<Now, 'currency'>,
  toBody: (line: DocumentLineWrite, setting: LineSetting) => Body,
): Promise<Result<readonly Body[] | undefined>> {
  if (lines === undefined) {
    return ok(undefined);
  }
  const taxes = await taxesFor(ctx, lines);
  if (!taxes.ok) {
    return taxes;
  }
  const setting = { ...head, taxes: taxes.value };
  const issues = amountIssues(lines, setting);
  const missing = taxIssues(lines, taxes.value);
  if (issues.length > 0) {
    return unsupported(issues);
  }
  return missing.length > 0
    ? rejected(missing)
    : ok(lines.map(line => toBody(line, setting)));
}

/** The number of the contact that a write names, or nothing when it names none. */
export function contactFor(
  role: 'customer' | 'vendor',
  id: string | undefined,
): Result<string | undefined> {
  const number = id === undefined ? undefined : contactNumber(role, id);
  return id !== undefined && number === undefined
    ? rejected([notThere('contactId')])
    : ok(number);
}
