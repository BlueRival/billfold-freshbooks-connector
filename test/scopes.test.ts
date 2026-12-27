import { describe, expect, it } from 'vitest';
import { canRead, scopesFor } from '../src/scopes';

describe('the scopes of a sign-in', () => {
  it('ask to read, and to write only when the host writes', () => {
    expect(scopesFor('read')).toContain('user:taxes:read');
    expect(scopesFor('read')).not.toContain(':write');
    expect(scopesFor('read_write').split(' ')).toEqual(
      expect.arrayContaining(['user:taxes:read', 'user:taxes:write']),
    );
  });

  it.each([
    [['user:taxes:read'], true],
    [['user:taxes:write'], false],
    [[], false],
    [undefined, true],
  ])('with the scopes %j, taxes can be read: %s', (scopes, can) => {
    expect(canRead(scopes, 'taxes')).toBe(can);
  });
});
