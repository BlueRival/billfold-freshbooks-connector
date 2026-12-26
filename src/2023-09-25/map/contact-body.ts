// The unified contact to the body of a write of a client or a vendor.
// Written from https://www.freshbooks.com/api/clients and https://www.freshbooks.com/api/vendors (opened
// 2026-12-26). The name of a client is its organization, which is read first. Its phone is the
// business phone, which is read first too, so clearing it clears the other two, or one of them would be
// read in its place. The addresses that are sent replace those there: each kind that is not sent is
// cleared.

import type { Address, BillfoldError, ContactUpdate } from '@billfold/server';
import { VIS_STATES, given } from './body';
import type { Body } from './body';

type Issue = NonNullable<BillfoldError['issues']>[number];
export type Role = 'customer' | 'vendor';

interface Written {
  readonly body: Body;
  readonly issues: readonly Issue[];
}

const NO_FIELD = 'This connection cannot write this field.';
const NO_VALUE = 'This connection cannot write this value.';

const statusTo = ({ status }: ContactUpdate): number | undefined =>
  status === undefined ? undefined : VIS_STATES[status];

const NO_PHONE = { bus_phone: null, mob_phone: null, home_phone: null };

const clientFields = (fields: ContactUpdate): Body => ({
  ...given({
    organization: fields.name,
    fname: fields.firstName,
    lname: fields.lastName,
    email: fields.email,
    bus_phone: fields.phone,
    vat_number: fields.taxNumber,
    currency_code: fields.currency,
    vis_state: statusTo(fields),
  }),
  ...(fields.phone === '' ? NO_PHONE : {}),
});

const vendorFields = (fields: ContactUpdate): Body =>
  given({
    vendor_name: fields.name,
    primary_contact_first_name: fields.firstName,
    primary_contact_last_name: fields.lastName,
    primary_contact_email: fields.email,
    phone: fields.phone,
    website: fields.website,
    account_number: fields.accountNumber,
    currency_code: fields.currency,
    vis_state: statusTo(fields),
  });

/** The name of each part of an address, by the kinds that a role has. */
const clientAddress = (prefix: string) =>
  [
    ['line1', `${prefix}_street`],
    ['line2', `${prefix}_street2`],
    ['city', `${prefix}_city`],
    ['region', `${prefix}_province`],
    ['postalCode', `${prefix}_code`],
    ['country', `${prefix}_country`],
  ] as const;
const VENDOR_ADDRESS = [
  ['line1', 'street'],
  ['line2', 'street2'],
  ['city', 'city'],
  ['region', 'province'],
  ['postalCode', 'postal_code'],
  ['country', 'country'],
] as const;

const ROLES = {
  customer: {
    fields: clientFields,
    unwritten: ['website', 'accountNumber'],
    kinds: [
      ['billing', clientAddress('p')],
      ['shipping', clientAddress('s')],
    ],
  },
  vendor: {
    fields: vendorFields,
    unwritten: ['taxNumber'],
    kinds: [['billing', VENDOR_ADDRESS]],
  },
} as const;

function addressesTo(role: Role, addresses: readonly Address[]): Body {
  const parts = ROLES[role].kinds.flatMap(([kind, names]) => {
    const address = addresses.find(one => one.kind === kind);
    return names.map(([from, to]) => [to, address?.[from] ?? null] as const);
  });
  return Object.fromEntries(parts);
}

/** A second address of one kind, or one of a kind that the role does not have, is an issue. */
function addressIssues(
  role: Role,
  addresses: readonly Address[],
): readonly Issue[] {
  const kinds: readonly string[] = ROLES[role].kinds.map(([kind]) => kind);
  return addresses.flatMap(({ kind }, index) => {
    const isFirst = addresses.findIndex(one => one.kind === kind) === index;
    return isFirst && kinds.includes(kind)
      ? []
      : [{ path: `addresses.${String(index)}.kind`, message: NO_VALUE }];
  });
}

/** The body of a write, and what of the fields the role does not have. */
export function contactBody(role: Role, fields: ContactUpdate): Written {
  const { addresses } = fields;
  const unwritten: readonly string[] = ROLES[role].unwritten;
  return {
    body: {
      ...ROLES[role].fields(fields),
      ...(addresses === undefined ? {} : addressesTo(role, addresses)),
    },
    issues: [
      ...Object.keys(fields)
        .filter(name => unwritten.includes(name))
        .map(path => ({ path, message: NO_FIELD })),
      ...addressIssues(role, addresses ?? []),
    ],
  };
}
