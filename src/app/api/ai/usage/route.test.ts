import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  db: {} as unknown,
  rows: [] as Record<string, unknown>[],
  filters: [] as unknown[],
  ranges: [] as number[][],
  denied: false,
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async (role: string) => {
    if (role !== 'admin' || h.denied) throw Error('forbidden');
    return { supabase: h.db, accountId: 'account' };
  },
  toErrorResponse: () => new Response('{}', { status: 403 }),
}));
import { GET } from './route';
function row(index = 0, model = 'gpt-5.4-mini') {
  return {
    id: String(index),
    created_at: '2026-12-02T08:00:00Z',
    mode: 'draft',
    provider: 'openai',
    model,
    prompt_tokens: 100,
    completion_tokens: 25,
    total_tokens: 125,
  };
}
beforeEach(() => {
  h.rows = [];
  h.filters = [];
  h.ranges = [];
  h.denied = false;
  h.db = {
    from: () => {
      const q = {
        select: () => q,
        eq: (...args: unknown[]) => {
          h.filters.push(args);
          return q;
        },
        gte: () => q,
        lte: () => q,
        order: () => q,
        range: async (from: number, to: number) => {
          h.ranges.push([from, to]);
          return { data: h.rows.slice(from, to + 1), error: null };
        },
      };
      return q;
    },
  };
});
const invoke = (query = '') =>
  GET(new Request('https://example.com/api/ai/usage' + query));
describe('account usage and cost summary', () => {
  it('reads past the default 1000-row API limit without undercounting', async () => {
    h.rows = Array.from({ length: 1270 }, (_, index) => row(index));
    const data = await (await invoke()).json();
    expect(data.totals.calls).toBe(1270);
    expect(data.cost_estimate.amount).toBeCloseTo(1270 * 0.0001875);
    expect(h.ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(h.filters).toContainEqual(['account_id', 'account']);
  });
  it('reports unknown prices as uncovered instead of free calls', async () => {
    h.rows = [row(1), row(2, 'gpt-transcribe')];
    const data = await (await invoke()).json();
    expect(data.cost_estimate.unpriced_calls).toBe(1);
    expect(
      data.by_model.find(
        (model: { model: string }) => model.model === 'gpt-transcribe'
      ).estimated_cost_usd
    ).toBeNull();
    h.rows = [row(2, 'gpt-transcribe')];
    expect((await (await invoke()).json()).cost_estimate.amount).toBeNull();
  });
  it('marks an oversized reporting window as partial', async () => {
    h.rows = Array.from({ length: 10001 }, (_, index) => row(index));
    const data = await (await invoke()).json();
    expect(data.truncated).toBe(true);
    expect(data.totals.calls).toBe(10000);
  });
  it('keeps empty reporting periods valid', async () => {
    const data = await (await invoke()).json();
    expect(data.totals.calls).toBe(0);
    expect(data.cost_estimate.amount).toBe(0);
  });
  it('rejects unsupported timezones and unauthorized roles', async () => {
    expect((await invoke('?time_zone=invalid')).status).toBe(400);
    h.denied = true;
    expect((await invoke()).status).toBe(403);
  });
});
