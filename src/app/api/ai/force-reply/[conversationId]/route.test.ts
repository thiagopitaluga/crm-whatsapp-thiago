import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AI_AGENT_SETTINGS } from '@/lib/ai/agent-settings';
const h = vi.hoisted(() => ({
  db: {} as unknown,
  conversation: null as Record<string, unknown> | null,
  updates: [] as unknown[],
  claim: vi.fn(),
  finish: vi.fn(),
  config: vi.fn(),
  generate: vi.fn(),
  send: vi.fn(),
  knowledge: vi.fn(),
  context: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: h.db,
    accountId: 'account',
    userId: 'user',
  }),
  toErrorResponse: () => new Response('{}', { status: 500 }),
}));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => h.db }));
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: h.config }));
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: h.context }));
vi.mock('@/lib/ai/knowledge', () => ({ retrieveKnowledge: h.knowledge }));
vi.mock('@/lib/ai/generate', () => ({ generateReply: h.generate }));
vi.mock('@/lib/ai/usage', () => ({ logAiUsage: vi.fn() }));
vi.mock('@/lib/flows/meta-send', () => ({ engineSendText: h.send }));
vi.mock('@/lib/ai/reply-claim', () => ({
  claimPendingAiReply: h.claim,
  finishAiReply: h.finish,
}));
vi.mock('@/lib/ai/conversation-analysis', () => ({
  analysisChannelAllowed: () => true,
}));
import { POST } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';
const invoke = () =>
  POST(
    new Request('https://example.com/api/ai/force-reply/conversation', {
      method: 'POST',
    }),
    { params: Promise.resolve({ conversationId: 'conversation' }) }
  );
beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitForTests();
  h.updates = [];
  h.conversation = {
    id: 'conversation',
    contact_id: 'contact',
    channel: 'whatsapp_evolution',
    status: 'open',
    assigned_agent_id: 'user',
    ai_autoreply_disabled: true,
    ai_control_updated_at: null,
  };
  h.db = {
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: () => chain,
        update: (payload: unknown) => {
          h.updates.push(payload);
          return chain;
        },
        maybeSingle: async () => ({
          data:
            table === 'conversations'
              ? h.conversation
                ? { ...h.conversation }
                : null
              : { id: 'message' },
          error: null,
        }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: null, error: null }).then(resolve),
      };
      return chain;
    },
  };
  h.claim.mockResolvedValue('message');
  h.finish.mockResolvedValue(undefined);
  h.config.mockResolvedValue({
    provider: 'openai',
    model: 'test',
    isActive: false,
    autoReplyEnabled: false,
    apiKey: 'test',
    systemPrompt: '',
    agentSettings: DEFAULT_AI_AGENT_SETTINGS,
  });
  h.context.mockResolvedValue([{ role: 'user', content: 'Quero saber mais.' }]);
  h.knowledge.mockResolvedValue([]);
  h.generate.mockResolvedValue({
    text: 'Como posso ajudar?',
    handoff: false,
    usage: null,
  });
  h.send.mockResolvedValue({ message_id: 'sent' });
});
describe('manually requested AI reply', () => {
  it('sends one reply while preserving manual takeover', async () => {
    const response = await invoke();
    expect(response.status).toBe(200);
    expect((await response.json()).sent).toBe(true);
    expect(h.send).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'account',
        conversationId: 'conversation',
        aiGenerated: true,
      })
    );
    expect(h.updates).toEqual([]);
    expect(h.finish).toHaveBeenCalledWith(
      h.db,
      'conversation',
      'message',
      'sent'
    );
    expect(h.claim).toHaveBeenCalledWith(h.db, 'account', 'conversation', {
      retryHandoff: true,
    });
    expect(h.generate.mock.calls[0][0].systemPrompt).toContain(
      'pergunta breve de esclarecimento'
    );
  });
  it('never sends a duplicate or already answered message', async () => {
    h.claim.mockResolvedValue(null);
    expect((await invoke()).status).toBe(409);
    expect(h.generate).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });
  it('does not send when a human changes control during generation', async () => {
    h.generate.mockImplementationOnce(async () => {
      h.conversation!.ai_control_updated_at = 'new-control';
      return { text: 'Resposta', handoff: false, usage: null };
    });
    expect((await invoke()).status).toBe(409);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.finish).toHaveBeenCalledWith(
      h.db,
      'conversation',
      'message',
      'cancelled'
    );
  });
  it('records a human handoff rather than inventing an answer', async () => {
    h.generate.mockResolvedValue({ text: '', handoff: true, usage: null });
    const payload = await (await invoke()).json();
    expect(payload.sent).toBe(false);
    expect(payload.patch.ai_autoreply_disabled).toBe(true);
    expect(h.send).not.toHaveBeenCalled();
  });
  it('rejects conversations outside the active account before claiming a reply', async () => {
    h.conversation = null;
    expect((await invoke()).status).toBe(404);
    expect(h.claim).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });
  it('rejects closed conversations', async () => {
    h.conversation!.status = 'closed';
    expect((await invoke()).status).toBe(400);
    expect(h.claim).not.toHaveBeenCalled();
  });
});
