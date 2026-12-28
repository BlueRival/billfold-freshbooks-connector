// Creates and changes the expenses and the other incomes. The bodies are in map/bank-body.ts, and what both have in
// common in bank-ready.ts.
// Settled in a test company, 2026-12-28:
// - An expense needs a category, which known.ts finds by the account, and one of the staff (staff.ts).
// - Every other income is posted to the account "Sales", so its line can name no other. Its note is cut after 255
//   characters without an error, and the one of an expense took 70,000.

import type {
  BankTransaction,
  BankTransactionCreate,
  BankTransactionUpdate,
} from '@billfold/server';
import { ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import {
  LINE_ACCOUNT,
  madeOf,
  notAllowed,
  readyToCreate,
  readyToUpdate,
} from './bank-ready';
import type { Ready } from './bank-ready';
import { EXPENSES, INCOMES, readExpense, readIncome } from './bank-reads';
import { readVendorName } from './contact';
import { readCategories } from './known';
import { expenseFrom, incomeFrom, isReceived, isTaxed } from './map/bank';
import type { Income } from './map/bank';
import {
  expenseLine,
  incomeAsIs,
  incomeHead,
  incomeLine,
} from './map/bank-body';
import type { Lined } from './map/bank-body';
import { given } from './map/body';
import type { Body } from './map/body';
import { contactFor, notThere, rejected } from './map/document-body';
import { completeOne } from './reads';
import { readStaffId } from './staff';
import { changeOne, createOne } from './writes';

const NOTE_LENGTH = 255;

/** The line of an expense, or no fields when no lines are written. */
async function categorized(
  ctx: CallContext,
  lined: Lined | undefined,
  received: boolean,
): Promise<Result<Body>> {
  if (lined === undefined) {
    return ok({});
  }
  const categories = await readCategories(ctx);
  if (!categories.ok) {
    return categories;
  }
  const categoryId = categories.value.get(lined.line.accountId ?? '');
  return categoryId === undefined
    ? notAllowed(LINE_ACCOUNT)
    : ok(expenseLine(lined, { categoryId, isReceived: received }));
}

/** The name of the vendor that a write names, or nothing when it names none. */
async function vendorFor(
  ctx: CallContext,
  { contactId }: BankTransactionUpdate,
): Promise<Result<string | undefined>> {
  const number = contactFor('vendor', contactId);
  if (!number.ok || number.value === undefined) {
    return number;
  }
  const name = await readVendorName(ctx, number.value);
  return !name.ok && name.error.code === 'not_found'
    ? rejected([notThere('contactId')])
    : name;
}

/** The fields of an expense that a write has. */
async function expenseBody(
  ctx: CallContext,
  fields: BankTransactionUpdate,
  { lined, received }: Pick<Ready, 'lined'> & { readonly received: boolean },
): Promise<Result<Body>> {
  const line = await categorized(ctx, lined, received);
  if (!line.ok) {
    return line;
  }
  const vendor = await vendorFor(ctx, fields);
  if (!vendor.ok) {
    return vendor;
  }
  const { date, memo: notes } = fields;
  return ok(given({ date, notes, vendor: vendor.value, ...line.value }));
}

/** The body of a new expense, which names who of the staff enters it. */
async function newExpense(
  ctx: CallContext,
  input: BankTransactionCreate,
  { lined }: Ready,
): Promise<Result<Body>> {
  const body = await expenseBody(ctx, input, { lined, received: false });
  if (!body.ok) {
    return body;
  }
  const staffId = await readStaffId(ctx);
  return staffId.ok ? ok({ staffid: staffId.value, ...body.value }) : staffId;
}

export async function createExpense(
  ctx: CallContext,
  input: BankTransactionCreate,
): Promise<Result<BankTransaction>> {
  const ready = await readyToCreate(ctx, input);
  if (!ready.ok) {
    return ready;
  }
  const body = await newExpense(ctx, input, ready.value);
  if (!body.ok) {
    return body;
  }
  const { names, taxes } = ready.value;
  return madeOf(await createOne(ctx, EXPENSES.endpoint, body.value), source =>
    expenseFrom(source, names, taxes),
  );
}

export async function createIncome(
  ctx: CallContext,
  input: BankTransactionCreate,
): Promise<Result<BankTransaction>> {
  const ready = await readyToCreate(ctx, input);
  if (!ready.ok) {
    return ready;
  }
  const { income, lined, names, taxes } = ready.value;
  if (names.lineAccountId !== income) {
    return notAllowed(LINE_ACCOUNT);
  }
  const body = {
    category_name: 'other',
    source: '',
    ...incomeHead(input),
    ...incomeLine(lined),
  };
  return madeOf(await createOne(ctx, INCOMES.endpoint, body), source =>
    incomeFrom(source, names, taxes),
  );
}

export async function updateExpense(
  ctx: CallContext,
  id: string,
  changes: BankTransactionUpdate,
): Promise<Result<BankTransaction>> {
  const source = await readExpense(ctx, id);
  const now = await completeOne(ctx, EXPENSES, source);
  if (!source.ok || !now.ok) {
    return source.ok ? now : source;
  }
  const ready = await readyToUpdate(ctx, changes, {
    now: now.value,
    isTaxed: isTaxed(source.value),
    refused: changes.reference === undefined ? [] : ['reference'],
  });
  if (!ready.ok) {
    return ready;
  }
  const { lined, names, taxes } = ready.value;
  const received = isReceived(source.value);
  const body = await expenseBody(ctx, changes, { lined, received });
  return body.ok
    ? madeOf(
        await changeOne(ctx, EXPENSES.endpoint, { id, body: body.value }),
        made => expenseFrom(made, names, taxes),
      )
    : body;
}

/** Every field of an other income after a change. */
const incomeBody = (
  source: Income,
  changes: BankTransactionUpdate,
  lined: Lined | undefined,
): Body => ({
  ...incomeAsIs(source),
  ...incomeHead(changes),
  ...(lined === undefined ? {} : incomeLine(lined)),
});

/** The changed fields that an other income does not have, or not as long as they are. */
const refusedOf = ({ contactId, memo = '' }: BankTransactionUpdate) => [
  ...(contactId === undefined ? [] : ['contactId']),
  ...(memo.length > NOTE_LENGTH ? ['memo'] : []),
];

export async function updateIncome(
  ctx: CallContext,
  id: string,
  changes: BankTransactionUpdate,
): Promise<Result<BankTransaction>> {
  const source = await readIncome(ctx, id);
  const now = await completeOne(ctx, INCOMES, source);
  if (!source.ok || !now.ok) {
    return source.ok ? now : source;
  }
  const ready = await readyToUpdate(ctx, changes, {
    now: now.value,
    isTaxed: source.value.taxes.length > 0,
    refused: refusedOf(changes),
  });
  if (!ready.ok) {
    return ready;
  }
  const { lined, names, taxes } = ready.value;
  if (names.lineAccountId !== now.value.lines[0]?.accountId) {
    return notAllowed(LINE_ACCOUNT);
  }
  const body = incomeBody(source.value, changes, lined);
  return madeOf(await changeOne(ctx, INCOMES.endpoint, { id, body }), made =>
    incomeFrom(made, names, taxes),
  );
}
