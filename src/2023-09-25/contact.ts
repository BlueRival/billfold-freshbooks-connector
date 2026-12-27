// Reads clients and vendors as contacts.
// Written from https://www.freshbooks.com/api/clients and https://www.freshbooks.com/api/vendors
// (opened 2026-12-26), and from answers of an empty test company the same day.
// FreshBooks keeps the two apart, so each is one contact with one role, and its id names the role:
// `customer:<id>` or `vendor:<vendorid>`. A client has an organization, a first and last name or an
// email address, at least one of them ("At least one field among fname, lname, email and
// organization is required."), so its name is the first of those that has a value. It has three phone
// numbers, and the first with a value is read: business, mobile, home. The p_ fields are the billing
// address and the s_ fields the shipping address. A vendor always has a name, and one address.

import { Contact, CountryCode, CurrencyCode } from '@billfold/server';
import { createError, err } from '@billfold/server/connector';
import type { HandlerOf } from '@billfold/server/connector';
import { z } from 'zod';
import {
  LEFT_OUT,
  customerId,
  present,
  statusOf,
  vendorId,
} from './map/common';
import type { Mapped } from './map/common';
import { deletedOf } from './deleted';
import { NewYorkTime, UtcTime } from './map/times';
import { getOf, listOf, partOf, updatedAt } from './reads';
import type { Endpoint } from './reads';

const Text = z.string().nullish();
type Text = z.infer<typeof Text>;

const Client = z.object({
  id: z.int(),
  organization: Text,
  fname: Text,
  lname: Text,
  email: Text,
  bus_phone: Text,
  mob_phone: Text,
  home_phone: Text,
  vat_number: Text,
  currency_code: CurrencyCode.nullish(),
  p_street: Text,
  p_street2: Text,
  p_city: Text,
  p_province: Text,
  p_code: Text,
  p_country: Text,
  s_street: Text,
  s_street2: Text,
  s_city: Text,
  s_province: Text,
  s_code: Text,
  s_country: Text,
  vis_state: z.int(),
  signup_date: UtcTime.nullish(),
  updated: NewYorkTime.nullish(),
});
type Client = z.infer<typeof Client>;

const Vendor = z.object({
  vendorid: z.int(),
  vendor_name: z.string(),
  account_number: Text,
  primary_contact_first_name: Text,
  primary_contact_last_name: Text,
  primary_contact_email: Text,
  phone: Text,
  website: Text,
  currency_code: CurrencyCode.nullish(),
  street: Text,
  street2: Text,
  city: Text,
  province: Text,
  postal_code: Text,
  country: Text,
  vis_state: z.int(),
  created_at: UtcTime.nullish(),
  updated_at: UtcTime.nullish(),
});
type Vendor = z.infer<typeof Vendor>;

const firstOf = (...texts: readonly Text[]): Text =>
  texts.find(text => typeof text === 'string' && text.trim() !== '');

/** The address in a list of its own, or an empty list when no part of it has a value. */
function addressOf(
  kind: 'billing' | 'shipping',
  fields: Readonly<Record<string, Text>>,
): readonly object[] {
  const filled = present(fields);
  const code = CountryCode.safeParse(fields['country']);
  return Object.keys(filled).length === 0
    ? []
    : [
        {
          kind,
          ...filled,
          ...(code.success ? { countryCode: code.data } : {}),
        },
      ];
}

const clientAddresses = (client: Client): readonly object[] => [
  ...addressOf('billing', {
    line1: client.p_street,
    line2: client.p_street2,
    city: client.p_city,
    region: client.p_province,
    postalCode: client.p_code,
    country: client.p_country,
  }),
  ...addressOf('shipping', {
    line1: client.s_street,
    line2: client.s_street2,
    city: client.s_city,
    region: client.s_province,
    postalCode: client.s_code,
    country: client.s_country,
  }),
];

const vendorAddresses = (vendor: Vendor): readonly object[] =>
  addressOf('billing', {
    line1: vendor.street,
    line2: vendor.street2,
    city: vendor.city,
    region: vendor.province,
    postalCode: vendor.postal_code,
    country: vendor.country,
  });

/** The unified contact of a client, left out when it is deleted. */
export function clientFrom(client: Client): Mapped<Contact> {
  const status = statusOf(client.vis_state);
  if (status === undefined) {
    return LEFT_OUT;
  }
  const { organization, fname, lname, email } = client;
  const person = Object.values(present({ fname, lname })).join(' ');
  return Contact.safeParse(
    present({
      id: customerId(client.id),
      status,
      name: firstOf(organization, person, email),
      isCustomer: true,
      isVendor: false,
      companyName: organization,
      firstName: fname,
      lastName: lname,
      email,
      phone: firstOf(client.bus_phone, client.mob_phone, client.home_phone),
      taxNumber: client.vat_number,
      currency: client.currency_code,
      addresses: clientAddresses(client),
      createdAt: client.signup_date,
      updatedAt: client.updated,
    }),
  ).data;
}

/** The unified contact of a vendor, left out when it is deleted. */
export function vendorFrom(vendor: Vendor): Mapped<Contact> {
  const status = statusOf(vendor.vis_state);
  if (status === undefined) {
    return LEFT_OUT;
  }
  return Contact.safeParse(
    present({
      id: vendorId(vendor.vendorid),
      status,
      name: vendor.vendor_name,
      isCustomer: false,
      isVendor: true,
      companyName: vendor.vendor_name,
      firstName: vendor.primary_contact_first_name,
      lastName: vendor.primary_contact_last_name,
      email: vendor.primary_contact_email,
      phone: vendor.phone,
      website: vendor.website,
      currency: vendor.currency_code,
      accountNumber: vendor.account_number,
      addresses: vendorAddresses(vendor),
      createdAt: vendor.created_at,
      updatedAt: vendor.updated_at,
    }),
  ).data;
}

const CLIENTS: Endpoint<Client, Contact> = {
  path: 'users/clients',
  names: ['clients', 'client'],
  type: 'contact',
  searches: true,
  schema: Client,
  map: clientFrom,
};
const VENDORS: Endpoint<Vendor, Contact> = {
  path: 'bill_vendors/bill_vendors',
  names: ['bill_vendors', 'bill_vendor'],
  type: 'contact',
  schema: Vendor,
  map: vendorFrom,
};

const GETS = new Map([
  ['customer', getOf(CLIENTS)],
  ['vendor', getOf(VENDORS)],
]);

export const contacts: HandlerOf<'contact'> = {
  list: listOf([partOf(CLIENTS, updatedAt), partOf(VENDORS, updatedAt)]),
  listDeleted: deletedOf([
    {
      path: CLIENTS.path,
      names: CLIENTS.names,
      type: 'contact',
      searches: true,
      idOf: customerId,
    },
    {
      path: VENDORS.path,
      names: VENDORS.names,
      type: 'contact',
      idOf: vendorId,
    },
  ]),
  get: async (ctx, id) => {
    const [role = '', number = '', ...rest] = id.split(':');
    const get = rest.length === 0 ? GETS.get(role) : undefined;
    return get === undefined
      ? err(createError('not_found'))
      : await get(ctx, number);
  },
};
