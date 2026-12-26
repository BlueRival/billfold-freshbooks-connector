// Loads the test data into a company. A record that is there already is left as it is, so a second run
// makes nothing.

import type { Connection, RemoteId, Result } from '@billfold/server';
import * as data from './data';
import type { Made, Named, Wanted } from './data';

/** The accounts of the lines of bills, by the names FreshBooks gives them in each new company. */
const ACCOUNTS = ['Advertising', 'Accident Insurance', 'Phone'];

interface Saved {
  readonly id: RemoteId;
  readonly total?: number;
}

/** One type of record: how all are read, how one is made, and which text tells them apart. */
interface Kind<R extends Saved, I> {
  readonly name: string;
  readonly all: () => AsyncGenerator<Result<R>, void, undefined>;
  readonly create: (input: I) => Promise<Result<R>>;
  readonly keyOf: (record: R) => string | undefined;
}

function valueOf<T>(result: Result<T>, what: string): T {
  if (!result.ok) {
    throw new Error(`${what}: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

const madeOf = ({ id, total = 0 }: Saved): Made => ({ id, total });

/** Every record by its key, after the missing ones were made, and how many those were. */
async function ensure<R extends Saved, I>(
  kind: Kind<R, I>,
  wanted: readonly Wanted<I>[],
): Promise<{ made: ReadonlyMap<string, Made>; count: number }> {
  const found = new Map<string, Made>();
  for await (const one of kind.all()) {
    const record = valueOf(one, kind.name);
    found.set(kind.keyOf(record) ?? '', madeOf(record));
  }
  const missing = wanted.filter(({ key }) => !found.has(key));
  for (const { key, input } of missing) {
    const record = valueOf(await kind.create(input), `${kind.name} ${key}`);
    found.set(key, madeOf(record));
  }
  return { made: found, count: missing.length };
}

const numberOf = ({ number }: { readonly number?: string }) => number;
const memoOf = ({ memo }: { readonly memo?: string }) => memo;
const nameOf = ({ name }: { readonly name: string }) => name;

/** What the documents name: the contacts, the accounts and a tax rate. */
async function namedOf(
  books: Connection,
  contacts: ReadonlyMap<string, Made>,
): Promise<Named> {
  const accounts = new Map<string, string>();
  for await (const one of books.accounts.all()) {
    const { id, name } = valueOf(one, 'account');
    accounts.set(name, id);
  }
  const rates = valueOf(await books.taxRates.list(), 'tax rate');
  return {
    contacts,
    taxRateId: rates.items[0]?.id,
    accountIds: ACCOUNTS.flatMap(name => accounts.get(name) ?? []),
  };
}

/** Loads the sales: invoices, their payments and credit notes. */
async function loadSales(books: Connection, named: Named) {
  const { invoices, payments, creditNotes } = books;
  const sold = await ensure(
    {
      name: 'invoice',
      all: () => invoices.all(),
      create: async input => await invoices.create(input),
      keyOf: numberOf,
    },
    data.invoices(named),
  );
  const paid = await ensure(
    {
      name: 'payment',
      all: () => payments.all(),
      create: async input => await payments.create(input),
      keyOf: memoOf,
    },
    data.payments(named, sold.made),
  );
  const credited = await ensure(
    {
      name: 'credit note',
      all: () => creditNotes.all(),
      create: async input => await creditNotes.create(input),
      keyOf: numberOf,
    },
    data.creditNotes(named),
  );
  return {
    invoices: sold.count,
    payments: paid.count,
    creditNotes: credited.count,
  };
}

/** Loads the purchases: bills, their payments and the entries that correct their accounts. */
async function loadPurchases(books: Connection, named: Named) {
  const { bills, billPayments, journalEntries } = books;
  const bought = await ensure(
    {
      name: 'bill',
      all: () => bills.all(),
      create: async input => await bills.create(input),
      keyOf: numberOf,
    },
    data.bills(named),
  );
  const paid = await ensure(
    {
      name: 'bill payment',
      all: () => billPayments.all(),
      create: async input => await billPayments.create(input),
      keyOf: memoOf,
    },
    data.billPayments(named, bought.made),
  );
  const corrected = await ensure(
    {
      name: 'journal entry',
      all: () => journalEntries.all(),
      create: async input => await journalEntries.create(input),
      keyOf: numberOf,
    },
    data.journalEntries(named),
  );
  return {
    bills: bought.count,
    billPayments: paid.count,
    journalEntries: corrected.count,
  };
}

/** Loads all of it, and says how many records of each kind it made. */
export async function loadData(books: Connection) {
  const { contacts, items } = books;
  const known = await ensure(
    {
      name: 'contact',
      all: () => contacts.all(),
      create: async input => await contacts.create(input),
      keyOf: nameOf,
    },
    data.contacts(),
  );
  const listed = await ensure(
    {
      name: 'item',
      all: () => items.all(),
      create: async input => await items.create(input),
      keyOf: nameOf,
    },
    data.items(),
  );
  const named = await namedOf(books, known.made);
  return {
    contacts: known.count,
    items: listed.count,
    ...(await loadSales(books, named)),
    ...(await loadPurchases(books, named)),
  };
}
