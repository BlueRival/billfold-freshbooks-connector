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
  ['payment', ['payments']],
  ['tax_rate', ['taxes']],
] as const;

/** The types whose every area can be read with these scopes. */
const readable = (scopes: readonly string[] | undefined): readonly string[] =>
  AREAS.filter(([, areas]) => areas.every(area => canRead(scopes, area))).map(
    ([type]) => type,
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
        // Every report is computed from the accounts and the ledger lines.
        reports: types.includes('ledger_line') ? capabilities.reports : {},
      },
    }),
  );
}
