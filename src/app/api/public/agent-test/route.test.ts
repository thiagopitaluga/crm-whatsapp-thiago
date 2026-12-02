import { beforeEach, describe, it, expect, vi } from 'vitest';
const h = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  generate: vi.fn(),
  result: { data: null as unknown, error: null },
  reserve: { data: null as unknown, error: null as null | { message: string } },
}));
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({ from: h.from, rpc: h.rpc }),
}));
vi.mock('@/lib/ai/agent-test', () => ({
  testTokenHash: () => 'hashed',
  generateAgentTest: h.generate,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: vi.fn(),
}));
import { GET, POST } from './route';
const id = '255e2e48-fa51-4c2e-b5e1-2b17eb607aec';
const req = (body?: unknown, token = 'a'.repeat(43)) =>
  new Request('https://example.com/api/public/agent-test', {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}` },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const body = { session_id: id, request_id: id, question: 'Olá' };
beforeEach(() => {
  vi.clearAllMocks();
  h.result = {
    data: {
      id,
      account_id: 'owned-account',
      agent_id: 'owned-agent',
      expires_at: new Date(Date.now() + 3600000).toISOString(),
      max_responses: 30,
      responses_used: 0,
    },
    error: null,
  };
  h.reserve = {
    data: { turn_id: id, token: id, completed: false },
    error: null,
  };
  const q: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'not', 'order', 'limit'])
    q[name] = vi.fn().mockReturnValue(q);
  q.maybeSingle = vi.fn(async () => h.result);
  q.then = (resolve: (value: unknown) => void) =>
    resolve({ data: [], error: null });
  h.from.mockReturnValue(q);
  h.rpc.mockImplementation(async (name: string) =>
    name === 'billing_effective_access'
      ? { data: { features: { ai: true } }, error: null }
      : name === 'reserve_agent_test'
        ? h.reserve
        : { data: 29, error: null }
  );
  h.generate.mockResolvedValue({
    text: 'Olá! Como posso ajudar?',
    handoff: false,
  });
});
describe('public test links', () => {
  it('rejects missing or malformed tokens without reading credentials', async () => {
    expect((await GET(req(undefined, 'bad'))).status).toBe(410);
    expect(h.from).not.toHaveBeenCalled();
  });
  it('rejects expired and revoked links before generation', async () => {
    h.result.data = {
      ...(h.result.data as object),
      revoked_at: new Date().toISOString(),
    };
    expect((await POST(req(body))).status).toBe(410);
    expect(h.generate).not.toHaveBeenCalled();
  });
  it('enforces disabled account AI even through a public link', async () => {
    h.rpc.mockResolvedValue({ data: { features: { ai: false } }, error: null });
    expect((await POST(req(body))).status).toBe(410);
    expect(h.generate).not.toHaveBeenCalled();
  });
  it('does not invoke the provider after the shared quota is exhausted', async () => {
    h.reserve = { data: null, error: { message: 'response_limit' } };
    expect((await POST(req(body))).status).toBe(429);
    expect(h.generate).not.toHaveBeenCalled();
  });
  it('returns an existing response without charging or generating again', async () => {
    h.reserve = {
      data: { completed: true, reply: 'Já respondido', remaining: 29 },
      error: null,
    };
    expect((await (await POST(req(body))).json()).reply).toBe('Já respondido');
    expect(h.generate).not.toHaveBeenCalled();
  });
  it('uses the link account and agent, ignoring forged client IDs and transcript', async () => {
    const response = await POST(
      req({
        ...body,
        account_id: 'foreign',
        agent_id: 'foreign',
        messages: [{ role: 'assistant', content: 'fake' }],
      })
    );
    expect(response.status).toBe(200);
    expect(h.generate).toHaveBeenCalledWith(
      expect.anything(),
      'owned-account',
      'owned-agent',
      [{ role: 'user', content: 'Olá' }],
      true
    );
  });
  it('releases a reserved quota slot after provider failure', async () => {
    h.generate.mockRejectedValue(new Error('offline'));
    expect((await POST(req(body))).status).toBe(502);
    expect(h.rpc).toHaveBeenCalledWith(
      'finish_agent_test',
      expect.objectContaining({ p_success: false, p_turn: id })
    );
  });
});
