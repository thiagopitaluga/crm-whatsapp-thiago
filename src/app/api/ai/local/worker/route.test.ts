import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
const h = vi.hoisted(() => ({ rpc: vi.fn(), eq: vi.fn(), found: true }));
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => {
    const q = {
      select: () => q,
      eq: h.eq.mockImplementation(() => q),
      is: () => q,
      maybeSingle: async () => ({
        data: h.found ? { id: 'connection', account_id: 'own-account' } : null,
        error: null,
      }),
      update: () => q,
      then: (resolve: (v: unknown) => void) => resolve({ error: null }),
    };
    return { from: () => q, rpc: h.rpc };
  },
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response('', { status: 429 }),
}));
import { POST } from './route';
const token = 'a'.repeat(64),
  id = '0a140278-439a-45db-bf1b-1f8f82a3e8d5';
const request = (body: unknown, key = token) =>
  new Request('https://example.com/api/ai/local/worker', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.clearAllMocks();
  h.found = true;
  h.rpc.mockResolvedValue({ data: null, error: null });
});
describe('outbound PC connector authentication', () => {
  it('rejects malformed credentials before querying the database', async () => {
    expect((await POST(request({ action: 'poll' }, 'bad'))).status).toBe(401);
    expect(h.eq).not.toHaveBeenCalled();
  });
  it('looks up only a token hash and rejects revoked/unknown credentials', async () => {
    h.found = false;
    expect((await POST(request({ action: 'poll', models: [] }))).status).toBe(
      401
    );
    expect(h.eq).toHaveBeenCalledWith(
      'token_hash',
      createHash('sha256').update(token).digest('hex')
    );
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('claims only the authenticated computer and filters model metadata', async () => {
    await POST(
      request({
        action: 'poll',
        connection_id: 'another-account',
        models: [
          { name: 'qwen3:1.7b', private: 'ignore' },
          { name: 'gpt-cloud' },
          { name: '../ shell;cmd' },
        ],
      })
    );
    expect(h.rpc).toHaveBeenCalledWith('claim_local_ai', {
      p_connection: 'connection',
      p_models: [{ name: 'qwen3:1.7b' }],
    });
  });
  it('binds completion to the connection and unpredictable lease', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null });
    expect(
      (
        await POST(
          request({
            action: 'complete',
            id,
            lease_token: id,
            result: {
              text: 'Resposta',
              prompt_tokens: 2,
              completion_tokens: 3,
            },
          })
        )
      ).status
    ).toBe(200);
    expect(h.rpc).toHaveBeenCalledWith('finish_local_ai', {
      p_connection: 'connection',
      p_job: id,
      p_lease: id,
      p_result: { text: 'Resposta', prompt_tokens: 2, completion_tokens: 3 },
      p_error: null,
    });
  });
  it('rejects stale completions and does not echo sensitive error text', async () => {
    h.rpc.mockResolvedValue({ data: false, error: null });
    const response = await POST(
      request({
        action: 'complete',
        id,
        lease_token: id,
        error: 'private transcript',
      })
    );
    expect(response.status).toBe(409);
    expect(JSON.stringify(await response.json())).not.toContain(
      'private transcript'
    );
    expect(h.rpc.mock.calls[0][1].p_error).toBe('local_generation_failed');
  });
});
