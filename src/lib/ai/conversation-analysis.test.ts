import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiConfig } from './types';
import { DEFAULT_AI_AGENT_SETTINGS } from './agent-settings';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  generate: vi.fn(),
  context: vi.fn(),
  triggers: vi.fn(),
  usage: vi.fn(),
}));
vi.mock('./config', () => ({ loadAiConfig: mocks.load }));
vi.mock('./generate', () => ({ generateReply: mocks.generate }));
vi.mock('./context', () => ({ buildConversationContext: mocks.context }));
vi.mock('./agent-triggers', () => ({ runAiAgentTriggers: mocks.triggers }));
vi.mock('./usage', () => ({ logAiUsage: mocks.usage }));
import {
  analyzeConversation,
  processConversationAnalysisJobs,
} from './conversation-analysis';
import { __resetRateLimitForTests } from '@/lib/rate-limit';

const config = (): AiConfig => ({
  provider: 'openai',
  model: 'gpt-test',
  apiKey: 'test',
  systemPrompt: null,
  isActive: false,
  autoReplyEnabled: false,
  autoReplyMaxPerConversation: 3,
  handoffAgentId: null,
  embeddingsApiKey: null,
  agentId: 'agent',
  agentSettings: {
    ...DEFAULT_AI_AGENT_SETTINGS,
    conversationAnalysisEnabled: true,
    crmActionsEnabled: true,
  },
});
const output = {
  temperature: 'hot',
  quality: 'high',
  summary: 'Pediu uma visita.',
  reasoning: 'Intenção explícita.',
  next_step: 'Confirmar horário.',
  score: 80,
  signals: [],
};

function database({
  assigned = false,
  fresh = true,
  saved = true,
  claimed = true,
  batchProcessing = false,
  cached = false,
} = {}) {
  const updates: unknown[] = [];
  const rpc = vi.fn().mockResolvedValue({ data: saved, error: null });
  const from = (table: string) => {
    let mutation: Record<string, unknown> | null = null;
    const data = () => {
      if (table === 'conversations')
        return {
          id: 'conversation',
          contact_id: 'contact',
          user_id: 'user',
          channel: 'whatsapp_evolution',
          assigned_agent_id: assigned ? 'human' : null,
          ai_autoreply_disabled: false,
        };
      if (table === 'messages') return { id: fresh ? 'message' : 'newer' };
      if (table === 'contacts') return { temperature: 'warm' };
      if (table === 'deals') return [{ id: 'deal', temperature: 'cold' }];
      if (table === 'ai_conversation_analyses')
        return { ...output, source_message_id:cached?'message':undefined, analyzed_at: new Date().toISOString() };
      if (table === 'ai_pipeline_analysis_items') return batchProcessing?{deal_id:'deal'}:null;
      if (table === 'ai_conversation_analysis_jobs')
        return mutation
          ? claimed
            ? { conversation_id: 'conversation' }
            : null
          : [
              {
                conversation_id: 'conversation',
                account_id: 'account',
                source_message_id: 'message',
              },
            ];
      return null;
    };
    const chain = {
      select: () => chain,
      eq: () => chain,
      lte: () => chain,
      gt: () => chain,
      order: () => chain,
      limit: () => chain,
      update: (value: Record<string, unknown>) => {
        mutation = value;
        updates.push(value);
        return chain;
      },
      maybeSingle: () => Promise.resolve({ data: data(), error: null }),
      single: () => Promise.resolve({ data: data(), error: null }),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: data(), error: null }).then(resolve),
    };
    return chain;
  };
  return { db: { from, rpc } as unknown as SupabaseClient, rpc, updates };
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitForTests();
  mocks.load.mockResolvedValue(config());
  mocks.context.mockResolvedValue([
    { role: 'assistant', content: 'Podemos agendar uma visita.' },
    { role: 'user', content: 'Quero visitar amanhã.' },
  ]);
  mocks.generate.mockResolvedValue({
    text: JSON.stringify(output),
    usage: null,
  });
});

describe('CRM conversation analysis', () => {
  it('defers a live job while the batch worker owns the conversation', async () => {
    const {db,updates}=database({batchProcessing:true});
    expect((await processConversationAnalysisJobs(db)).skipped).toBe(1);
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(updates).toContainEqual(expect.objectContaining({status:'pending'}));
  });
  it('reuses a current batch analysis without charging for another generation', async () => {
    const {db}=database({cached:true});
    expect((await processConversationAnalysisJobs(db)).processed).toBe(1);
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('only saves customer quotes actually present in the conversation', async () => {
    const { db, rpc } = database();
    mocks.generate.mockResolvedValue({ text: JSON.stringify({ ...output, signals: ['Quero visitar amanhã.', 'Já paguei o imóvel.'] }), usage: null });
    await analyzeConversation(db, 'account', 'conversation', config());
    expect(rpc).toHaveBeenCalledWith('save_ai_lead_score', expect.objectContaining({ p_score: 80, p_signals: ['Quero visitar amanhã.'] }));
  });
  it('analyzes assigned conversations without enabling replies or executing actions', async () => {
    const { db, rpc } = database({ assigned: true });
    const counts = await processConversationAnalysisJobs(db);
    expect(counts.processed).toBe(1);
    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.triggers).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      'save_ai_lead_score',
      expect.objectContaining({
        p_expected_contact_temperature: 'warm',
        p_expected_deals: [{ id: 'deal', temperature: 'cold' }],
      })
    );
  });
  it('dispatches only internal actions for an eligible unassigned conversation', async () => {
    const { db } = database();
    await processConversationAnalysisJobs(db);
    expect(mocks.triggers).toHaveBeenCalledWith(
      expect.objectContaining({ crmOnly: true, sourceMessageId: 'message' })
    );
  });
  it('does not process an already claimed job twice', async () => {
    const { db } = database({ claimed: false });
    await processConversationAnalysisJobs(db);
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.triggers).not.toHaveBeenCalled();
  });
  it('skips stale jobs before spending provider tokens', async () => {
    const { db } = database({ fresh: false });
    expect((await processConversationAnalysisJobs(db)).skipped).toBe(1);
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('rejects analysis on channels outside the agent configuration', async () => {
    const { db } = database();
    const cfg = config();
    cfg.agentSettings.enabledChannels = ['whatsapp_cloud'];
    await expect(
      analyzeConversation(db, 'account', 'conversation', cfg)
    ).rejects.toThrow('canal');
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it('does not apply stale model output or execute actions after a new message arrives', async () => {
    const { db, updates } = database({ saved: false });
    expect((await processConversationAnalysisJobs(db)).failed).toBe(1);
    expect(mocks.triggers).not.toHaveBeenCalled();
    expect(updates).toContainEqual(
      expect.objectContaining({ status: 'failed' })
    );
  });
  it('marks invalid provider output as failed without changing temperatures', async () => {
    const { db, rpc } = database();
    mocks.generate.mockResolvedValue({
      text: '{"temperature":"invalid"}',
      usage: null,
    });
    expect((await processConversationAnalysisJobs(db)).failed).toBe(1);
    expect(rpc).not.toHaveBeenCalled();
  });
});
