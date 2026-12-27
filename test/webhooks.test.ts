import { createHmac } from 'node:crypto';
import { readWebhook } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { freshbooks } from '../src';
import { SETTINGS } from './mock';

const SECRET = 'webhook-key';
const FORM =
  'object_id=1234567&account_id=ACCT1&business_id=6543&identity_id=1234&user_id=1';
const formOf = (name: string) => `name=${name}&${FORM}`;
// What FreshBooks signs for it: the form as JSON, the way Python writes it.
const textOf = (name: string) =>
  `{"name": "${name}", "object_id": "1234567", "account_id": "ACCT1", "business_id": "6543", "identity_id": "1234", "user_id": "1"}`;

/** Reads a body with the signature of a text. */
const read = async (body: string, signed: string, key = SECRET) =>
  await readWebhook({
    connector: freshbooks,
    options: SETTINGS,
    secret: SECRET,
    headers: {
      'X-FreshBooks-Hmac-SHA256': createHmac('sha256', key)
        .update(signed)
        .digest('base64'),
    },
    body,
  });

const event = async (name: string) => await read(formOf(name), textOf(name));

describe('webhooks', () => {
  it.each([
    ['invoice.create', ['invoice']],
    ['bill_vendor.update', ['contact']],
    ['credit_note.delete', ['credit_note', 'payment']],
  ])('says which types %s can change', async (name, types) => {
    expect(await event(name)).toEqual({
      ok: true,
      value: {
        reply: { status: 200, body: '' },
        changes: [{ companyId: 'ACCT1', types }],
      },
    });
  });

  it('takes one about a record that Billfold does not have', async () => {
    expect(await event('estimate.sendByEmail')).toMatchObject({
      value: { reply: { status: 200 }, changes: [] },
    });
  });

  it('refuses one that is signed with another key, or over the body', async () => {
    const body = formOf('invoice.create');
    const refused = { value: { reply: { status: 401 }, changes: [] } };
    expect(await read(body, textOf('invoice.create'), 'another')).toMatchObject(
      refused,
    );
    expect(await read(body, body)).toMatchObject(refused);
  });

  it('says when a body names no company', async () => {
    const found = await read('object_id=1', '{"object_id": "1"}');
    expect(found).toMatchObject({ error: { code: 'response_invalid' } });
  });

  it('reads webhooks for the types that the capabilities name', async () => {
    const names = [
      'bill',
      'bill_vendor',
      'client',
      'credit_note',
      'invoice',
      'item',
      'payment',
      'tax',
    ];
    const found = await Promise.all(
      names.map(async name => await event(`${name}.create`)),
    );
    const types = found.flatMap(one =>
      one.ok ? one.value.changes.flatMap(change => change.types) : [],
    );
    const configured = freshbooks.configure(SETTINGS);
    const [adapter] = configured.ok ? configured.value.adapters : [];
    const told = Object.entries(adapter?.capabilities.objects ?? {})
      .filter(([, table]) => table.webhooks === true)
      .map(([type]) => type);
    expect(new Set(types)).toEqual(new Set(told));
  });
});
