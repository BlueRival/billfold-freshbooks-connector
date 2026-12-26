// The adapter for FreshBooks' API as of 2023-09-25, the newest version that an address names.
// Limits: the pages give no number (https://www.freshbooks.com/api/limits). The headers of real
// answers do (2026-12-25): x-ratelimit-limit is 600 for most addresses and 100 for the reports of
// the ledger, in a window of 60 seconds that starts with the first call.

import { AdapterId } from '@billfold/server/connector';
import type { Adapter } from '@billfold/server/connector';
import { accounts } from './account';
import { ACCOUNT, INVOICE, ITEM, PAYMENT, TAX_RATE } from './capabilities';
import { classify } from './classify';
import { company } from './company';
import { invoices } from './invoice';
import { items } from './item';
import { payments } from './payment';
import { taxRates } from './tax';

const CAPABILITIES: Adapter['capabilities'] = {
  // A client and a vendor are two records.
  contactRoles: 'separate',
  currencies: 'any',
  objects: {
    account: ACCOUNT,
    invoice: INVOICE,
    item: ITEM,
    payment: PAYMENT,
    tax_rate: TAX_RATE,
  },
  reports: {},
};

const LIMITS: Adapter['limits'] = [
  { kind: 'rate', scope: 'tenant', limit: 600, windowMs: 60_000 },
];

export const adapterOf = (): Adapter => ({
  id: AdapterId.parse('2023-09-25'),
  capabilities: CAPABILITIES,
  limits: LIMITS,
  classify,
  company,
  objects: {
    account: accounts,
    invoice: invoices,
    item: items,
    payment: payments,
    tax_rate: taxRates,
  },
});
