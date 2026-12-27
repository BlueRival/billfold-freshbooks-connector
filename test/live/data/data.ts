// The test data for a FreshBooks test account: invented records, enough of them to need more than one page
// of each kind. Everything follows from the number of a record, so each run makes the same ones.

import type { Connection, RemoteId } from '@billfold/server';

type Input<
  K extends keyof Omit<
    Connection,
    'ledgerLines' | 'company' | 'reports' | 'capabilities'
  >,
> = Parameters<Connection[K]['create']>[0];

/** A record to make, and the text that tells whether it is there already. */
export interface Wanted<I> {
  readonly key: string;
  readonly input: I;
}

/** A record that is there, with what the records after it need of it. */
export interface Made {
  readonly id: RemoteId;
  readonly total: number;
}

export const COUNTS = {
  customers: 110,
  vendors: 20,
  items: 30,
  invoices: 120,
  payments: 105,
  bills: 105,
  billPayments: 40,
  creditNotes: 10,
  journalEntries: 5,
} as const;

const FIRST = ['Amber', 'Brisk', 'Cedar', 'Dune', 'Ember', 'Fern', 'Grove'];
const SECOND = ['Anchor', 'Bridge', 'Canyon', 'Harbor', 'Lantern', 'Meadow'];
const THIRD = ['Bakery', 'Design', 'Garden Care', 'Repairs', 'Studio'];
const THINGS = ['Desk', 'Lamp', 'Shelf', 'Chair', 'Workshop', 'Site visit'];

const at = (list: readonly string[], index: number): string =>
  list[index % list.length] ?? '';
const padded = (index: number): string => String(index + 1).padStart(3, '0');
const numbered = <T>(count: number, make: (index: number) => T): readonly T[] =>
  Array.from({ length: count }, (_none, index) => make(index));

/** An amount in cents between 5.00 and 204.99. */
const centsOf = (index: number): number => 500 + ((index * 7919) % 20_000);
const priceOf = (cents: number): string => (cents / 100).toFixed(2);

/** A day of the first eleven months of 2026. */
function dayOf(index: number): string {
  const month = String((index % 11) + 1).padStart(2, '0');
  return `2026-${month}-${String(((index * 5) % 28) + 1).padStart(2, '0')}`;
}

const nameOf = (index: number): string =>
  `${at(FIRST, index)} ${at(SECOND, index)} ${at(THIRD, index)} ${padded(index)}`;

const customer = (index: number): Wanted<Input<'contacts'>> => ({
  key: nameOf(index),
  input: {
    name: nameOf(index),
    isCustomer: true,
    isVendor: false,
    email: `customer${padded(index)}@example.com`,
    currency: 'USD',
    addresses: [],
  },
});

const vendor = (index: number): Wanted<Input<'contacts'>> => ({
  key: `${nameOf(index)} Supply`,
  input: {
    name: `${nameOf(index)} Supply`,
    isCustomer: false,
    isVendor: true,
    currency: 'USD',
    addresses: [],
  },
});

export const contacts = (): readonly Wanted<Input<'contacts'>>[] => [
  ...numbered(COUNTS.customers, customer),
  ...numbered(COUNTS.vendors, vendor),
];

export const items = (): readonly Wanted<Input<'items'>>[] =>
  numbered(COUNTS.items, index => {
    const name = `${at(THINGS, index)} ${padded(index)}`;
    return {
      key: name,
      input: {
        name,
        type: 'non_inventory' as const,
        sales: { unitPrice: priceOf(centsOf(index)) },
      },
    };
  });

/** One to three lines of a document. */
const linesOf = (index: number, more: object = {}) =>
  numbered((index % 3) + 1, line => {
    const cents = centsOf(index * 3 + line);
    const quantity = ((index + line) % 4) + 1;
    return {
      description: at(THINGS, index + line),
      quantity: String(quantity),
      unitPrice: priceOf(cents),
      amount: cents * quantity,
      tracking: [],
      ...more,
    };
  });

/** What the documents and payments name. Contacts are found by name. */
export interface Named {
  readonly contacts: ReadonlyMap<string, Made>;
  readonly taxRateId?: string | undefined;
  readonly accountIds: readonly string[];
}

const idOf = (made: ReadonlyMap<string, Made>, key: string): string =>
  made.get(key)?.id ?? '';
