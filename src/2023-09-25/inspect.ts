// What one company lets this connection read and write.
// Written from https://www.freshbooks.com/api/scopes. A user may grant fewer scopes than were asked
// for, so a type whose scope was not granted is left out of the capabilities, and one that was granted
// only with `:read` keeps its reads. The pages do not say
// which scope the chart of accounts needs. It is a report, so it is taken to need the one of reports.

import type { Operation } from '@billfold/server';
import { capabilitiesOf, ok } from '@billfold/server/connector';
import type {
  Adapter,
  CallContext,
  Inspection,
  Result,
} from '@billfold/server/connector';
import { canRead, canWrite } from '../scopes';

// The page of credits names the scope of clients, and the list of scopes has one of credit notes, so both
// are taken to be needed. The tax rates of lines are found among the taxes, and the accounts of the
// lines of a bill in the chart of accounts. What a credit was used for is in the payments.
const CREDITS = ['clients', 'credit_notes', 'payments', 'taxes'] as const;

// An expense and an other income name their accounts only in the ledger, and an expense its vendor by name.
const BANK = [
  'expenses',
  'other_income',
  'reports',
  'bill_vendors',
  'taxes',
] as const;

// The areas of the scopes that each type needs. A type that is not here is never offered.
const AREAS = [
  ['account', ['reports']],
  ['bill', ['bills', 'taxes', 'reports']],
  ['bill_payment', ['bill_payments', 'bills']],
  ['bank_transaction', BANK],
  ['contact', ['clients', 'bill_vendors']],
  ['invoice', ['invoices', 'taxes']],
  ['item', ['billable_items']],
  ['journal_entry', ['journal_entries']],
  ['ledger_line', ['reports']],
  ['credit_note', CREDITS],
  ['payment', CREDITS],
  ['tax_rate', ['taxes']],
] as const;

// What core computes a report from.
const STATEMENT = ['account', 'ledger_line'];
const NEEDS: Readonly<Record<string, readonly string[]>> = {
  aged_receivables: ['contact', 'credit_note', 'invoice', 'payment'],
  aged_payables: ['contact', 'bill', 'bill_payment'],
};
// What the cash basis needs too.
const CASH = ['bill', 'bill_payment', 'credit_note', 'invoice', 'payment'];

/** The types whose every area can be read with these scopes. */
const readable = (scopes: readonly string[] | undefined): readonly string[] =>
  AREAS.filter(([, areas]) => areas.every(area => canRead(scopes, area))).map(
    ([type]) => type,
  );

// The areas that the writes of a type need. The other types are not written.
const WRITTEN: Readonly<Record<string, readonly string[]>> = {
  contact: ['clients', 'bill_vendors'],
  item: ['billable_items'],
  invoice: ['invoices'],
  credit_note: ['credit_notes'],
  payment: ['payments', 'credit_notes'],
  bill: ['bills'],
  bill_payment: ['bill_payments'],
  bank_transaction: ['expenses', 'other_income'],
  journal_entry: ['journal_entries'],
};

const isWritable = (
  scopes: readonly string[] | undefined,
  type: string,
): boolean => (WRITTEN[type] ?? []).every(area => canWrite(scopes, area));

const READS: readonly Operation[] = ['list', 'get', 'list_deleted'];
const isRead = (operation: Operation): boolean => READS.includes(operation);

type Reports = Inspection['capabilities']['reports'];

/** The reports whose every record can be read, on the bases whose every record can be. */
const reportsOf = (reports: Reports, types: readonly string[]): Reports => {
  const isKnown = (type: string): boolean => types.includes(type);
  return Object.fromEntries(
    Object.entries(reports)
      .filter(([kind]) => (NEEDS[kind] ?? STATEMENT).every(isKnown))
      .map(([kind, report]) => [
        kind,
        CASH.every(isKnown)
          ? report
          : { ...report, basis: report.basis.filter(one => one !== 'cash') },
      ]),
  );
};

export async function inspect(
  adapter: Adapter,
  { credentials }: CallContext,
): Promise<Result<Inspection>> {
  const capabilities = capabilitiesOf(adapter);
  const types = readable(credentials.scopes);
  const objects = Object.fromEntries(
    Object.entries(capabilities.objects)
      .filter(([type]) => types.includes(type))
      .map(([type, can]) => [
        type,
        isWritable(credentials.scopes, type)
          ? can
          : { ...can, operations: can.operations.filter(isRead) },
      ]),
  );
  return await Promise.resolve(
    ok({
      adapterId: adapter.id,
      capabilities: {
        ...capabilities,
        objects,
        reports: reportsOf(capabilities.reports, types),
      },
    }),
  );
}
