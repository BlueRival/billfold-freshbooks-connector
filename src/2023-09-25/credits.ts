// Reads the credits of clients, and works out what each was used for.
// Written from https://www.freshbooks.com/api/credits (opened 2026-12-26) and from the answers of a test
// company the same day.
// - There are three types: goodwill, prepayment and overpayment. A prepayment and an overpayment are
//   money that the client paid, so each is a payment with the id `credit:<id>`. Another one is a credit
//   note.
// - A credit that is used on an invoice is a payment with `from_credit`, and nothing names the credit it
//   came from. `paid` of a credit stays its full amount. FreshBooks gives only what all credits of a
//   client come to together.
// - A credit has no time. Its payment record, which names it by `creditid`, has the time of its last
//   change. Using the credit does not move it.
// - So a rule decides: the oldest credit of a client in a currency is used first. What is left of them
//   then adds up to what FreshBooks gives. It needs every credit and every use of the client.

import { CreditNote, CurrencyCode, Payment } from '@billfold/server';
import { err, createError, ok } from '@billfold/server/connector';
import type { CallContext, Result } from '@billfold/server/connector';
import { z } from 'zod';
import { LEFT_OUT, customerId, present, statusOf } from './map/common';
import type { Mapped } from './map/common';
import { readTaxes } from './known';
import type { Tax } from './known';
import { Line, areTaxed, lineFrom, sumOf, taxOf } from './map/lines';
import { Money, minorIn } from './map/money';
import { NewYorkTime } from './map/times';
import { allOf, getOf, mapped } from './reads';
import type { Endpoint, Part } from './reads';

const Coded = Money.extend({ code: CurrencyCode });

const Credit = z.object({
  id: z.int(),
  clientid: z.int(),
  credit_type: z.string(),
  credit_number: z.string().nullish(),
  create_date: z.string(),
  notes: z.string().nullish(),
  amount: Coded,
  vis_state: z.int(),
  lines: z.array(Line.extend({ taskno: z.int() })).readonly(),
});

const Use = z.object({
  id: z.int(),
  clientid: z.int(),
  invoiceid: z.int(),
  date: z.string(),
  amount: Coded,
});

/** An amount of a client, in the order of time. */
interface Dated {
  readonly id: number;
  readonly date: string;
  readonly clientid: number;
  readonly currency: CurrencyCode;
  readonly minor: number;
}
export interface CreditOf extends Dated {
  readonly source: z.infer<typeof Credit>;
}
interface UseOf extends Dated {
  readonly invoiceid: number;
}

export const CREDITS: Endpoint<z.infer<typeof Credit>, CreditOf> = {
  path: 'credit_notes/credit_notes',
  names: ['credit_notes', 'credit_note'],
  type: 'credit_note',
  query: { 'include[]': 'lines' },
  schema: Credit,
  map: source => {
    const { id, clientid, create_date: date, amount } = source;
    const minor = minorIn(amount.code)(amount);
    if (statusOf(source.vis_state) === undefined) {
      return LEFT_OUT;
    }
    return minor === undefined
      ? undefined
      : { id, clientid, date, currency: amount.code, minor, source };
  },
};
const USES: Endpoint<z.infer<typeof Use>, UseOf> = {
  path: 'payments/payments',
  names: ['payments', 'payment'],
  type: 'credit_note.uses',
  listQuery: { 'search[from_credit]': 'true' },
  schema: Use,
  map: ({ amount, ...use }) => {
    const minor = minorIn(amount.code)(amount);
    return minor === undefined
      ? undefined
      : { ...use, currency: amount.code, minor };
  },
};

/** The payment record of a credit, which has the time that the credit lacks. */
const Stamp = z.object({
  creditid: z.int(),
  updated: NewYorkTime.nullish(),
});
type Stamp = Readonly<z.infer<typeof Stamp>>;
const STAMPS: Endpoint<Stamp, Stamp> = {
  path: 'payments/payments',
  names: ['payments', 'payment'],
  type: 'credit_note.times',
  listQuery: { 'search[payment_or_credit]': 'credit' },
  schema: Stamp,
  map: stamp => stamp,
};

/** The place of an amount in all amounts of the same client and currency, one after the other. */
type Placed<T> = T & { readonly from: number; readonly to: number };

const pileOf = ({ clientid, currency }: Dated): string =>
  `${String(clientid)}:${currency}`;

function byTime(one: Dated, other: Dated): number {
  const days = Date.parse(one.date) - Date.parse(other.date);
  return days === 0 ? one.id - other.id : days;
}

/** Puts the amounts of each client and currency one after the other, the oldest first. */
function placed<T extends Dated>(amounts: readonly T[]): readonly Placed<T>[] {
  const ends = new Map<string, number>();
  return amounts.toSorted(byTime).map(amount => {
    const from = ends.get(pileOf(amount)) ?? 0;
    const to = from + amount.minor;
    ends.set(pileOf(amount), to);
    return { ...amount, from, to };
  });
}

/** What a credit was used for. */
interface Used {
  readonly invoiceId: string;
  readonly amount: number;
  readonly date: string;
}
interface Settled {
  readonly taxes: readonly Tax[];
  readonly updatedAt: string | null | undefined;
  readonly credit: CreditOf;
  readonly used: readonly Used[];
  readonly balance: number;
}

