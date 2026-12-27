// Loads the test data into a FreshBooks test account, and checks that a second run makes nothing. It
// makes hundreds of records, and FreshBooks deletes no journal entry, so it runs only when
// FRESHBOOKS_LOAD_DATA is "yes". CONTRIBUTING.md lists the variables.

import { expect, test } from 'vitest';
import { loadData } from './data/load';
import { Env, open } from './open';

test.runIf(process.env['FRESHBOOKS_LOAD_DATA'] === 'yes')(
  'a second run finds every record of the first',
  async () => {
    const books = await open(Env.parse(process.env));
    await loadData(books);
    const again = await loadData(books);
    expect(Object.values(again).every(count => count === 0)).toBe(true);
  },
);
