import { checkConnector } from '@billfold/server/connector';
import { describe, expect, it } from 'vitest';
import { freshbooks } from '../src';
import { SETTINGS } from './mock';

describe('the options of the FreshBooks connector', () => {
  it('describe the connector without a fault', () => {
    expect(checkConnector(freshbooks, SETTINGS)).toEqual([]);
  });

  it('configure the connector with one adapter', () => {
    const configured = freshbooks.configure(SETTINGS);
    expect(
      configured.ok && configured.value.adapters.map(({ id }) => id),
    ).toEqual(['2023-09-25']);
  });

  it('name each option that is missing or not known', () => {
    const configured = freshbooks.configure({
      clientId: 'client-1',
      extra: 'x',
    });
    expect(configured.ok ? [] : configured.error.issues).toEqual([
      {
        path: 'clientSecret',
        message: 'It is missing, or it is not one of the values allowed.',
      },
      { path: 'extra', message: 'There is no such option.' },
    ]);
  });
});
