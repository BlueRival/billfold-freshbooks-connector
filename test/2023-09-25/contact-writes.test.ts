import { ContactCreate, ContactUpdate, RemoteId } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { contacts } from '../../src/2023-09-25/contact';
import { callContext, mockHttp, reply } from '../mock';

const answer = (name: string, record: JsonValue) =>
  reply({ response: { result: { [name]: record } } });
const CLIENT = answer('client', { id: 1, organization: 'Ada', vis_state: 0 });
const VENDOR = answer('bill_vendor', {
  vendorid: 1,
  vendor_name: 'Mill',
  vis_state: 0,
});
const HOME = answer('system', {
  name: 'Sample',
  currency_code: 'CAD',
  fiscal_year_end_month: 12,
  fiscal_year_end_day: 31,
});

type Replies = Parameters<typeof mockHttp>[0];

async function update(id: string, changes: object, replies: Replies) {
  const { http, sent } = mockHttp(replies);
  const changed = await contacts.update?.(
    callContext(http),
    RemoteId.parse(id),
    ContactUpdate.parse(changes),
    {},
  );
  return { changed, sent };
}

async function createVendor(replies: Replies) {
  const { http, sent } = mockHttp(replies);
  const input = ContactCreate.parse({
    name: 'Mill',
    isCustomer: false,
    isVendor: true,
    addresses: [],
  });
  const made = await contacts.create?.(callContext(http), input);
  return { made, sent };
}

describe('a change of a contact', () => {
  it('clears every phone, so that no other one is read in its place', async () => {
    const { sent } = await update('customer:1', { phone: '' }, [CLIENT]);
    expect(sent[0]?.body).toEqual({
      kind: 'json',
      value: {
        client: { bus_phone: null, mob_phone: null, home_phone: null },
      },
    });
  });

  it('clears the address of a vendor', async () => {
    const { sent } = await update('vendor:1', { addresses: [] }, [VENDOR]);
    expect(sent[0]?.body).toMatchObject({
      value: { bill_vendor: { street: null, country: null } },
    });
  });

  it.each([
    ['customer:1', { website: 'example.com' }, ['website']],
    ['vendor:1', { taxNumber: '1' }, ['taxNumber']],
    [
      'vendor:1',
      { addresses: [{ kind: 'shipping', line1: '1 Main St' }] },
      ['addresses.0.kind'],
    ],
    [
      'customer:1',
      { addresses: [{ kind: 'billing' }, { kind: 'billing' }] },
      ['addresses.1.kind'],
    ],
  ])('%s refuses %j', async (id, changes, paths) => {
    const { changed, sent } = await update(id, changes, []);
    expect(changed).toMatchObject({
      error: { code: 'unsupported', issues: paths.map(path => ({ path })) },
    });
    expect(sent).toEqual([]);
  });

  it.each(['806', 'lead:806', 'customer:x', 'vendor:1:2'])(
    'finds nothing under the id %s',
    async id => {
      const { changed } = await update(id, { name: 'Ada' }, []);
      expect(changed).toMatchObject({ error: { code: 'not_found' } });
    },
  );
});

describe('a new vendor', () => {
  it('without a currency has the one of the company', async () => {
    const { sent } = await createVendor([HOME, VENDOR]);
    expect(sent[1]).toMatchObject({
      method: 'POST',
      retrySafe: false,
      body: {
        value: {
          bill_vendor: {
            vendor_name: 'Mill',
            language: 'en',
            currency_code: 'CAD',
          },
        },
      },
    });
  });

  it('is not made when the company cannot be read', async () => {
    const { made } = await createVendor([]);
    expect(made).toMatchObject({ error: { code: 'unavailable' } });
  });

  it('is not made with an address that a vendor does not have', async () => {
    const { http, sent } = mockHttp([]);
    const input = ContactCreate.parse({
      name: 'Mill',
      isCustomer: false,
      isVendor: true,
      addresses: [{ kind: 'shipping' }],
    });
    const made = await contacts.create?.(callContext(http), input);
    expect(made).toMatchObject({ error: { code: 'unsupported' } });
    expect(sent).toEqual([]);
  });
});
