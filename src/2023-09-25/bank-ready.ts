// What the writes of an expense and an other income have in common: which accounts, line and tax they are made with.
// Settled in a test company, 2026-12-28:
// - No write names the account of the money. What an app enters is posted to "Petty Cash", so another account is
//   refused for a new transaction, and a change keeps the one that is there.
// - An other income below zero is refused, and an expense below zero is money received. So a line below zero is
//   refused here for both.

import type {
  BankTransaction,
  BankTransactionCreate,
  BankTransactionUpdate,
  CurrencyCode,
  DocumentLineWrite,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { readOwnAccounts } from './bank-accounts';
import { readTaxes } from './known';
import type { Tax } from './known';
import type { Names } from './map/bank';
import type { Lined } from './map/bank-body';
import type { Mapped } from './map/common';
import {
  NO_VALUE,
  headIssues,
  notThere,
  rejected,
  unsupported,
} from './map/document-body';
import { recordOf } from './reads';

export const LINE_ACCOUNT = 'lines.0.accountId';

export const notAllowed = (path: string) =>
  err(
    createError('rejected', {
      reason: 'account_not_allowed',
      issues: [{ path, message: 'This cannot be posted to this account.' }],
    }),
  );

/** What a write is made with, and what the transaction names after it. */
export interface Ready {
  /** Nothing when the write has no lines. */
  readonly lined: Lined | undefined;
  readonly names: Names;
  readonly taxes: readonly Tax[];
}

/** The unified transaction that a write answers. */
export const madeOf = <V>(
  made: Result<V>,
  map: (source: V) => Mapped<BankTransaction>,
): Result<BankTransaction> => recordOf(made.ok ? ok(map(made.value)) : made);

/** The fields of a line that FreshBooks would not keep. */
const refusedOf = (
  { amount, taxRateId }: DocumentLineWrite,
  taxMode: string | undefined,
): readonly string[] => [
  ...(amount < 0 ? ['lines.0.amount'] : []),
  ...(taxMode === 'none' && taxRateId !== undefined
    ? ['lines.0.taxRateId']
    : []),
];

/** The tax rate that a line names, or nothing when it names none. */
async function taxFor(
  ctx: CallContext,
  { taxRateId }: DocumentLineWrite,
): Promise<Result<Tax | undefined>> {
  if (taxRateId === undefined) {
    return ok(undefined);
  }
  const taxes = await readTaxes(ctx);
  if (!taxes.ok) {
    return taxes;
  }
  const tax = taxes.value.find(({ id }) => String(id) === taxRateId);
  return tax === undefined
    ? rejected([notThere('lines.0.taxRateId')])
    : ok(tax);
}

type Fields = Pick<BankTransactionUpdate, 'lines' | 'taxMode'> & {
  readonly currency: CurrencyCode;
};

/** The line of a write with its tax rate, or nothing when the write has no lines. */
async function linedFor(
  ctx: CallContext,
  { lines: [line] = [], currency, taxMode }: Fields,
): Promise<Result<Lined | undefined>> {
  if (line === undefined) {
    return ok(undefined);
  }
  const refused = refusedOf(line, taxMode);
  if (refused.length > 0) {
    return unsupported(refused.map(path => ({ path, message: NO_VALUE })));
  }
  const tax = await taxFor(ctx, line);
  return tax.ok ? ok({ line, currency, tax: tax.value }) : tax;
}

const taxesOf = ({ tax }: Lined): readonly Tax[] =>
  tax === undefined ? [] : [tax];

/** What a new transaction is made with. `income` is the account of every other income. */
export async function readyToCreate(
  ctx: CallContext,
  input: BankTransactionCreate,
): Promise<
  Result<Ready & { readonly lined: Lined; readonly income: string | undefined }>
> {
  const own = await readOwnAccounts(ctx);
  if (!own.ok) {
    return own;
  }
  const { accountId, contactId } = input;
  if (own.value.money !== accountId) {
    return notAllowed('accountId');
  }
  const lined = await linedFor(ctx, input);
  if (!lined.ok) {
    return lined;
  }
  if (lined.value === undefined) {
    return err(createError('validation_failed'));
  }
  const lineAccountId = lined.value.line.accountId;
  return ok({
    lined: lined.value,
    names: { accountId, contactId, lineAccountId },
    taxes: taxesOf(lined.value),
    income: own.value.income,
  });
}

/** The transaction as it is, and what its kind cannot change. */
interface Current {
  readonly now: BankTransaction;
  readonly isTaxed: boolean;
  /** The changed fields that its kind does not have. */
  readonly refused: readonly string[];
}

const namesAfter = (
  { accountId, contactId, lines }: BankTransaction,
  changes: BankTransactionUpdate,
): Names => ({
  accountId,
  contactId: changes.contactId ?? contactId,
  lineAccountId: (changes.lines ?? lines)[0]?.accountId,
});

/** What a change is made with. */
export async function readyToUpdate(
  ctx: CallContext,
  changes: BankTransactionUpdate,
  { now, isTaxed, refused }: Current,
): Promise<Result<Ready>> {
  const { currency, taxMode, date: issueDate } = now;
  const issues = [
    ...headIssues(changes, { currency, taxMode, issueDate }),
    ...refused.map(path => ({ path, message: NO_VALUE })),
  ];
  if (issues.length > 0) {
    return unsupported(issues);
  }
  const lined = await linedFor(ctx, { currency, ...changes });
  if (!lined.ok) {
    return lined;
  }
  const names = namesAfter(now, changes);
  if (lined.value !== undefined) {
    return ok({ lined: lined.value, names, taxes: taxesOf(lined.value) });
  }
  const taxes = isTaxed ? await readTaxes(ctx) : ok([]);
  return taxes.ok ? ok({ lined: undefined, names, taxes: taxes.value }) : taxes;
}
