import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  auth: vi.fn(),
  generate: vi.fn(),
  eq: vi.fn(),
  updates: [] as unknown[],
  inserts: [] as Record<string, unknown>[],
  config: { id: 'config', api_key: 'encrypted-secret', local_enabled: false },
  found: true,
}));
function database() {
  return {
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: h.eq.mockImplementation(() => q),
        is: () => q,
        order: () => q,
        update: (v: unknown) => {
          h.updates.push(v);
          return q;
        },
        delete: () => q,
        insert: (v: Record<string, unknown>) => {
          h.inserts.push(v);
          return q;
        },
        maybeSingle: async () => ({
          data:
            table === 'ai_configs'
              ? h.config
              : h.found
                ? {
                    id: '0a140278-439a-45db-bf1b-1f8f82a3e8d5',
                    models: [{ name: 'qwen3:1.7b' }],
                  }
                : null,
          error: null,
        }),
        single: async () => ({
          data: { id: '0a140278-439a-45db-bf1b-1f8f82a3e8d5', label: 'PC' },
          error: null,
        }),
        then: (resolve: (v: unknown) => void) =>
          resolve({ data: [], count: 0, error: null }),
      };
      return q;
    },
  };
}
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.auth,
  toErrorResponse: (e: { status?: number }) =>
    Response.json({ error: 'Denied' }, { status: e.status ?? 500 }),
}));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => database() }));
vi.mock('@/lib/ai/local-bridge', () => ({ generateLocalReply: h.generate }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response('', { status: 429 }),
}));
import { GET, POST, PATCH } from './route';
const request = (body: unknown) =>
  new Request('https://example.com', {
    method: 'POST',
    body: JSON.stringify(body),
  });
const connection = '0a140278-439a-45db-bf1b-1f8f82a3e8d5';
beforeEach(() => {
  vi.clearAllMocks();
  h.updates = [];
  h.inserts = [];
  h.found = true;
  h.generate.mockResolvedValue({ text: 'OK' });
  h.auth.mockResolvedValue({
    accountId: 'own-account',
    userId: 'user',
    supabase: database(),
  });
});
describe('local AI administrator settings', () => {
  it('requires admin access for configuration and connector creation', async () => {
    h.auth.mockRejectedValue({ status: 403 });
    expect((await GET()).status).toBe(403);
    expect((await POST(request({ label: 'PC' }))).status).toBe(403);
    expect((await PATCH(request({ action: 'disable' }))).status).toBe(403);
    expect(h.inserts).toHaveLength(0);
  });
  it('returns only safe cloud credential flags', async () => {
    const data = await (await GET()).json();
    expect(data.has_cloud_key).toBe(true);
    expect(JSON.stringify(data)).not.toContain('encrypted-secret');
  });
  it('stores only a token hash and creates an account-scoped installer', async () => {
    const response = await POST(request({ label: 'Meu PC' }));
    expect(response.status).toBe(201);
    const data = await response.json();
    expect(h.inserts[0]).toMatchObject({
      account_id: 'own-account',
      label: 'Meu PC',
    });
    expect(h.inserts[0].token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.inserts[0]).not.toHaveProperty('token');
    expect(data.installer).toContain('ConvertFrom-SecureString');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
  it('cannot test or enable another account computer', async () => {
    h.found = false;
    expect(
      (
        await PATCH(
          request({
            action: 'enable',
            connection_id: connection,
            model: 'qwen3:1.7b',
          })
        )
      ).status
    ).toBe(404);
    expect(h.eq).toHaveBeenCalledWith('account_id', 'own-account');
    expect(h.generate).not.toHaveBeenCalled();
  });
  it('tests local generation with no cloud fallback before changing the engine', async () => {
    const response = await PATCH(
      request({
        action: 'enable',
        connection_id: connection,
        model: 'qwen3:1.7b',
        fallback_enabled: true,
        crm_enabled: false,
      })
    );
    expect(response.status).toBe(200);
    expect(h.generate).toHaveBeenCalledWith(
      expect.objectContaining({
        connection: {
          accountId: 'own-account',
          id: connection,
          model: 'qwen3:1.7b',
          fallbackEnabled: false,
        },
      })
    );
    expect(h.updates).toEqual([
      {
        local_enabled: true,
        local_connection_id: connection,
        local_model: 'qwen3:1.7b',
        local_fallback_enabled: true,
        local_crm_enabled: false,
      },
    ]);
  });
  it('does not change the engine when the local test fails', async () => {
    h.generate.mockRejectedValue(new Error('offline'));
    expect(
      (
        await PATCH(
          request({
            action: 'enable',
            connection_id: connection,
            model: 'qwen3:1.7b',
          })
        )
      ).status
    ).toBe(500);
    expect(h.updates).toHaveLength(0);
  });
});
