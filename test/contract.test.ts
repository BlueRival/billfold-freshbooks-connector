import { describe, expect, it } from 'vitest';
import * as freshbooksModule from '../src';
import { runConnectorContract } from '@billfold/server/testkit';
import { BUSINESS, SETTINGS } from './mock';

describe('the FreshBooks connector', () => {
  it('keeps the connector contract', async () => {
    const faults = await runConnectorContract({
      module: freshbooksModule,
      options: SETTINGS,
      fixtures: 'test/fixtures',
      tenantAttributes: { businessUuid: BUSINESS },
    });
    expect(faults).toEqual([]);
  });
});