/** What each credit was used for: the uses that take up the same place as the credit. */
function settled(
  credits: readonly CreditOf[],
  uses: readonly UseOf[],
): readonly Omit<Settled, 'taxes' | 'updatedAt'>[] {
  const places = placed(uses);
  return placed(credits).map(credit => {
    const used = places
      .filter(use => pileOf(use) === pileOf(credit))
      .map(use => ({
        invoiceId: String(use.invoiceid),
        amount: Math.min(use.to, credit.to) - Math.max(use.from, credit.from),
        date: use.date,
      }))
      .filter(({ amount }) => amount > 0);
    return { credit, used, balance: credit.minor - sumOf(used) };
  });
}

/** The credits with the taxes of their lines and the times of their last change. */
async function completed(
  ctx: CallContext,
  credits: readonly Omit<Settled, 'taxes' | 'updatedAt'>[],
  search: Readonly<Record<string, string>>,
): Promise<Result<readonly Settled[]>> {
  const stamps = await allOf(ctx, STAMPS, search);
  if (!stamps.ok) {
    return stamps;
  }
  const taxes = credits.some(({ credit }) => areTaxed(credit.source.lines))
    ? await readTaxes(ctx)
    : ok([]);
  if (!taxes.ok) {
    return taxes;
  }
  const times = new Map(
    stamps.value.map(({ creditid, updated }) => [creditid, updated]),
  );
  return ok(
    credits.map(one => ({
      ...one,
      taxes: taxes.value,
      updatedAt: times.get(one.credit.id),
    })),
  );
}

/** Every credit, of one client or of all, with what it was used for. */
async function readCredits(
  ctx: CallContext,
  clientId?: number,
): Promise<Result<readonly Settled[]>> {
  const search =
    clientId === undefined ? {} : { 'search[clientid]': String(clientId) };
  const credits = await allOf(ctx, CREDITS, search);
  // Without a credit nothing can be used.
  if (!credits.ok || credits.value.length === 0) {
    return credits.ok ? ok([]) : credits;
  }
  const uses = await allOf(ctx, USES, search);
  return uses.ok
    ? await completed(ctx, settled(credits.value, uses.value), search)
    : uses;
}

/** The types of credit that are money the client paid. */
export const MONEY = ['prepayment', 'overpayment'];
export const isMoney = ({ credit }: Pick<Settled, 'credit'>): boolean =>
  MONEY.includes(credit.source.credit_type);

/** The lines of a credit and what they come to. */
function linesOf({ credit, taxes }: Settled) {
  const { source, currency, minor: total } = credit;
  const lines = source.lines.map(line => ({
    ...lineFrom(line.taskno, line, minorIn(currency)),
    taxRateId: taxOf(line, taxes),
  }));
  const subtotal = sumOf(lines);
  return {
    taxMode: areTaxed(source.lines) ? 'exclusive' : 'none',
    lines: lines.map(line => ({ ...present(line), tracking: [] })),
    subtotal,
    taxTotal: total - subtotal,
    total,
  };
}

/** The unified credit note, left out when the credit is money that the client paid. */
export function noteFrom(one: Settled): Mapped<CreditNote> {
  if (isMoney(one)) {
    return LEFT_OUT;
  }
  const { credit, used, balance } = one;
  return CreditNote.safeParse(
    present({
      id: String(credit.id),
      number: credit.source.credit_number,
      contactId: customerId(credit.clientid),
      status: balance === 0 ? 'closed' : 'open',
      updatedAt: one.updatedAt,
      issueDate: credit.date,
      currency: credit.currency,
      memo: credit.source.notes,
      ...linesOf(one),
      balance,
      allocations: used.map(({ invoiceId, ...rest }) => ({
        documentId: invoiceId,
        ...rest,
      })),
    }),
  ).data;
}

/** The unified id of a payment that is a credit. */
export const creditId = (id: number | string): string => `credit:${String(id)}`;

/** The unified payment, left out when the credit is no money. */
export function moneyFrom(one: Settled): Mapped<Payment> {
  if (!isMoney(one)) {
    return LEFT_OUT;
  }
  const { credit, used, balance } = one;
  return Payment.safeParse(
    present({
      id: creditId(credit.id),
      status: 'posted',
      updatedAt: one.updatedAt,
      contactId: customerId(credit.clientid),
      date: credit.date,
      currency: credit.currency,
      amount: credit.minor,
      reference: credit.source.credit_number,
      memo: credit.source.notes,
      allocations: used.map(({ invoiceId, ...rest }) => ({
        documentType: 'invoice',
        documentId: invoiceId,
        ...rest,
      })),
      unallocated: balance,
    }),
  ).data;
}

/** All credits as one page of a list, since each needs the others of its client. */
export const creditsPart = <R>(
  map: (credit: Settled) => Mapped<R>,
): Part<R> => ({
  read: async ctx => {
    const credits = await readCredits(ctx);
    return credits.ok
      ? ok({ more: false, records: credits.value.map(map) })
      : credits;
  },
});

const getCredit = getOf(CREDITS);

/** One credit by its number. */
export const creditGet =
  <R>(map: (credit: Settled) => Mapped<R>) =>
  async (ctx: CallContext, id: string): Promise<Result<R>> => {
    const own = await getCredit(ctx, id);
    if (!own.ok) {
      return own;
    }
    const credits = await readCredits(ctx, own.value.clientid);
    if (!credits.ok) {
      return credits;
    }
    const found = mapped(
      credits.value.filter(({ credit }) => credit.id === own.value.id).map(map),
    );
    if (!found.ok) {
      return found;
    }
    const [record] = found.value;
    return record === undefined ? err(createError('not_found')) : ok(record);
  };
