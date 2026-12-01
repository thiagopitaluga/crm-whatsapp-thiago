import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  accountId: 'company-a',
  denied: false,
  writes: [] as Record<string, unknown>[],
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => {
    if (state.denied) throw new Error('Forbidden');
    return { accountId: state.accountId, userId: 'colleague' };
  },
  toErrorResponse: () => new Response(null, { status: 403 }),
}));
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const filters: Record<string, unknown> = {};
      let write: Record<string, unknown> | null = null;
      const result = () => ({
        data: filters.account_id === 'company-a' && !filters.user_id
          ? { id: 'automation', user_id: 'creator', account_id: 'company-a', is_active: false }
          : null,
        error: null,
      });
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { filters[key] = value; return query; },
        update: (value: Record<string, unknown>) => { write = value; return query; },
        maybeSingle: async () => result(),
        then: (resolve: (value: unknown) => unknown) => {
          if (write && result().data) state.writes.push(write);
          return Promise.resolve(resolve(result()));
        },
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/automations/steps-tree', () => ({
  loadStepsTree: vi.fn(async () => []),
  replaceSteps: vi.fn(async () => null),
}));
import { GET, PATCH } from './route';
const params = { params: Promise.resolve({ id: 'automation' }) };
const request = () => new Request('https://example.test/api/automations/automation');
const update = () => new Request(request(), {
  method: 'PATCH', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'Updated by colleague' }),
});
beforeEach(() => { state.accountId = 'company-a'; state.denied = false; state.writes = []; });

it('opens an automation created by a colleague in the same company', async () => {
  const response = await GET(request(), params);
  expect(response.status).toBe(200);
  expect((await response.json()).automation.user_id).toBe('creator');
});
it('allows an authorized colleague to edit the company automation', async () => {
  expect((await PATCH(update(), params)).status).toBe(200);
  expect(state.writes).toEqual([{ name: 'Updated by colleague' }]);
});
it('returns 404 for an automation from a different company', async () => {
  state.accountId = 'company-b';
  expect((await GET(request(), params)).status).toBe(404);
  expect((await PATCH(update(), params)).status).toBe(404);
  expect(state.writes).toEqual([]);
});
it('preserves role checks before editing', async () => {
  state.denied = true;
  expect((await PATCH(update(), params)).status).toBe(403);
  expect(state.writes).toEqual([]);
});
