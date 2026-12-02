import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  eq: vi.fn(),
  remove: vi.fn(),
  read: {
    data: {
      status: 'done',
      result: { text: 'Olá', prompt_tokens: 20, completion_tokens: 3 },
    },
    error: null,
  } as { data: unknown; error: unknown },
}));
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({ rpc: h.rpc, from: h.from }),
}));
import { generateLocalReply } from './local-bridge';
const args = {
  connection: {
    accountId: 'account',
    id: 'connection',
    model: 'qwen3:1.7b',
    fallbackEnabled: false,
  },
  systemPrompt: 'Atenda o cliente',
  messages: [{ role: 'user' as const, content: 'Olá' }],
  maxTokens: 500,
  creativity: 0.2,
};
beforeEach(() => {
  vi.clearAllMocks();
  h.rpc.mockResolvedValue({ data: 'job', error: null });
  h.read = {
    data: {
      status: 'done',
      result: { text: 'Olá', prompt_tokens: 20, completion_tokens: 3 },
    },
    error: null,
  };
  const query: Record<string, unknown> = {
    select: () => query,
    delete: h.remove.mockImplementation(() => query),
    eq: h.eq.mockImplementation(() => query),
    maybeSingle: async () => h.read,
    then: (resolve: (v: unknown) => void) => resolve({ error: null }),
  };
  h.from.mockReturnValue(query);
});
describe('private local inference broker', () => {
  it('routes only through an account-owned job and logs local model usage', async () => {
    const result = await generateLocalReply(args);
    expect(result.usage).toMatchObject({
      provider: 'ollama',
      model: 'qwen3:1.7b',
      totalTokens: 23,
    });
    expect(h.rpc).toHaveBeenCalledWith(
      'enqueue_local_ai',
      expect.objectContaining({
        p_account: 'account',
        p_connection: 'connection',
      })
    );
    expect(h.eq).toHaveBeenCalledWith('account_id', 'account');
    expect(h.eq).toHaveBeenCalledWith('connection_id', 'connection');
    expect(h.remove).toHaveBeenCalledOnce();
  });
  it('rejects large input without silently truncating history or submitting it', async () => {
    await expect(
      generateLocalReply({ ...args, systemPrompt: 'x'.repeat(18001) })
    ).rejects.toMatchObject({ code: 'local_context_limit' });
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it('does not reveal database details when the connector is offline', async () => {
    h.rpc.mockResolvedValue({
      data: null,
      error: { message: 'local_offline sensitive internal payload' },
    });
    await expect(generateLocalReply(args)).rejects.toMatchObject({
      code: 'local_offline',
    });
    await expect(generateLocalReply(args)).rejects.not.toThrow('sensitive');
  });
  it('removes transport snippets on a generation failure', async () => {
    h.read = { data: { status: 'failed' }, error: null };
    await expect(generateLocalReply(args)).rejects.toMatchObject({
      code: 'local_generation',
    });
    expect(h.remove).toHaveBeenCalledOnce();
  });
});
