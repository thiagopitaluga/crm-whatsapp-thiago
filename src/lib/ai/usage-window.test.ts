import { describe, expect, it } from 'vitest';
import { usageDayKey, usageWindow } from './usage-window';
describe('AI billing day boundaries', () => {
  it('uses the selected timezone instead of the VPS timezone', () => {
    const window = usageWindow(
      1,
      'America/Sao_Paulo',
      new Date('2026-12-02T02:00:00Z')
    );
    expect(window.keys).toEqual(['2026-12-01']);
    expect(window.since.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    expect(usageDayKey('2026-12-02T02:00:00Z', 'America/Sao_Paulo')).toBe(
      '2026-12-01'
    );
  });
  it('keeps midnight correct across daylight-saving transitions', () => {
    expect(
      usageWindow(
        1,
        'America/New_York',
        new Date('2026-03-08T16:00:00Z')
      ).since.toISOString()
    ).toBe('2026-03-08T05:00:00.000Z');
    expect(
      usageWindow(
        1,
        'America/New_York',
        new Date('2026-03-09T16:00:00Z')
      ).since.toISOString()
    ).toBe('2026-03-09T04:00:00.000Z');
  });
  it('includes quiet days and rejects invalid timezone names', () => {
    expect(
      usageWindow(7, 'UTC', new Date('2026-12-02T12:00:00Z')).keys
    ).toHaveLength(7);
    expect(() => usageWindow(1, 'invalid')).toThrow();
  });
});
