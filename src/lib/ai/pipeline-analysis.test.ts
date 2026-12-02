import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
const h = vi.hoisted(() => ({ config: vi.fn(), analyze: vi.fn() }));
vi.mock('./config', () => ({ loadAiConfig: h.config }));
vi.mock('./conversation-analysis', () => ({
  analyzeConversation: h.analyze,
  analysisChannelAllowed: () => true,
}));
import { processPipelineAnalysis } from './pipeline-analysis';
import { pipelineAnalysisPercentage } from './pipeline-analysis-progress';
function database({
  cached = false,
  enabled = true,
  paused = false,
  attempts = 1,
} = {}) {
  const updates: Record<string, unknown>[] = [];
  let claimed = false;
  const db = {
    rpc: async (name: string) => ({
      data:
        name === 'claim_pipeline_ai_analysis'
          ? !claimed
            ? ((claimed = true),
              {
                pipeline_id: 'pipeline',
                deal_id: 'deal',
                account_id: 'account',
                conversation_id: 'conversation',
                source_message_id: 'source',
                lease_token: 'lease',
                attempts,
              })
            : null
          : null,
      error: null,
    }),
    from: (table: string) => {
      let update: Record<string, unknown> | null = null;
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        limit: () => q,
        update: (value: Record<string, unknown>) => {
          update = value;
          updates.push(value);
          return q;
        },
        maybeSingle: async () => ({
          data:
            table === 'ai_pipeline_analysis_controls'
              ? { enabled }
              : table === 'conversations'
                ? { channel: 'whatsapp_evolution' }
                : table === 'ai_conversation_analyses'
                  ? cached
                    ? { source_message_id: 'source' }
                    : null
                  : table === 'ai_configs'
                    ? { automation_paused: paused }
                    : null,
          error: null,
        }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({
            data: update
              ? null
              : table === 'ai_pipeline_analysis_controls'
                ? [{ pipeline_id: 'pipeline' }]
                : null,
            error: null,
          }).then(resolve),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { db, updates };
}
beforeEach(() => {
  vi.clearAllMocks();
  h.config.mockResolvedValue({
    agentSettings: { conversationAnalysisEnabled: false },
  });
  h.analyze.mockResolvedValue({ score: 55 });
});
describe('pipeline batch analysis', () => {
  it('analyzes only through the read/classify path and finishes the claimed item', async () => {
    const { db, updates } = database();
    expect((await processPipelineAnalysis(db)).processed).toBe(1);
    expect(h.analyze).toHaveBeenCalledWith(
      db,
      'account',
      'conversation',
      expect.objectContaining({
        agentSettings: expect.objectContaining({
          conversationAnalysisEnabled: true,
        }),
      })
    );
    expect(updates).toContainEqual(
      expect.objectContaining({ status: 'done', lease_token: null })
    );
  });
  it('reuses current analyses without another provider call', async () => {
    const { db } = database({ cached: true });
    expect((await processPipelineAnalysis(db)).processed).toBe(1);
    expect(h.analyze).not.toHaveBeenCalled();
  });
  it('keeps paused work pending without calling the provider', async () => {
    const { db, updates } = database({ enabled: false });
    expect((await processPipelineAnalysis(db)).deferred).toBe(1);
    expect(h.analyze).not.toHaveBeenCalled();
    expect(updates).toContainEqual(
      expect.objectContaining({ status: 'pending' })
    );
  });
  it('respects the account-wide pause', async () => {
    h.config.mockResolvedValue(null);
    const { db } = database({ paused: true });
    expect((await processPipelineAnalysis(db)).deferred).toBe(1);
    expect(h.analyze).not.toHaveBeenCalled();
  });
  it('retries temporary failures and distinguishes exhausted failures', async () => {
    h.analyze.mockRejectedValue(Error('temporary'));
    expect((await processPipelineAnalysis(database().db)).deferred).toBe(1);
    expect(
      (await processPipelineAnalysis(database({ attempts: 3 }).db)).failed
    ).toBe(1);
  });
  it('counts verified cards separately from successful analysis', () => {
    expect(
      pipelineAnalysisPercentage({
        enabled: true,
        total: 10,
        analyzed: 4,
        skipped: 2,
        failed: 1,
        pending: 2,
        processing: 1,
      })
    ).toBe(70);
    expect(
      pipelineAnalysisPercentage({
        enabled: false,
        total: 0,
        analyzed: 0,
        skipped: 0,
        failed: 0,
        pending: 0,
        processing: 0,
      })
    ).toBe(0);
  });
});
