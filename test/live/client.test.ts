// Runs the client suite against a FreshBooks test account. The variables it needs are listed in
// CONTRIBUTING.md.

import { expect, test } from 'vitest';
import { runClientSuite } from '@billfold/server/testkit';
import { Env, open } from './open';

test('a FreshBooks test account passes the client suite', async () => {
  const env = Env.parse(process.env);
  expect(await runClientSuite({ open: async () => await open(env) })).toEqual(
    [],
  );
});
