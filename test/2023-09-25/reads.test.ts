// The list and the read by id that items and tax rates share, tested on items.

import type { JsonValue } from '@billfold/server/connector';
import { ItemUpdate, RemoteId } from '@billfold/server';
import { ok } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bills } from '../../src/2023-09-25/bill';
import { itemFrom, items } from '../../src/2023-09-25/item';
import { completedReadsOf } from '../../src/2023-09-25/reads';
import { callContext, mockHttp, reply } from '../mock';

const ITEM = {
  id: 11,
  name: 'Oak shelf',
  description: '',
  sku: null,
  inventory: null,
  unit_cost: { amount: '45.50', code: 'USD' },
  tax1: 0,
  tax2: 0,
  vis_state: 0,
};

const page = (records: readonly JsonValue[], at = 1, pages = 1) =>
  reply({ response: { result: { items: records, page: at, pages } } });

const one = (record: JsonValue) =>
  reply({ response: { result: { item: record } } });

describe('a list', () => {
  it('goes on to the next page, at most 100 records at a time', async () => {
    const { http, sent } = mockHttp([
      page([ITEM], 1, 2),
      page([{ ...ITEM, id: 12 }], 2, 2),
    ]);
    const ctx = callContext(http);
    const first = await items.list?.(ctx, { pageSize: 500 });
    const cursor = first?.ok === true ? first.value.nextCursor : undefined;
    const second = await items.list?.(ctx, {
      ...(cursor === undefined ? {} : { cursor }),
      pageSize: 5,
    });
    expect(second?.ok === true && second.value).toMatchObject({
      items: [{ id: '12' }],
    });
    expect(second?.ok === true && second.value.nextCursor).toBeUndefined();
    expect(sent.map(({ query }) => query)).toEqual([
      { page: '1', per_page: '100' },
      { page: '2', per_page: '5' },
    ]);
  });

  it.each([
    [{}, ['11']],
    [{ includeArchived: true }, ['11', '12']],
  ])(
    'with %j has the records %j, and never a deleted one',
    async (query, ids) => {
      const { http } = mockHttp([
        page([
          ITEM,
          { ...ITEM, id: 12, vis_state: 2 },
          { ...ITEM, id: 13, vis_state: 1 },
        ]),
      ]);
      const found = await items.list?.(callContext(http), query);
      expect(
        found?.ok === true && found.value.items.map(({ id }) => id),
      ).toEqual(ids);
    },
  );

  it.each([
    ['a cursor that is not one', { cursor: 'x' }, [], 'cursor_expired'],
    ['a refusal', {}, [reply({}, 403)], 'permission_denied'],
    [
      'a record without a name',
      {},
      [page([{ ...ITEM, name: '' }])],
      'response_invalid',
    ],
  ])('fails with %s', async (_what, query, replies, code) => {
    const found = await items.list?.(
      callContext(mockHttp(replies).http),
      query,
    );
    expect(found?.ok === false && found.error.code).toBe(code);
  });
});

describe('a read by id', () => {
  it('answers the record', async () => {
    const { http, sent } = mockHttp([one(ITEM)]);
    const found = await items.get?.(callContext(http), RemoteId.parse('11'));
    expect(found?.ok === true && found.value).toEqual(itemFrom(ITEM));
    expect(sent[0]?.url).toBe(
      'https://api.freshbooks.com/accounting/account/ACCT1/items/items/11',
    );
  });

  it.each([
    ['a deleted record', '11', [one({ ...ITEM, vis_state: 1 })], 'not_found'],
    ['an id that is no number', '11/x', [], 'not_found'],
    ['an unknown id', '99', [reply({}, 404)], 'not_found'],
    [
      'a record that cannot be mapped',
      '11',
      [one({ ...ITEM, name: '' })],
      'response_invalid',
    ],
  ])('fails with %s', async (_what, id, replies, code) => {
    const { http, sent } = mockHttp(replies);
    const found = await items.get?.(callContext(http), RemoteId.parse(id));
    expect(found?.ok === false && found.error.code).toBe(code);
    expect(sent).toHaveLength(replies.length);
  });
});

describe('an item', () => {
  it('that is counted is inventory, with what there is of it', () => {
    expect(itemFrom({ ...ITEM, inventory: '12', sku: 'OAK-1' })).toEqual({
      id: '11',
      status: 'active',
      name: 'Oak shelf',
      code: 'OAK-1',
      type: 'inventory',
      sales: { unitPrice: '45.50' },
      quantityOnHand: '12',
    });
  });

  it.each([
    [21, 0, '21'],
    [0, 22, '22'],
    [21, 22, undefined],
    [null, null, undefined],
  ])(
    'with the taxes %s and %s has the tax rate %s',
    (tax1, tax2, taxRateId) => {
      expect(itemFrom({ ...ITEM, tax1, tax2 })).toMatchObject({
        sales: {
          unitPrice: '45.50',
          ...(taxRateId === undefined ? {} : { taxRateId }),
        },
      });
    },
  );
});

describe('a list of records that need more of the account', () => {
  it('fails when one of them cannot be mapped', async () => {
    const reads = completedReadsOf({
      endpoint: {
        path: 'items/items',
        names: ['items', 'item'],
        type: 'item',
        schema: z.object({ id: z.int() }),
        map: () => undefined,
      },
      complete: async () => await Promise.resolve(ok([])),
    });
    const found = await reads.list(
      callContext(mockHttp([page([ITEM])]).http),
      {},
    );
    expect(found).toMatchObject({ error: { code: 'response_invalid' } });
  });
});

describe('a write by id', () => {
  it('is not found, without a call, for an id that is no number', async () => {
    const { http, sent } = mockHttp([]);
    const ctx = callContext(http);
    const changed = await items.update?.(
      ctx,
      RemoteId.parse('11/x'),
      ItemUpdate.parse({ name: 'Shelf' }),
      {},
    );
    expect(changed).toMatchObject({ error: { code: 'not_found' } });
    const deleted = await bills.delete?.(ctx, RemoteId.parse('11/x'), {});
    expect(deleted).toMatchObject({ error: { code: 'not_found' } });
    expect(sent).toHaveLength(0);
  });
});
