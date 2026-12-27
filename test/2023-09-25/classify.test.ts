import { describe, expect, it } from 'vitest';
import { classify } from '../../src/2023-09-25/classify';

const fault = (errno: number, field?: string): string =>
  JSON.stringify({
    response: { errors: [{ errno, field, message: 'Refused.' }] },
  });

const rejected = (vendorCode: string, reason = 'other') => ({
  kind: 'error',
  code: 'rejected',
  reason,
  vendorCode,
});

describe('what an answer means', () => {
  it.each([
    [200, '', { kind: 'ok' }],
    [401, '', { kind: 'error', code: 'auth_required' }],
    [403, fault(1003), { kind: 'error', code: 'permission_denied' }],
    [404, fault(1012), { kind: 'error', code: 'not_found' }],
    [422, '', rejected('422')],
    [422, fault(1004), rejected('1004')],
    [422, fault(1004, 'email'), { ...rejected('1004'), paths: ['email'] }],
    [422, fault(12002, 'name'), rejected('12002', 'duplicate_name')],
    [422, fault(13002, 'name'), rejected('13002', 'duplicate_name')],
    [
      422,
      fault(1004, 'customerid'),
      { ...rejected('1004'), paths: ['contactId'] },
    ],
    [422, fault(1011), { kind: 'error', code: 'not_found' }],
    [409, '{"code":6}', rejected('409', 'duplicate_number')],
    [400, '{"code":3}', rejected('400')],
    [405, '', { kind: 'error', code: 'internal', vendorCode: '405' }],
    [501, '', { kind: 'error', code: 'internal', vendorCode: '501' }],
    [503, '', { kind: 'retry', reason: 'unavailable' }],
    [
      500,
      '{"code":2,"message":"Could not find ManualJournalEntry uuid"}',
      { kind: 'error', code: 'not_found' },
    ],
  ])('%d %s', (status, bodyText, meaning) => {
    expect(classify({ status, bodyText, headers: {} })).toEqual(meaning);
  });

  it.each([
    [{ 'retry-after': '17' }, 17_000],
    [{ 'retry-after': 'soon' }, undefined],
    [{}, undefined],
  ])('429 with %j waits %s ms', (headers, afterMs) => {
    expect(classify({ status: 429, bodyText: '', headers })).toEqual({
      kind: 'retry',
      reason: 'rate_limited',
      ...(afterMs === undefined ? {} : { afterMs }),
    });
  });
});
