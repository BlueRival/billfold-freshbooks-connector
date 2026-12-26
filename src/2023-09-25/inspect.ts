// What one company lets this connection read.
// Written from https://www.freshbooks.com/api/scopes. A user may grant fewer scopes than were asked
// for, so a type whose scope was not granted is left out of the capabilities. The pages do not say
// which scope the chart of accounts needs. It is a report, so it is taken to need the one of reports.

import { capabilitiesOf, ok } from '@billfold/server/connector';
import type {
  Adapter,
  CallContext,
  Inspection,
  Result,
} from '@billfold/server/connector';
import { canRead } from '../scopes';

// The page of credits names the scope of clients, and the list of scopes has one of credit notes, so both
// are taken to be needed. What a credit was used for is in the payments.
const CREDITS = ['clients', 'credit_notes', 'payments'] as const;

// The areas of the scopes that each type needs. A type that is not here is never offered.
const AREAS = [
  ['account', ['reports']],
  ['bill', ['bills']],
  ['bill_payment', ['bill_payments', 'bills']],
  ['contact', ['clients', 'bill_vendors']],
  ['invoice', ['invoices']],
  ['item', ['billable_items']],
  ['journal_entry', ['journal_entries']],
  ['ledger_line', ['reports']],
  ['credit_note', CREDITS],
  ['payment', CREDITS],
  ['tax_rate', ['taxes']],
] as const;

// What core computes a report from.
const STATEMENT = ['account', 'ledger_line'];
const AGED = ['contact', 'credit_note', 'invoice', 'payment'];

/** The types whose every area can be read with these scopes. */
const readable = (scopes: readonly string[] | undefined): readonly string[] =>
  AREAS.filter(([, areas]) => areas.every(area => canRead(scopes, area))).map(
    ([type]) => type,
  );

type Reports = Inspection['capabilities']['reports'];

/** The reports whose every record can be read. */
const reportsOf = (reports: Reports, types: readonly string[]): Reports =>
  Object.fromEntries(
    Object.entries(reports).filter(([kind]) =>
      (kind === 'aged_receivables' ? AGED : STATEMENT).every(type =>
        types.includes(type),
      ),
    ),
  );

export async function inspect(
  adapter: Adapter,
  { credentials }: CallContext,
): Promise<Result<Inspection>> {
  const capabilities = capabilitiesOf(adapter);
  const types = readable(credentials.scopes);
  const objects = Object.fromEntries(
    Object.entries(capabilities.objects).filter(([type]) =>
      types.includes(type),
    ),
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
