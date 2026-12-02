import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  auth: vi.fn(),
  admin: vi.fn(),
  config: vi.fn(),
  rpc: vi.fn(),
  eq: vi.fn(),
  from: vi.fn(),
  result: { data: null as unknown, error: null },
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.auth,
  toErrorResponse: (e: { status?: number }) =>
    Response.json({ error: 'Forbidden' }, { status: e.status ?? 500 }),
}));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: h.admin }));
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: h.config }));
import { GET, POST, PATCH } from './route';
const agent = '25d8f1fe-95e0-476e-9a0e-bdc40329f2d3';
const id = '255e2e48-fa51-4c2e-b5e1-2b17eb607aec';
const channel = 'whatsapp_evolution:0a140278-439a-45db-bf1b-1f8f82a3e8d5';
const request = (body: unknown) =>
  new Request('https://example.com/api/ai/autotraining', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.clearAllMocks();
  h.result = { data: null, error: null };
  const query: Record<string, unknown> = {};
  for (const key of ['select', 'eq', 'order', 'limit', 'is', 'in', 'update'])
    query[key] = vi.fn().mockReturnValue(query);
  query.eq = h.eq.mockReturnValue(query);
  query.maybeSingle = vi.fn(async () => h.result);
  query.then = (resolve: (v: unknown) => void) => resolve(h.result);
  h.from.mockReturnValue(query);
  h.auth.mockResolvedValue({
    accountId: 'own-account',
    userId: 'user',
    supabase: { from: h.from },
  });
  h.admin.mockReturnValue({ rpc: h.rpc, from: h.from });
  h.rpc.mockResolvedValue({ data: id, error: null });
  h.config.mockResolvedValue({});
});
describe('autotraining API access and limits', () => {
  it('requires administrator access before reading or writing', async () => {
    h.auth.mockRejectedValue({ status: 403 });
    expect(
      (await GET(new Request(`https://example.com?agent_id=${agent}`))).status
    ).toBe(403);
    expect(
      (await POST(request({ agent_id: agent, channel_key: channel }))).status
    ).toBe(403);
    expect((await PATCH(request({ id, action: 'apply' }))).status).toBe(403);
    expect(h.admin).not.toHaveBeenCalled();
  });
  it.each([0, 1001, 1.5, -1])(
    'rejects an invalid limit %s before database/provider work',
    async (limit) => {
      expect(
        (await POST(request({ agent_id: agent, channel_key: channel, limit })))
          .status
      ).toBe(400);
      expect(h.config).not.toHaveBeenCalled();
      expect(h.rpc).not.toHaveBeenCalled();
    }
  );
  it('cannot use a channel absent from this organization', async () => {
    expect(
      (
        await POST(
          request({ agent_id: agent, channel_key: channel, limit: 1000 })
        )
      ).status
    ).toBe(404);
    expect(h.eq).toHaveBeenCalledWith('account_id', 'own-account');
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('snapshots a valid owned channel with the hard cap', async () => {
    h.result = { data: { id: 'owned-channel' }, error: null };
    expect(
      (
        await POST(
          request({ agent_id: agent, channel_key: channel, limit: 1000 })
        )
      ).status
    ).toBe(201);
    expect(h.rpc).toHaveBeenCalledWith('start_ai_autotraining', {
      p_account: 'own-account',
      p_agent: agent,
      p_user: 'user',
      p_channel: channel,
      p_limit: 1000,
    });
  });
  it('does not expose another account job', async () => {
    expect(
      (
        await PATCH(
          request({ id, action: 'apply', settings: { persona: 'x' } })
        )
      ).status
    ).toBe(404);
    expect(h.eq).toHaveBeenCalledWith('account_id', 'own-account');
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('only merges approved descriptive fields, never activation or credentials', async () => {
    h.result = { data: { id, status: 'ready' }, error: null };
    expect(
      (
        await PATCH(
          request({
            id,
            action: 'apply',
            settings: {
              persona: 'Consultora',
              is_active: true,
              apiKey: 'not allowed',
              crmActionsEnabled: true,
            },
          })
        )
      ).status
    ).toBe(200);
    expect(h.rpc).toHaveBeenCalledWith('apply_ai_autotraining', {
      p_account: 'own-account',
      p_job: id,
      p_settings: { persona: 'Consultora' },
    });
  });
  it('returns a conflict instead of overwriting newer agent edits', async () => {
    h.result = { data: { id, status: 'ready' }, error: null };
    h.rpc.mockResolvedValue({
      data: null,
      error: { message: 'agent_changed' },
    });
    expect(
      (
        await PATCH(
          request({ id, action: 'apply', settings: { persona: 'Consultora' } })
        )
      ).status
    ).toBe(409);
  });
});
