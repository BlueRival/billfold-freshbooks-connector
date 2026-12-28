// The scopes the connector asks for. Each has the form user:{object}:{read|write}:
// https://www.freshbooks.com/api/scopes

import type { Access } from '@billfold/server';

// The company and its businesses, and the reports, which the chart of accounts is one of.
const READ_ONLY = ['user:profile:read', 'user:reports:read'] as const;

// Each area that can be read and written.
const AREAS = [
  'business',
  'clients',
  'bill_vendors',
  'billable_items',
  'invoices',
  'credit_notes',
  'bills',
  'bill_payments',
  'expenses',
  'other_income',
  'payments',
  'taxes',
  'journal_entries',
] as const;

/** The scopes of a sign-in with this access, as one space separated text. */
export function scopesFor(access: Access): string {
  const asked = AREAS.flatMap(area => [
    `user:${area}:read`,
    ...(access === 'read_write' ? [`user:${area}:write`] : []),
  ]);
  return [...READ_ONLY, ...asked].join(' ');
}

const isGranted =
  (right: 'read' | 'write') =>
  (scopes: readonly string[] | undefined, area: string): boolean =>
    scopes === undefined || scopes.includes(`user:${area}:${right}`);

/** True when the granted scopes allow reading this area. */
export const canRead = isGranted('read');

/** True when the granted scopes allow writing this area. */
export const canWrite = isGranted('write');
