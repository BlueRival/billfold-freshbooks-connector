// Creates, changes and deletes the credits of clients.
// Written from https://www.freshbooks.com/api/credits (opened 2026-12-26), and from the answers of a test
// company the same day.
// - A credit note is a credit of the type goodwill, and a payment for no invoice one of the type
//   prepayment.
// - A credit is in the books at once: it has no draft.
// - FreshBooks does not take which invoice a credit is used on when it is made, and says of no use
//   which credit it came from (credits.ts), so the allocations are read and not written.

import type {
  CreditNote,
  CreditNoteUpdate,
  Payment,
  PaymentCreate,
} from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { CREDITS, creditGet, isMoney, moneyFrom, noteFrom } from './credits';
import type { CreditOf } from './credits';
import { moneyTo } from './map/amounts';
import { given } from './map/body';
import type { Body } from './map/body';
import {
  contactFor,
  headIssues,
  linesFor,
  saleLine,
  unsupported,
} from './map/document-body';
import type { Now } from './map/document-body';
import { areTaxed } from './map/lines';
import { getOf } from './reads';
import { changeOne, createOne, deleteOf } from './writes';

const read = getOf(CREDITS);
const remove = deleteOf(CREDITS);
const getNote = creditGet(noteFrom);
const getMoney = creditGet(moneyFrom);

const LANGUAGE = 'en';

const nowOf = ({ source, currency, date }: CreditOf): Now => ({
  currency,
  taxMode: areTaxed(source.lines) ? 'exclusive' : 'none',
  issueDate: date,
});

async function bodyOf(
  ctx: CallContext,
  fields: CreditNoteUpdate & Pick<Now, 'currency'>,
  now?: Now,
): Promise<Result<Body>> {
  const issues = headIssues(fields, now);
  if (issues.length > 0) {
    return unsupported(issues);
  }
  const client = contactFor('customer', fields.contactId);
  if (!client.ok) {
    return client;
  }
  const lines = await linesFor(ctx, fields, saleLine);
  return lines.ok
    ? ok(
        given({
          clientid: client.value,
          credit_number: fields.number,
          create_date: fields.issueDate,
          currency_code: fields.currency,
          notes: fields.memo,
          lines: lines.value,
        }),
      )
    : lines;
}

/** The credit with this number, when it is one of the kind that is asked for. */
async function readKind(
  ctx: CallContext,
  id: string,
  money: boolean,
): Promise<Result<CreditOf>> {
  const credit = await read(ctx, id);
  return credit.ok && isMoney({ credit: credit.value }) !== money
    ? err(createError('not_found'))
    : credit;
}

export async function createNote(
  ctx: CallContext,
  input: CreditNoteUpdate & Pick<Now, 'currency'>,
): Promise<Result<CreditNote>> {
  const body = await bodyOf(ctx, input);
  if (!body.ok) {
    return body;
  }
  const made = await createOne(ctx, CREDITS, {
    credit_type: 'goodwill',
    language: LANGUAGE,
    ...body.value,
  });
  return made.ok ? await getNote(ctx, String(made.value.id)) : made;
}

export async function changeNote(
  ctx: CallContext,
  id: string,
  changes: CreditNoteUpdate,
): Promise<Result<CreditNote>> {
  const credit = await readKind(ctx, id, false);
  if (!credit.ok) {
    return credit;
  }
  const { currency } = credit.value;
  const body = await bodyOf(ctx, { currency, ...changes }, nowOf(credit.value));
  if (!body.ok) {
    return body;
  }
  const made = await changeOne(ctx, CREDITS, { id, body: body.value });
  return made.ok ? await getNote(ctx, id) : made;
}

/** Money of a client that is for no invoice yet. */
export async function createPrepayment(
  ctx: CallContext,
  { contactId, amount, currency, date, memo }: PaymentCreate,
): Promise<Result<Payment>> {
  const client = contactFor('customer', contactId);
  if (!client.ok) {
    return client;
  }
  const made = await createOne(
    ctx,
    CREDITS,
    given({
      credit_type: 'prepayment',
      language: LANGUAGE,
      clientid: client.value,
      create_date: date,
      currency_code: currency,
      notes: memo,
      lines: [{ name: '', qty: '1', unit_cost: moneyTo(amount, currency) }],
    }),
  );
  return made.ok ? await getMoney(ctx, String(made.value.id)) : made;
}

const deleteKind =
  (money: boolean) =>
  async (ctx: CallContext, id: string): Promise<Result<void>> => {
    const credit = await readKind(ctx, id, money);
    return credit.ok ? await remove(ctx, id) : credit;
  };

export const deleteNote = deleteKind(false);
export const deleteMoney = deleteKind(true);
