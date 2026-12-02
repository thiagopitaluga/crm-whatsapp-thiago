import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  db: {} as unknown,
  found: true,
  paused: false,
  key: true,
  admin: true,
  rpc: vi.fn(),
  filters: [] as unknown[],
}));
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({ supabase: h.db, accountId: 'account' }),
  requireRole: async (role: string) => {
    if (role !== 'admin' || !h.admin) throw Error('forbidden');
    return { supabase: h.db, accountId: 'account', userId: 'user' };
  },
  toErrorResponse: () => new Response('{}', { status: 403 }),
}));
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({ rpc: h.rpc }),
}));
import { GET, POST } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';
const context = { params: Promise.resolve({ pipelineId: 'pipeline' }) };
beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitForTests();
  h.found = true;
  h.paused = false;
  h.key = true;
  h.admin = true;
  h.filters = [];
  h.rpc.mockResolvedValue({ error: null });
  h.db = {
    rpc: async () => ({
      data: {
        enabled: false,
        total: 3,
        analyzed: 1,
        pending: 2,
        processing: 0,
        skipped: 0,
        failed: 0,
      },
      error: null,
    }),
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: (...args: unknown[]) => {
          h.filters.push(args);
          return q;
        },
        maybeSingle: async () => ({
          data:
            table === 'pipelines'
              ? h.found
                ? { id: 'pipeline' }
                : null
              : {
                  api_key: h.key ? 'encrypted' : null,
                  automation_paused: h.paused,
                },
          error: null,
        }),
      };
      return q;
    },
  };
});
const post = (body: unknown) =>
  POST(
    new Request('https://example.com', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    context
  );
describe('pipeline AI controls', () => {
  it('shows durable progress scoped to the current account', async () => {
    const response = await GET(new Request('https://example.com'), context);
    expect(response.status).toBe(200);
    expect((await response.json()).total).toBe(3);
    expect(h.filters).toContainEqual(['account_id', 'account']);
  });
  it('starts only an owned pipeline after admin and configuration checks', async () => {
    expect((await post({ enabled: true, account_id: 'other' })).status).toBe(
      200
    );
    expect(h.rpc).toHaveBeenCalledWith('set_pipeline_ai_analysis', {
      p_account_id: 'account',
      p_pipeline_id: 'pipeline',
      p_enabled: true,
      p_user_id: 'user',
    });
  });
  it('does not grant cross-account or non-admin write access', async () => {
    h.found = false;
    expect((await post({ enabled: true })).status).toBe(404);
    h.admin = false;
    expect((await post({ enabled: true })).status).toBe(403);
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('respects the global pause and requires a saved key', async () => {
    h.paused = true;
    expect((await post({ enabled: true })).status).toBe(409);
    h.paused = false;
    h.key = false;
    expect((await post({ enabled: true })).status).toBe(400);
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('allows pausing even after credentials are removed', async () => {
    h.key = false;
    expect((await post({ enabled: false })).status).toBe(200);
  });
});
