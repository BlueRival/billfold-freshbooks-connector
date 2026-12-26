import { RemoteId } from '@billfold/server';
import type { ListQuery } from '@billfold/server';
import { encodeCursor } from '@billfold/server/connector';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { contacts } from '../../src/2023-09-25/contact';
import { callContext, mockHttp, reply } from '../mock';

const CLIENT = {
  id: 806,
  userid: 806,
  accounting_systemid: 'ACCT1',
  organization: 'Sample Client One',
  fname: 'Ada',
  lname: 'Sample',
  email: 'one@example.com',
  bus_phone: '555-0100',
  home_phone: null,
  mob_phone: '',
  fax: '',
  currency_code: 'USD',
  language: 'en',
  note: 'n',
  p_street: '1 Main St',
  p_street2: 'Suite 2',
  p_city: 'Denver',
  p_province: 'Colorado',
  p_code: '80202',
  p_country: 'United States',
  s_street: '2 Dock Rd',
  s_street2: '',
  s_city: 'Boulder',
  s_province: 'CO',
  s_code: '80301',
  s_country: 'US',
  vat_name: null,
  vat_number: 'X1',
  signup_date: '2026-01-05 14:00:00',
  updated: '2026-01-05 09:00:00',
  vis_state: 0,
};

const VENDOR = {
  vendorid: 806,
  vendor_name: 'Sample Vendor One',
  account_number: 'A-1',
  primary_contact_first_name: 'Vi',
  primary_contact_last_name: 'Vendor',
  primary_contact_email: 'v@example.com',
  phone: '555-0101',
  street: '3 Main St',
  street2: null,
  city: 'Denver',
  province: 'CO',
  postal_code: '80202',
  country: 'United States',
  website: 'example.com',
  currency_code: 'USD',
  is_1099: false,
  language: 'en',
  note: null,
  outstanding_balance: [],
  overdue_balance: [],
  tax_defaults: [],
  created_at: '2026-01-05 14:00:00',
  updated_at: '2026-01-05 14:00:00',
  vis_state: 0,
};

const answer = (result: JsonValue) =>
  reply(JSON.stringify({ response: { result } }));

/** Reads one contact by its id, as FreshBooks gives it. */
async function read(id: string, result: JsonValue) {
  const { http, sent } = mockHttp([answer(result)]);
  const found = await contacts.get?.(callContext(http), RemoteId.parse(id));
  return { sent, value: found?.ok === true ? found.value : found?.error.code };
}
const client = async (changes: object) =>
  (await read('customer:806', { client: { ...CLIENT, ...changes } })).value;
const vendor = async (changes: object) =>
  (await read('vendor:806', { bill_vendor: { ...VENDOR, ...changes } })).value;

