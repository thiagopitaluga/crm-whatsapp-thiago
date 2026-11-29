import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { groupScheduleRows } from './group-schedule-query';

describe('group schedule queries', () => {
  it('paginates every active record independently of the history limit and scopes each query to the account', async () => {
    const scopes: unknown[][] = [];
    const pages: number[][] = [];
    const db = {
      from: vi.fn(() => {
        const query = {
          select: vi.fn(() => query),
          eq: vi.fn((...args) => {
            scopes.push(args);
            return query;
          }),
          not: vi.fn(() => query),
          in: vi.fn(() => query),
          order: vi.fn(() => query),
          limit: vi.fn(async () => ({
            data: [{ id: 'finished' }],
            error: null,
          })),
          range: vi.fn(async (from, to) => {
            pages.push([from, to]);
            return {
              data:
                from === 0
                  ? Array.from({ length: 1000 }, (_, i) => ({
                      id: `queued-${i}`,
                    }))
                  : [{ id: 'queued-1000' }],
              error: null,
            };
          }),
        };
        return query;
      }),
    };
    const result = await groupScheduleRows(
      db as unknown as SupabaseClient,
      'account-a',
      'group_broadcasts',
      'id,status',
      ['scheduled', 'sending']
    );
    expect(result).toHaveLength(1002);
    expect(result.some((row) => row.id === 'queued-1000')).toBe(true);
    expect(pages).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(scopes).toEqual([
      ['account_id', 'account-a'],
      ['account_id', 'account-a'],
      ['account_id', 'account-a'],
    ]);
  });
  it('does not show a successful empty schedule when the database fails', async () => {
    const query = {
      select: () => query,
      eq: () => query,
      not: () => query,
      in: () => query,
      order: () => query,
      limit: () => Promise.resolve({ data: [], error: null }),
      range: () =>
        Promise.resolve({ data: null, error: new Error('Unavailable') }),
    };
    await expect(
      groupScheduleRows(
        { from: () => query } as unknown as SupabaseClient,
        'account-a',
        'whatsapp_group_actions',
        '*',
        ['scheduled', 'running']
      )
    ).rejects.toThrow('Unavailable');
  });
});
