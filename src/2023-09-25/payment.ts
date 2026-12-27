// Reads the payments of customers: those on invoices, then the money that went onto a credit.
// Written from https://www.freshbooks.com/api/payments (opened 2026-12-25). `amount` is what was "paid on
// invoice", so each payment is used in full for its one invoice. The list asks for
// payment_or_credit=invoice, which "returns payments". An overpaid invoice has one payment of what it
// cost, and the rest is an overpayment (credits.ts). A payment with from_credit was "converted from a
// Credit on a Client's account". It is no money received, so it is left out, and is an allocation of its
// credit.
// FreshBooks gives no account that the money went into.

import { CurrencyCode, Payment } from '@billfold/server';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, customerId, present, statusOf } from './map/common';
import type { Mapped } from './map/common';
import { Money, minorIn } from './map/money';
import { deletedOf } from './deleted';
import { NewYorkTime } from './map/times';
import { creditGet, creditId, creditsPart, moneyFrom } from './credits';
import { getOf, listOf, partOf, updatedAt } from './reads';
import type { Endpoint } from './reads';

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

const PAYMENTS: Endpoint<Source, Payment> = {
  path: 'payments/payments',
  names: ['payments', 'payment'],
  type: 'payment',
  searches: true,
  listQuery: { 'search[payment_or_credit]': 'invoice' },
  schema: Source,
  map: paymentFrom,
};
const getPayment = getOf(PAYMENTS);
const getMoney = creditGet(moneyFrom);

const CREDIT = creditId('');

export const payments: HandlerOf<'payment'> = {
  // A use of a credit does not change the time of the credit, so every one is given each time.
  list: listOf([partOf(PAYMENTS, updatedAt), creditsPart(moneyFrom)]),
  get: async (ctx, id) =>
    id.startsWith(CREDIT)
      ? await getMoney(ctx, id.slice(CREDIT.length))
      : await getPayment(ctx, id),
  listDeleted: deletedOf([
    {
      path: PAYMENTS.path,
      names: PAYMENTS.names,
      type: 'payment',
      searches: true,
    },
    {
      path: 'credit_notes/credit_notes',
      names: ['credit_notes', 'credit_note'],
      type: 'payment',
      searches: true,
      idOf: creditId,
    },
  ]),
};