const customerOf = (index: number): string => nameOf(index % COUNTS.customers);
const vendorOf = (index: number): string =>
  `${nameOf(index % COUNTS.vendors)} Supply`;

/** Every third invoice has a tax, and every tenth is a draft. */
export const invoices = (named: Named): readonly Wanted<Input<'invoices'>>[] =>
  numbered(COUNTS.invoices, index => {
    const { taxRateId } = named;
    const isTaxed = index % 3 === 0 && taxRateId !== undefined;
    const number = `TD-${padded(index)}`;
    return {
      key: number,
      input: {
        contactId: idOf(named.contacts, customerOf(index)),
        number,
        issueDate: dayOf(index),
        currency: 'USD',
        taxMode: isTaxed ? ('exclusive' as const) : ('none' as const),
        lines: linesOf(index, isTaxed ? { taxRateId } : {}),
        post: index % 10 !== 9,
      },
    };
  });

export const bills = (named: Named): readonly Wanted<Input<'bills'>>[] =>
  numbered(COUNTS.bills, index => {
    const number = `TDB-${padded(index)}`;
    const accountId = at(named.accountIds, index);
    return {
      key: number,
      input: {
        contactId: idOf(named.contacts, vendorOf(index)),
        number,
        issueDate: dayOf(index),
        currency: 'USD',
        taxMode: 'none' as const,
        lines: linesOf(index, { accountId }),
        post: true,
      },
    };
  });

export const creditNotes = (
  named: Named,
): readonly Wanted<Input<'creditNotes'>>[] =>
  numbered(COUNTS.creditNotes, index => {
    const number = `TDC-${padded(index)}`;
    return {
      key: number,
      input: {
        contactId: idOf(named.contacts, customerOf(index)),
        number,
        issueDate: dayOf(index),
        currency: 'USD',
        taxMode: 'none' as const,
        lines: linesOf(index),
        post: true,
      },
    };
  });

/** The number of the invoice of a payment: each one that is no draft, in order. */
const paidInvoice = (index: number): string =>
  `TD-${padded(index + Math.floor(index / 9))}`;

/** What a payment pays: every fourth one pays half. */
const partOf = (index: number, total: number): number =>
  index % 4 === 3 ? Math.floor(total / 2) : total;

export const payments = (
  named: Named,
  made: ReadonlyMap<string, Made>,
): readonly Wanted<Input<'payments'>>[] =>
  numbered(COUNTS.payments, index => {
    const number = paidInvoice(index);
    const amount = partOf(index, made.get(number)?.total ?? 0);
    const invoice = index + Math.floor(index / 9);
    const documentId = idOf(made, number);
    return {
      key: `Payment of ${number}`,
      input: {
        contactId: idOf(named.contacts, customerOf(invoice)),
        date: '2026-12-01',
        currency: 'USD',
        amount,
        memo: `Payment of ${number}`,
        allocations: [{ documentType: 'invoice' as const, documentId, amount }],
      },
    };
  });

export const billPayments = (
  named: Named,
  made: ReadonlyMap<string, Made>,
): readonly Wanted<Input<'billPayments'>>[] =>
  numbered(COUNTS.billPayments, index => {
    const number = `TDB-${padded(index)}`;
    const amount = partOf(index, made.get(number)?.total ?? 0);
    const documentId = idOf(made, number);
    return {
      key: `Payment of ${number}`,
      input: {
        contactId: idOf(named.contacts, vendorOf(index)),
        date: '2026-12-01',
        currency: 'USD',
        amount,
        memo: `Payment of ${number}`,
        allocations: [{ documentType: 'bill' as const, documentId, amount }],
      },
    };
  });

const entryLine = (
  side: 'debit' | 'credit',
  accountId: string,
  amount: number,
) => ({
  side,
  accountId,
  amount,
  tracking: [],
});

/** Entries that move an amount from one expense account to the next. */
export const journalEntries = ({
  accountIds,
}: Named): readonly Wanted<Input<'journalEntries'>>[] =>
  numbered(COUNTS.journalEntries, index => {
    const number = `TDJ-${padded(index)}`;
    const amount = centsOf(index);
    return {
      key: number,
      input: {
        number,
        date: dayOf(index),
        currency: 'USD',
        memo: `Correction ${padded(index)}`,
        lines: [
          entryLine('debit', at(accountIds, index), amount),
          entryLine('credit', at(accountIds, index + 1), amount),
        ],
        post: true,
      },
    };
  });