describe('a contact', () => {
  it('is read from a client, as a customer', async () => {
    const { value, sent } = await read('customer:806', { client: CLIENT });
    expect(value).toEqual({
      id: 'customer:806',
      createdAt: '2026-01-05T14:00:00.000Z',
      updatedAt: '2026-01-05T14:00:00.000Z',
      status: 'active',
      name: 'Sample Client One',
      isCustomer: true,
      isVendor: false,
      companyName: 'Sample Client One',
      firstName: 'Ada',
      lastName: 'Sample',
      email: 'one@example.com',
      phone: '555-0100',
      taxNumber: 'X1',
      currency: 'USD',
      addresses: [
        {
          kind: 'billing',
          line1: '1 Main St',
          line2: 'Suite 2',
          city: 'Denver',
          region: 'Colorado',
          postalCode: '80202',
          country: 'United States',
        },
        {
          kind: 'shipping',
          line1: '2 Dock Rd',
          city: 'Boulder',
          region: 'CO',
          postalCode: '80301',
          country: 'US',
          countryCode: 'US',
        },
      ],
    });
    expect(sent[0]?.url).toContain('/account/ACCT1/users/clients/806');
  });

  it('is read from a vendor of the same number, with its own id', async () => {
    const { value, sent } = await read('vendor:806', { bill_vendor: VENDOR });
    expect(value).toEqual({
      id: 'vendor:806',
      createdAt: '2026-01-05T14:00:00.000Z',
      updatedAt: '2026-01-05T14:00:00.000Z',
      status: 'active',
      name: 'Sample Vendor One',
      isCustomer: false,
      isVendor: true,
      companyName: 'Sample Vendor One',
      firstName: 'Vi',
      lastName: 'Vendor',
      email: 'v@example.com',
      phone: '555-0101',
      website: 'example.com',
      currency: 'USD',
      accountNumber: 'A-1',
      addresses: [
        {
          kind: 'billing',
          line1: '3 Main St',
          city: 'Denver',
          region: 'CO',
          postalCode: '80202',
          country: 'United States',
        },
      ],
    });
    expect(sent[0]?.url).toContain('/bill_vendors/bill_vendors/806');
  });

  it.each([
    [{ organization: '' }, 'Ada Sample'],
    [{ organization: null, fname: '' }, 'Sample'],
    [{ organization: '', fname: '', lname: '' }, 'one@example.com'],
  ])('with %j is named %s', async (changes, name) => {
    expect(await client(changes)).toMatchObject({ name });
  });

  it('has the first phone number that has a value, and no empty address', async () => {
    const none = Object.fromEntries(
      Object.keys(CLIENT)
        .filter(key => /^[ps]_/.test(key))
        .map(key => [key, '']),
    );
    expect(
      await client({ ...none, bus_phone: '', mob_phone: '555-0102' }),
    ).toMatchObject({ phone: '555-0102', addresses: [] });
  });

  it('is archived or left out by its state', async () => {
    expect(await client({ vis_state: 2 })).toMatchObject({
      status: 'archived',
    });
    expect(await vendor({ vis_state: 2 })).toMatchObject({
      status: 'archived',
    });
    expect(await client({ vis_state: 1 })).toBe('not_found');
    expect(await vendor({ vis_state: 1 })).toBe('not_found');
  });

  it.each(['806', 'staff:806', 'vendor:', 'vendor:x', 'vendor:8:6'])(
    'is not found by the id %s, without a call',
    async id => {
      const { value, sent } = await read(id, {});
      expect(value).toBe('not_found');
      expect(sent).toHaveLength(0);
    },
  );
});

describe('the list of contacts', () => {
  it('has every client, then every vendor', async () => {
    const paging = { per_page: 1, total: 2, pages: 2 };
    const { http, sent } = mockHttp([
      answer({ clients: [CLIENT], page: 1, ...paging }),
      answer({ clients: [{ ...CLIENT, id: 807 }], page: 2, ...paging }),
      answer({ bill_vendors: [VENDOR], page: 1, ...paging, pages: 1 }),
    ]);
    const page = async (query: ListQuery) => {
      const found = await contacts.list?.(callContext(http), query);
      return found?.ok === true ? found.value : { items: [] };
    };
    const first = await page({ pageSize: 1 });
    const second = await page({ pageSize: 1, cursor: first.nextCursor ?? '' });
    const third = await page({ pageSize: 1, cursor: second.nextCursor ?? '' });
    expect(
      [first, second, third].map(({ items }) => items.map(({ id }) => id)),
    ).toEqual([['customer:806'], ['customer:807'], ['vendor:806']]);
    expect(third.nextCursor).toBeUndefined();
    expect(sent.map(({ query }) => query?.['page'])).toEqual(['1', '2', '1']);
  });

  it('refuses a cursor past the last kind of record', async () => {
    const { http, sent } = mockHttp([]);
    const cursor = encodeCursor({ v: 1, part: 2, page: 1 });
    expect(await contacts.list?.(callContext(http), { cursor })).toMatchObject({
      ok: false,
      error: { code: 'cursor_expired' },
    });
    expect(sent).toHaveLength(0);
  });
});
