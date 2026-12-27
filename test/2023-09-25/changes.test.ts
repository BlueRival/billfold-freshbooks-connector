import { Instant } from '@billfold/server';
import type { JsonValue } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { billPayments } from '../../src/2023-09-25/bill-payment';
import { contacts } from '../../src/2023-09-25/contact';
import { invoices } from '../../src/2023-09-25/invoice';
import { callContext, mockHttp, reply } from '../mock';

const SINCE = Instant.parse('2026-01-05T14:00:00Z');

const page = (name: string, ...records: readonly JsonValue[]) =>
  reply(
    JSON.stringify({
      response: { result: { [name]: records, page: 1, pages: 1 } },
    }),
  );
const vendor = (id: number, updated: string | null) => ({
  vendorid: id,
  vendor_name: 'Sample Vendor',
  vis_state: 0,
  updated_at: updated,
});

describe('a list of what changed', () => {
  it('asks FreshBooks for it, where the list can', async () => {
    const { http, sent } = mockHttp([page('invoices')]);
    await invoices.list?.(callContext(http), { modifiedSince: SINCE });
    expect(sent[0]?.query).toMatchObject({
      'search[updated_min]': '2026-01-05 09:00:00',
    });
  });

  it('compares each record itself, where the list cannot', async () => {
    const { http, sent } = mockHttp([
      page('clients'),
      page(
        'bill_vendors',
        vendor(1, '2026-01-05 13:59:59'),
        vendor(2, '2026-01-05 14:00:00'),
        vendor(3, null),
      ),
    ]);
    const ctx = callContext(http);
    const first = await contacts.list?.(ctx, { modifiedSince: SINCE });
    const cursor = first?.ok === true ? (first.value.nextCursor ?? '') : '';
    const last = await contacts.list?.(ctx, { modifiedSince: SINCE, cursor });
    expect(last).toMatchObject({
      ok: true,
      value: { items: [{ id: 'vendor:2' }, { id: 'vendor:3' }] },
    });
    expect(sent[1]?.query).not.toHaveProperty('search[updated_min]');
  });
});

describe('the list of deleted records', () => {
  it('has the clients, then the vendors, each since the moment', async () => {
    const { http, sent } = mockHttp([
      page('clients', { id: 8, updated: '2026-01-05 09:30:00', vis_state: 1 }),
      page(
        'bill_vendors',
        { vendorid: 7, updated_at: '2026-01-04 14:00:00', vis_state: 1 },
        { vendorid: 8, updated_at: '2026-01-06 14:00:00', vis_state: 1 },
      ),
    ]);
    const ctx = callContext(http);
    const first = await contacts.listDeleted?.(ctx, { since: SINCE });
    expect(first).toMatchObject({
      ok: true,
      value: {
        items: [{ id: 'customer:8', deletedAt: '2026-01-05T14:30:00.000Z' }],
      },
    });
    const cursor = first?.ok === true ? (first.value.nextCursor ?? '') : '';
    const last = await contacts.listDeleted?.(ctx, { since: SINCE, cursor });
    expect(last).toEqual({
      ok: true,
      value: {
        items: [{ id: 'vendor:8', deletedAt: '2026-01-06T14:00:00.000Z' }],
      },
    });
    expect(sent[0]?.query).toMatchObject({
      'search[vis_state]': '1',
      'search[updated_min]': '2026-01-05 09:00:00',
    });
  });

  it('gives a record that has no time', async () => {
    const { http } = mockHttp([page('bill_payments', { id: 5, vis_state: 1 })]);
    expect(
      await billPayments.listDeleted?.(callContext(http), { since: SINCE }),
    ).toEqual({ ok: true, value: { items: [{ id: '5' }] } });
  });

  it.each([
    ['a record without an id', page('bill_payments', {}), 'response_invalid'],
    ['a call that fails', reply({}, 500), 'unavailable'],
  ])('fails for %s', async (_what, answer, code) => {
    const { http } = mockHttp([answer]);
    expect(
      await billPayments.listDeleted?.(callContext(http), { since: SINCE }),
    ).toMatchObject({ ok: false, error: { code } });
  });
});
