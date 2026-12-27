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

// The area of the scopes that each type needs. A type that is not here is never offered.
const AREAS = [
  ['account', 'reports'],
  ['invoice', 'invoices'],
  ['item', 'billable_items'],
  ['payment', 'payments'],
  ['tax_rate', 'taxes'],
] as const;

export async function inspect(
  adapter: Adapter,
  { credentials }: CallContext,
): Promise<Result<Inspection>> {
  const capabilities = capabilitiesOf(adapter);
  const objects = Object.fromEntries(
    Object.entries(capabilities.objects).filter(([type]) =>
      AREAS.some(
        ([known, area]) => known === type && canRead(credentials.scopes, area),
      ),
    ),
  );
  return await Promise.resolve(
    ok({ adapterId: adapter.id, capabilities: { ...capabilities, objects } }),
  );
}
