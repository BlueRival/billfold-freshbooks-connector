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
        'contact',
        'item',
        'tax_rate',
        'invoice',
        'credit_note',
        'payment',
        'bill',
        'bill_payment',
        'journal_entry',
        'ledger_line',
      ],
    ],
    [
      ['user:taxes:read', 'user:reports:read'],
      ['account', 'tax_rate', 'ledger_line'],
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
    const reports = found.ok ? found.value.capabilities.reports : {};
    expect('trial_balance' in reports).toBe(types.includes('ledger_line'));
    expect('aged_receivables' in reports).toBe(types.includes('invoice'));
  });

  it.each([
    [['user:billable_items:read'], false],
    [['user:billable_items:read', 'user:billable_items:write'], true],
  ])('with the scopes %j an item can be made: %s', async (scopes, can) => {
    const ctx = callContext(mockHttp([]).http);
    const found = await inspect(adapterOf(), {
      ...ctx,
      credentials: { ...ctx.credentials, scopes },
    });
    const operations = found.ok
      ? found.value.capabilities.objects.item?.operations
      : [];
    expect(operations?.includes('create')).toBe(can);
    expect(operations?.includes('list')).toBe(true);
  });
});
