import { RemoteId, TaxRateCreate, TaxRateUpdate } from '@billfold/server';
import { describe, expect, it } from 'vitest';
import { taxRates } from '../../src/2023-09-25/tax';
import { callContext, mockHttp, reply } from '../mock';

const ID = RemoteId.parse('21');
const fault = (errno: number, status = 422) =>
  reply({ response: { errors: [{ errno, field: 'name' }] } }, status);

describe('a write of a tax rate', () => {
  it('sends only the percentage when only that changes', async () => {
    const { http, sent } = mockHttp([
      reply({
        response: { result: { tax: { id: 21, name: 'A', amount: '3' } } },
      }),
    ]);
    const changes = TaxRateUpdate.parse({ ratePercent: '3' });
    const changed = await taxRates.update?.(callContext(http), ID, changes, {});
    expect(changed).toMatchObject({ value: { ratePercent: '3' } });
    expect(sent[0]?.body).toEqual({
      kind: 'json',
      value: { tax: { amount: '3' } },
    });
  });

  it('refuses more decimals than FreshBooks keeps, before anything is sent', async () => {
    const { http, sent } = mockHttp([]);
    const rate = { name: 'A', ratePercent: '3.12345' };
    const issues = [{ path: 'ratePercent' }];
    const refusal = { error: { code: 'unsupported', issues } };
    expect(
      await taxRates.create?.(callContext(http), TaxRateCreate.parse(rate)),
    ).toMatchObject(refusal);
    expect(
      await taxRates.update?.(
        callContext(http),
        ID,
        TaxRateUpdate.parse(rate),
        {},
      ),
    ).toMatchObject(refusal);
    expect(sent).toEqual([]);
  });
});

describe('the delete of a tax rate', () => {
  it.each([
    ['one that is gone', '21', [fault(1012, 404)]],
    ['an id that is no number', 'x', []],
  ])('does not find %s', async (_, id, replies) => {
    const { http } = mockHttp(replies);
    expect(
      await taxRates.delete?.(callContext(http), RemoteId.parse(id), {}),
    ).toMatchObject({ error: { code: 'not_found' } });
  });
});
