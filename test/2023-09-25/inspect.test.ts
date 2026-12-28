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
        'bank_transaction',
      ],
    ],
    [
      ['user:taxes:read', 'user:reports:read'],
      ['account', 'tax_rate', 'ledger_line'],
    ],
    [['user:clients:read'], []],
    [
      ['clients', 'bill_vendors', 'bills', 'taxes', 'reports'].map(
        area => `user:${area}:read`,
      ),
      ['account', 'contact', 'tax_rate', 'bill', 'ledger_line'],
    ],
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
    expect(reports.trial_balance?.basis.includes('cash') ?? false).toBe(
      types.includes('invoice'),
    );
    expect('aged_receivables' in reports).toBe(types.includes('invoice'));
    expect('aged_payables' in reports).toBe(types.includes('bill_payment'));
  });

  it.each([
    ['item', ['billable_items'], ['billable_items']],
    ['invoice', ['invoices', 'taxes'], ['invoices']],
    ['bill', ['bills', 'taxes', 'reports'], ['bills']],
    ['journal_entry', ['journal_entries'], ['journal_entries']],
    [
      'bank_transaction',
      ['expenses', 'other_income', 'reports', 'bill_vendors', 'taxes'],
      ['expenses', 'other_income'],
    ],
    [
      'payment',
      ['clients', 'credit_notes', 'payments', 'taxes'],
      ['payments', 'credit_notes'],
    ],
  ] as const)(
    'lets a connection make %s only with every scope to write it',
    async (type, reads, writes) => {
      const operationsWith = async (written: readonly string[]) => {
        const ctx = callContext(mockHttp([]).http);
        const scopes = [
          ...reads.map(area => `user:${area}:read`),
          ...written.map(area => `user:${area}:write`),
        ];
        const found = await inspect(adapterOf(), {
          ...ctx,
          credentials: { ...ctx.credentials, scopes },
        });
        return found.ok
          ? found.value.capabilities.objects[type]?.operations
          : undefined;
      };
      expect(await operationsWith(writes)).toContain('create');
      const without = await operationsWith(writes.slice(1));
      expect(without).toContain('list');
      expect(without).not.toContain('create');
    },
  );
});
