import { describe, it, expect } from 'vitest';
import { testLinkLimits, testTokenHash } from './agent-test';
describe('external agent test limits', () => {
  it('defaults to 24 hours and 30 responses', () =>
    expect(testLinkLimits({})).toEqual({ hours: 24, responses: 30 }));
  it.each([
    { hours: 0 },
    { hours: 169 },
    { hours: 1.5 },
    { responses: 0 },
    { responses: 501 },
    { responses: '30' },
  ])('rejects invalid lifetime/budget %j', (value) =>
    expect(testLinkLimits(value)).toBeNull()
  );
  it('stores a one-way token fingerprint', () => {
    expect(testTokenHash('secret')).toHaveLength(64);
    expect(testTokenHash('secret')).not.toContain('secret');
    expect(testTokenHash('secret')).not.toBe(testTokenHash('other'));
  });
});
