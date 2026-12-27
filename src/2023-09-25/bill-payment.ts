// Reads, creates and deletes the payments made on bills.
// Written from https://www.freshbooks.com/api/bill_payments and https://www.freshbooks.com/api/bills
// (opened 2026-12-26), and from the answers of a test company the same day.
// - A payment is for one bill, in full: FreshBooks refuses more than the bill has left.
// - A payment does not name the vendor, so the bills of a page of payments are read after it, all in
//   one call. The filter `ids` takes one `search[ids][]` for each id.
// - A payment of a deleted bill is in no list. One whose bill is deleted between the two calls is left
//   out in the same way.
// - FreshBooks gives no account that the money came out of. `payment_type` has no unified field.

import { BillPayment, CurrencyCode } from '@billfold/server';
import { createError, err, ok } from '@billfold/server/connector';
import type {
  CallContext,
  HandlerOf,
  Result,
} from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, present, statusOf, vendorId } from './map/common';
import type { Mapped } from './map/common';
import { Money, minorIn } from './map/money';
import { deletedOf } from './deleted';
import { moneyTo } from './map/amounts';
import { BILLS } from './map/bill';
import { given } from './map/body';
import { checkOwed } from './owed';
import { completeOne, getOf, kept, readsOf } from './reads';
import type { Endpoint } from './reads';
import { createOne, deleteOf } from './writes';
import { accountRead } from './request';

const Source = z.object({
  id: z.int(),
  billid: z.int(),
  amount: Money.extend({ code: CurrencyCode }),
  paid_date: z.string(),
  note: z.string().nullish(),
  vis_state: z.int(),
});

/** A payment that is not deleted. */
interface Paid extends z.infer<typeof Source> {
  readonly status: 'posted';
}

const PAYMENTS: Endpoint<z.infer<typeof Source>, Paid> = {
  path: 'bill_payments/bill_payments',
  names: ['bill_payments', 'bill_payment'],
  type: 'bill_payment',
  schema: Source,
  map: (source): Mapped<Paid> =>
    statusOf(source.vis_state) === undefined
      ? LEFT_OUT
      : { ...source, status: 'posted' },
};
const reads = readsOf(PAYMENTS);

// The id of the vendor of each bill, by the id of the bill.
const Vendors = z
  .object({
    response: z.object({
      result: z.object({
        bills: z.array(
          z.object({
            id: z.int(),
            vendor: z.object({ vendorid: z.int() }),
          }),
        ),
      }),
    }),
  })
  .transform(
    ({ response: { result } }): ReadonlyMap<number, number> =>
      new Map(result.bills.map(({ id, vendor }) => [id, vendor.vendorid])),
  );

const MOST = '100';

/** The vendors of the bills that these payments are for. */
async function vendorsOf(
  ctx: CallContext,
  payments: readonly Paid[],
): Promise<Result<ReadonlyMap<number, number>>> {
  const ids = [...new Set(payments.map(({ billid }) => billid))];
  if (ids.length === 0) {
    return ok(new Map());
  }
  const filter = new URLSearchParams(
    ids.map(id => ['search[ids][]', String(id)]),
  ).toString();
  const request = accountRead(ctx, {
    path: `bills/bills?${filter}`,
    operation: 'bill_payment.bills',
    query: { 'include[]': 'vendor', per_page: MOST },
  });
  const found = await ctx.http.json(request, Vendors);
  return found.ok ? ok(found.value.value) : found;
}

function paymentFrom(
  source: Paid,
  vendors: ReadonlyMap<number, number>,
): Mapped<BillPayment> {
  const vendor = vendors.get(source.billid);
  if (vendor === undefined) {
    return LEFT_OUT;
  }
  const amount = minorIn(source.amount.code)(source.amount);
  return BillPayment.safeParse(
    present({
      id: String(source.id),
      status: source.status,
      contactId: vendorId(vendor),
      date: source.paid_date,
      currency: source.amount.code,
      amount,
      memo: source.note,
      allocations: [
        { documentType: 'bill', documentId: String(source.billid), amount },
      ],
      unallocated: 0,
    }),
  ).data;
}

/** The unified payments, once the vendors of their bills are read. */
async function unified(
  ctx: CallContext,
  payments: readonly Paid[],
): Promise<Result<readonly BillPayment[]>> {
  const vendors = await vendorsOf(ctx, payments);
  return vendors.ok
    ? kept(
        payments.map(one => paymentFrom(one, vendors.value)),
        {},
      )
    : vendors;
}

async function unifiedOne(
  ctx: CallContext,
  paid: Paid,
): Promise<Result<BillPayment>> {
  const items = await unified(ctx, [paid]);
  if (!items.ok) {
    return items;
  }
  const [payment] = items.value;
  return payment === undefined ? err(createError('not_found')) : ok(payment);
}

const getBill = getOf(BILLS.endpoint);

// The kinds of FreshBooks are ways to pay, which the unified payment does not have.
const KIND = 'Other';
const NO_BILL = {
  path: 'allocations',
  message: 'This connection needs the bill that is paid.',
};

export const billPayments: HandlerOf<'bill_payment'> = {
  list: async (ctx, query) => {
    const page = await reads.list(ctx, query);
    if (!page.ok) {
      return page;
    }
    const items = await unified(ctx, page.value.items);
    return items.ok ? ok({ ...page.value, items: items.value }) : items;
  },
  get: async (ctx, id) => {
    const found = await reads.get(ctx, id);
    return found.ok ? await unifiedOne(ctx, found.value) : found;
  },
  create: async (ctx, input) => {
    const [paid] = input.allocations;
    if (paid === undefined) {
      return err(createError('unsupported', { issues: [NO_BILL] }));
    }
    const { amount, currency, date, memo } = input;
    const bill = await completeOne(
      ctx,
      BILLS,
      await getBill(ctx, paid.documentId),
    );
    const owed = checkOwed(input, bill);
    if (!owed.ok) {
      return owed;
    }
    const made = await createOne(
      ctx,
      PAYMENTS,
      given({
        billid: paid.documentId,
        amount: moneyTo(amount, currency),
        paid_date: date,
        payment_type: KIND,
        note: memo,
      }),
    );
    return made.ok ? await unifiedOne(ctx, made.value) : made;
  },
  delete: deleteOf(PAYMENTS),
  listDeleted: deletedOf([
    {
      path: 'bill_payments/bill_payments',
      names: ['bill_payments', 'bill_payment'],
      type: 'bill_payment',
    },
  ]),
};
