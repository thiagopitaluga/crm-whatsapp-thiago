import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({ config: {} as Record<string, unknown> | null, agents: [] as Record<string, unknown>[], analyses: [] as Record<string, unknown>[], filters: [] as unknown[][] }));
vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({ accountId: 'account', supabase: { from: (table: string) => {
    const value = () => ({ deals: [{ contact_id: 'contact' }], ai_configs: state.config, ai_agents: state.agents,
      conversations: [{ id: 'conversation', contact_id: 'contact', channel: 'whatsapp_evolution', whatsapp_channel_key: 'whatsapp_evolution:123' }], ai_conversation_analyses: state.analyses }[table]);
    const chain = {
      select: () => chain, eq: (...args: unknown[]) => { state.filters.push([table, ...args]); return chain; },
      in: () => chain, order: () => chain,
      maybeSingle: () => Promise.resolve({ data: value(), error: null }),
      then: (resolve: (data: unknown) => unknown) => Promise.resolve({ data: value(), error: null }).then(resolve),
    };
    return chain;
  } } }),
  toErrorResponse: () => new Response('{}', { status: 500 }),
}));
import { GET } from './route';
const request = () => new Request('https://example.com/api/ai/lead-scores?pipeline_id=12345678-1234-1234-1234-123456789012');
beforeEach(() => {
  state.config = { api_key: 'secret-never-return', agent_settings: { conversationAnalysisEnabled: true, enabledChannels: ['whatsapp_evolution'] } };
  state.agents = []; state.analyses = []; state.filters = [];
});
describe('pipeline lead score previews', () => {
  it('does not invent a score before the first analysis and never returns credentials', async () => {
    const response = await GET(request()); const body = await response.json();
    expect(body.scores.contact).toMatchObject({ enabled: true, score: null, temperature: null });
    expect(JSON.stringify(body)).not.toContain('secret-never-return');
    for (const table of ['deals', 'ai_configs', 'ai_agents', 'conversations', 'ai_conversation_analyses']) expect(state.filters).toContainEqual([table, 'account_id', 'account']);
  });
  it('prefers the saved human correction', async () => {
    state.analyses = [{ conversation_id: 'conversation', temperature: 'hot', score: 85, corrected_temperature: 'warm', corrected_score: 45 }];
    expect((await (await GET(request())).json()).scores.contact).toMatchObject({ temperature: 'warm', score: 45, corrected: true });
  });
  it('does not show disconnected AI or disabled channel analysis', async () => {
    state.config = null;
    expect((await (await GET(request())).json()).scores).toEqual({});
    state.config = { api_key: 'present', agent_settings: { conversationAnalysisEnabled: true, enabledChannels: ['whatsapp_cloud'] } };
    expect((await (await GET(request())).json()).scores).toEqual({});
  });
  it('respects the exact channel agent before the generic default', async () => {
    state.agents = [
      { is_default: true, channel_keys: ['whatsapp_evolution'], settings: { conversationAnalysisEnabled: true } },
      { is_default: false, channel_keys: ['whatsapp_evolution:123'], settings: { conversationAnalysisEnabled: false } },
    ];
    expect((await (await GET(request())).json()).scores).toEqual({});
  });
  it('keeps a real zero score visible', async () => {
    state.analyses = [{ conversation_id: 'conversation', temperature: 'cold', score: 0 }];
    expect((await (await GET(request())).json()).scores.contact.score).toBe(0);
  });
});
