import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  db: {} as unknown,
  row: null as Record<string, unknown> | null,
  updates: [] as unknown[],
  filters: [] as unknown[],
  admin: true,
  rpc: vi.fn(),
}));
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({ rpc: h.rpc }),
}));
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({ supabase: h.db, accountId: 'own-account' }),
  requireRole: async (role: string) => {
    if (role !== 'admin' || !h.admin) throw Error('forbidden');
    return { supabase: h.db, accountId: 'own-account', userId: 'user' };
  },
  toErrorResponse: () => new Response('{}', { status: 403 }),
}));
import { GET, PATCH } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';
beforeEach(() => {
  h.row = { api_key: 'encrypted-private', automation_paused: false };
  h.updates = [];
  h.filters = [];
  h.admin = true;
  h.rpc.mockReset();
  h.rpc.mockResolvedValue({
    data: { chat_enabled: true, crm_enabled: false, enabled: true },
    error: null,
  });
  __resetRateLimitForTests();
  h.db = {
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: (...args: unknown[]) => {
          h.filters.push(args);
          return q;
        },
        maybeSingle: async () => ({ data: h.row, error: null }),
        update: (value: unknown) => {
          h.updates.push(value);
          return q;
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({
            data:
              table === 'ai_agents'
                ? [
                    {
                      channel_keys: ['whatsapp_evolution'],
                      is_active: true,
                      auto_reply_enabled: true,
                      auto_reply_max_per_conversation: 3,
                      settings: { inboundEnabled: true },
                    },
                  ]
                : null,
            error: null,
          }).then(resolve),
      };
      return q;
    },
  };
});
const patch = (body: unknown) =>
  PATCH(
    new Request('https://example.com', {
      method: 'PATCH',
      body: JSON.stringify(body),
    })
  );
describe('account-wide AI switch', () => {
  it('returns only safe state without the saved key', async () => {
    const data = await (await GET()).json();
    expect(data).toMatchObject({
      configured: true,
      enabled: true,
    });
    expect(data.channels).toBeInstanceOf(Array);
    expect(data.channels[0].active).toBe(true);
    expect(JSON.stringify(data)).not.toContain('encrypted-private');
  });
  it('reflects the global pause in existing inbox channel indicators', async () => {
    h.row!.automation_paused = true;
    const data = await (await GET()).json();
    expect(data.enabled).toBe(false);
    expect(data.channels[0].active).toBe(false);
    expect(data.channels[0].channel_keys).toEqual(['whatsapp_evolution']);
  });
  it.each([true, false])(
    'changes only the current account pause flag: %s',
    async (enabled) => {
      expect(
        (
          await patch({
            enabled,
            account_id: 'other-account',
            is_active: false,
          })
        ).status
      ).toBe(200);
      expect(h.rpc).toHaveBeenCalledWith('set_account_ai_scope', {
        p_account_id: 'own-account',
        p_scope: 'both',
        p_enabled: enabled,
      });
      expect(h.filters).toContainEqual(['account_id', 'own-account']);
    }
  );
  it('rejects non-admin changes', async () => {
    h.admin = false;
    expect((await patch({ enabled: false })).status).toBe(403);
    expect(h.updates).toHaveLength(0);
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('requires a boolean state', async () => {
    expect((await patch({ enabled: 'false' })).status).toBe(400);
    expect(h.updates).toHaveLength(0);
  });
  it('does not enable an unconfigured account', async () => {
    h.row = null;
    expect((await patch({ enabled: true })).status).toBe(409);
    expect(h.updates).toHaveLength(0);
  });
  it.each(['chat', 'crm'])(
    'updates only the selected scope: %s',
    async (scope) => {
      expect(
        (await patch({ scope, enabled: false, account_id: 'other-account' }))
          .status
      ).toBe(200);
      expect(h.rpc).toHaveBeenCalledWith('set_account_ai_scope', {
        p_account_id: 'own-account',
        p_scope: scope,
        p_enabled: false,
      });
    }
  );
  it('reports chat and CRM independently in the inbox indicators', async () => {
    Object.assign(h.row!, { chat_paused: true, crm_paused: false });
    const data = await (await GET()).json();
    expect(data.chat_enabled).toBe(false);
    expect(data.crm_enabled).toBe(true);
    expect(data.channels[0].active).toBe(false);
  });
  it('rejects an unsupported scope without changing controls', async () => {
    expect((await patch({ scope: 'all-accounts', enabled: true })).status).toBe(
      400
    );
    expect(h.rpc).not.toHaveBeenCalled();
  });
});
