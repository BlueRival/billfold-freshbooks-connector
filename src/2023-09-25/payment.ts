// Reads, creates and deletes the payments of customers: those on invoices, then the money that went onto a
// credit. One that is made for no invoice is a prepayment.
// Written from https://www.freshbooks.com/api/payments (opened 2026-12-25). `amount` is what was "paid on
// invoice", so each payment is used in full for its one invoice. The list asks for
// payment_or_credit=invoice, which "returns payments". An overpaid invoice has one payment of what it
// cost, and the rest is an overpayment (credits.ts). A payment with from_credit was "converted from a
// Credit on a Client's account". It is no money received, so it is left out, and is an allocation of its
// credit.
// FreshBooks gives no account that the money went into.

import { CurrencyCode, Payment } from '@billfold/server';
import type { PaymentCreate } from '@billfold/server';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, customerId, present, statusOf } from './map/common';
import type { Mapped } from './map/common';
import { Money, minorIn } from './map/money';
import { deletedOf } from './deleted';
import { NewYorkTime } from './map/times';
import { createPrepayment as createCredit, deleteMoney } from './credit-writes';
import { MONEY, creditGet, creditId, creditsPart, moneyFrom } from './credits';
import { moneyTo } from './map/amounts';
import { given } from './map/body';
import { INVOICES } from './map/invoice';
import { checkOwed } from './owed';
import { completeOne, getOf, listOf, partOf, updatedAt } from './reads';
import type { Endpoint } from './reads';
import { createOne, deleteOf } from './writes';

const Source = z.object({
  id: z.int(),
  invoiceid: z.int().nullish(),
  clientid: z.int(),
  date: z.string(),
  amount: Money.extend({ code: CurrencyCode }),
  from_credit: z.boolean().nullish(),
  note: z.string().nullish(),
  vis_state: z.int(),
  updated: NewYorkTime.nullish(),
});
type Source = z.infer<typeof Source>;

const isOnInvoice = ({ invoiceid, from_credit: fromCredit }: Source): boolean =>
  typeof invoiceid === 'number' && fromCredit !== true;

/** The unified payment, left out when it is deleted or no money on an invoice. */
export function paymentFrom(source: Source): Mapped<Payment> {
  if (statusOf(source.vis_state) === undefined || !isOnInvoice(source)) {
    return LEFT_OUT;
  }
  const amount = minorIn(source.amount.code)(source.amount);
  return Payment.safeParse(
    present({
      id: String(source.id),
      status: 'posted',
      contactId: customerId(source.clientid),
      date: source.date,
      currency: source.amount.code,
      amount,
      memo: source.note,
      allocations: [
        {
          documentType: 'invoice',
          documentId: String(source.invoiceid),
          amount,
        },
      ],
      unallocated: 0,
      updatedAt: source.updated,
    }),
  ).data;
}

const ON_INVOICES = { 'search[payment_or_credit]': 'invoice' };

const PAYMENTS: Endpoint<Source, Payment> = {
  path: 'payments/payments',
  names: ['payments', 'payment'],
  type: 'payment',
  searches: true,
  listQuery: ON_INVOICES,
  schema: Source,
  map: paymentFrom,
};
const getPayment = getOf(PAYMENTS);
const getMoney = creditGet(moneyFrom);
const getInvoice = getOf(INVOICES.endpoint);

const deletePayment = deleteOf(PAYMENTS);

const CREDIT = creditId('');

// The kinds of FreshBooks are ways to pay, which the unified payment does not have.
const KIND = 'Other';

async function payInvoice(
  ctx: CallContext,
  input: PaymentCreate,
  invoiceId: string,
): Promise<Result<Payment>> {
  const { amount, currency, date, memo } = input;
  const invoice = await completeOne(
    ctx,
    INVOICES,
    await getInvoice(ctx, invoiceId),
  );
  const owed = checkOwed(input, invoice);
  return owed.ok
    ? await createOne(
        ctx,
        PAYMENTS,
        given({
          invoiceid: invoiceId,
          amount: moneyTo(amount, currency),
          date,
          type: KIND,
          note: memo,
        }),
      )
    : owed;
}

export const payments: HandlerOf<'payment'> = {
  // A use of a credit does not change the time of the credit, so every one is given each time.
  list: listOf([partOf(PAYMENTS, updatedAt), creditsPart(moneyFrom)]),
  get: async (ctx, id) =>
    id.startsWith(CREDIT)
      ? await getMoney(ctx, id.slice(CREDIT.length))
      : await getPayment(ctx, id),
  create: async (ctx, input) => {
    const [paid] = input.allocations;
    return paid === undefined
      ? await createCredit(ctx, input)
      : await payInvoice(ctx, input, paid.documentId);
  },
  delete: async (ctx, id) =>
    id.startsWith(CREDIT)
      ? await deleteMoney(ctx, id.slice(CREDIT.length))
      : await deletePayment(ctx, id),
  listDeleted: deletedOf([
    {
      path: PAYMENTS.path,
      names: PAYMENTS.names,
      type: 'payment',
      searches: true,
      // Without it the payment record of each deleted credit is listed too.
      listQuery: ON_INVOICES,
    },
    {
      path: 'credit_notes/credit_notes',
      names: ['credit_notes', 'credit_note'],
      type: 'payment',
      searches: true,
      idOf: creditId,
      creditTypes: MONEY,
    },
  ]),
};
