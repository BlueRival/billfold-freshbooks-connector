import type { ObjectType } from '@billfold/server';
import { readWebhook } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { freshbooks } from '../src';
import { webhookSetup } from '../src/2023-09-25/webhook-setup';
import {
  SETTINGS,
  callContext,
  mockBooks,
  pageOf,
  recordOf,
  reply,
} from './mock';

const ADDRESS = 'https://host.test/webhooks/company-1';
const CALLBACKS =
  'https://api.freshbooks.com/events/account/ACCT1/events/callbacks';
const at = (id: number, event: string, change: object = {}) => ({
  callbackid: id,
  event,
  uri: ADDRESS,
  verified: true,
  ...change,
});
const DONE = recordOf('callback', at(1, 'tax', { verified: false }));
const GONE = reply({ errno: 404, message: 'Not there.' }, 404);
const REFUSED = reply({ errno: 422, message: 'Refused.' }, 422);

/** What was sent, as the method, the end of the address and the body. */
const sentBy = ({ sent }: ReturnType<typeof mockBooks>) =>
  sent.map(({ method, url, body }) => [
    method,
    url.replace(CALLBACKS, ''),
    body?.kind === 'json' ? body.value : undefined,
  ]);

const bodyOf = (event: string) => ({ callback: { event, uri: ADDRESS } });

const turnOn = async (
  mock: ReturnType<typeof mockBooks>,
  types: readonly ObjectType[],
) =>
  await webhookSetup.turnOn(callContext(mock.http), {
    address: ADDRESS,
    types,
  });

describe('turning webhooks on', () => {
  it('registers each kind that the types can be', async () => {
    const mock = mockBooks({
      'GET callbacks': [pageOf('callbacks', [], 0)],
      'POST callbacks': [DONE],
    });
    expect(await turnOn(mock, ['contact', 'invoice'])).toEqual({
      ok: true,
      value: undefined,
    });
    expect(sentBy(mock).slice(1)).toEqual([
      ['POST', '', bodyOf('bill_vendor')],
      ['POST', '', bodyOf('client')],
      ['POST', '', bodyOf('invoice')],
    ]);
  });

  it('asks only for what is missing, on every page', async () => {
    const other = { uri: 'https://other.test' };
    const mock = mockBooks({
      'GET callbacks': [
        pageOf('callbacks', [at(1, 'client'), at(2, 'invoice', other)], 2),
        pageOf('callbacks', [at(3, 'bill_vendor', { verified: false })], 2),
      ],
      'PUT 3': [DONE],
      'POST callbacks': [DONE],
    });
    expect(await turnOn(mock, ['contact', 'invoice'])).toMatchObject({
      ok: true,
    });
    expect(sentBy(mock).slice(2)).toEqual([
      ['PUT', '/3', { callback: { resend: true } }],
      ['POST', '', { callback: { event: 'invoice', uri: ADDRESS } }],
    ]);
  });

  it('stops at the first that FreshBooks refuses', async () => {
    const mock = mockBooks({
      'GET callbacks': [pageOf('callbacks', [], 0)],
      'POST callbacks': [REFUSED],
    });
    expect(await turnOn(mock, ['contact'])).toMatchObject({
      error: { code: 'rejected' },
    });
    expect(mock.sent).toHaveLength(2);
    const down = mockBooks({ 'GET callbacks': [reply({}, 503)] });
    expect(await turnOn(down, ['contact'])).toMatchObject({ ok: false });
  });
});

const FORM =
  'name=callback.verify&object_id=2001&account_id=ACCT1&verifier=abcDEF123';

const read = async (body: string) =>
  await readWebhook({
    connector: freshbooks,
    options: SETTINGS,
    secret: [],
    headers: {},
    body,
  });

describe('confirming an address', () => {
  it('sends back the code that came to the address, which is the secret', async () => {
    const asked = await read(FORM);
    expect(asked).toEqual({
      ok: true,
      value: {
        reply: { status: 200, body: '' },
        changes: [],
        confirm: { companyId: 'ACCT1', code: '2001 abcDEF123' },
      },
    });
    const mock = mockBooks({ 'PUT 2001': [DONE] });
    expect(
      await webhookSetup.confirm(callContext(mock.http), '2001 abcDEF123'),
    ).toEqual({ ok: true, value: { secret: 'abcDEF123' } });
    expect(sentBy(mock)).toEqual([
      ['PUT', '/2001', { callback: { verifier: 'abcDEF123' } }],
    ]);
  });

  it.each([
    'name=invoice.create&object_id=2001&account_id=ACCT1&verifier=abc',
    'name=callback.verify&object_id=2001&account_id=ACCT1',
    'name=callback.verify&object_id=..%2F1&account_id=ACCT1&verifier=abc',
    'name=callback.verify&object_id=2001&verifier=abc',
  ])('takes no code from %s', async body => {
    expect(await read(body)).toMatchObject({
      value: { reply: { status: 401 } },
    });
  });

  it.each([
    ['a text that is no code', 'x', undefined],
    ['a wrong code', '2001 abc', REFUSED],
    ['a code of a registration that is gone', '2001 abc', GONE],
  ])('refuses %s', async (_name, code, answer) => {
    const mock = mockBooks(
      answer === undefined ? {} : { 'PUT 2001': [answer] },
    );
    expect(
      await webhookSetup.confirm(callContext(mock.http), code),
    ).toMatchObject({
      error: { code: 'validation_failed', issues: [{ path: 'code' }] },
    });
    expect(mock.sent).toHaveLength(answer === undefined ? 0 : 1);
  });

  it('passes on another fault', async () => {
    const mock = mockBooks({ 'PUT 2001': [reply({}, 403)] });
    expect(
      await webhookSetup.confirm(callContext(mock.http), '2001 abc'),
    ).toMatchObject({ error: { code: 'permission_denied' } });
  });
});

describe('turning webhooks off', () => {
  it('deletes what is registered for the address, and nothing else', async () => {
    const mock = mockBooks({
      'GET callbacks': [
        pageOf('callbacks', [
          at(1, 'client'),
          at(2, 'client', { uri: 'https://other.test' }),
          at(3, 'invoice.create', { verified: false }),
        ]),
      ],
      'DELETE 1': [GONE],
      'DELETE 3': [reply('', 204)],
    });
    expect(
      await webhookSetup.turnOff(callContext(mock.http), ADDRESS),
    ).toMatchObject({ ok: true });
    expect(sentBy(mock).slice(1)).toEqual([
      ['DELETE', '/1', undefined],
      ['DELETE', '/3', undefined],
    ]);
  });

  it('says when it cannot see what is there', async () => {
    const mock = mockBooks({ 'GET callbacks': [reply({}, 403)] });
    expect(
      await webhookSetup.turnOff(callContext(mock.http), ADDRESS),
    ).toMatchObject({ error: { code: 'permission_denied' } });
  });
});
