import { describe, expect, it } from 'vitest';
import { adapterOf } from '../../src/2023-09-25';
import { inspect } from '../../src/2023-09-25/inspect';
import { callContext, mockHttp } from '../mock';

describe('what a company lets a connection read', () => {
  it.each([
    [
      undefined,
      [
        'account',
        'bill',
        'bill_payment',
        'contact',
        'item',
        'tax_rate',
        'invoice',
        'payment',
      ],
    ],
    [
      ['user:taxes:read', 'user:reports:read'],
      ['account', 'tax_rate'],
    ],
    [['user:clients:read'], []],
    [['user:clients:read', 'user:bill_vendors:read'], ['contact']],
    [['user:bill_payments:read'], []],
    [['user:profile:read'], []],
  ])('with the scopes %j: %j', async (scopes, types) => {
    const ctx = callContext(mockHttp([]).http);
    const found = await inspect(adapterOf(), {
      ...ctx,
      credentials: {
        ...ctx.credentials,
        ...(scopes === undefined ? {} : { scopes }),
      },
    });
    expect(found.ok && Object.keys(found.value.capabilities.objects)).toEqual(
      types,
    );
  });
});
