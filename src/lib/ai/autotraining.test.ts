import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseTrainingJson,
  redactTrainingText,
  trainingSettings,
  trainingTranscript,
} from './autotraining-settings';
const h = vi.hoisted(() => ({
  config: vi.fn(),
  generate: vi.fn(),
  usage: vi.fn(),
}));
vi.mock('./config', () => ({ loadAiConfig: h.config }));
vi.mock('./generate', () => ({ generateReply: h.generate }));
vi.mock('./usage', () => ({ logAiUsage: h.usage }));
import { processAutoTraining } from './autotraining';
import type { SupabaseClient } from '@supabase/supabase-js';

function database(job: Record<string, unknown> | null, rows: unknown[] = []) {
  const updates: Record<string, unknown>[] = [];
  const eq = vi.fn();
  const query = {
    update: vi.fn((v: Record<string, unknown>) => {
      updates.push(v);
      return query;
    }),
    eq,
  };
  eq.mockReturnValue(query);
  Object.assign(query, {
    then: (resolve: (v: unknown) => void) => resolve({ error: null }),
  });
  const rpc = vi.fn(async (name: string) => ({
    data: name === 'claim_ai_autotraining' ? job : rows,
    error: null,
  }));
  return {
    db: { rpc, from: vi.fn(() => query) } as unknown as SupabaseClient,
    rpc,
    updates,
    eq,
  };
}
const base = {
  id: 'job',
  account_id: 'account',
  agent_id: 'agent',
  lease_token: 'lease',
  total: 1,
  processed: 0,
  skipped: 0,
  summaries: [],
  attempts: 1,
};
beforeEach(() => {
  vi.clearAllMocks();
  h.config.mockResolvedValue({
    provider: 'openai',
    model: 'model',
    agentSettings: { maxTokens: 500 },
  });
  h.generate.mockResolvedValue({
    text: '{"observations":"Atendimento consultivo, com qualificação antes da proposta."}',
    usage: null,
  });
});
describe('training boundaries and parsing', () => {
  it('only allows descriptive fields and clamps them', () => {
    const value = trainingSettings({
      persona: 'p'.repeat(9000),
      tone: 'inventado',
      apiKey: 'secret',
      enabledChannels: ['other'],
      crmActionsEnabled: true,
      behaviorInstructions: 'escute o cliente',
    });
    expect(value).toEqual({
      persona: 'p'.repeat(4000),
      behaviorInstructions: 'escute o cliente',
    });
  });
  it('does not accept malformed JSON or arrays as configuration', () => {
    expect(() => parseTrainingJson('quase json')).toThrow();
    expect(() => parseTrainingJson('[]')).toThrow();
    expect(
      parseTrainingJson('```json\n{"settings":{"persona":"Consultora"}}\n```')
    ).toHaveProperty('settings');
  });
  it('removes identifiers and keeps a bounded chronological sample', () => {
    expect(
      redactTrainingText(
        'nome@dominio.com +55 (11) 99999-0000 https://exemplo.com'
      )
    ).toBe('[e-mail] [número] [link]');
    const result = trainingTranscript([
      { sender_type: 'agent', text: 'resposta' },
      { sender_type: 'customer', text: 'pergunta' },
    ]);
    expect(result).toBe('Cliente: pergunta\nAtendente: resposta');
    expect(
      trainingTranscript(
        Array.from({ length: 100 }, () => ({
          sender_type: 'agent',
          text: 'x'.repeat(2000),
        }))
      ).length
    ).toBeLessThanOrEqual(2524);
  });
});
describe('durable training worker', () => {
  it('does no provider work with an empty queue', async () => {
    const { db } = database(null);
    expect(await processAutoTraining(db)).toEqual({ processed: 0 });
    expect(h.config).not.toHaveBeenCalled();
  });
  it('summarizes an account-scoped leased batch without applying settings', async () => {
    const { db, rpc, updates, eq } = database(base, [
      {
        messages: [
          { sender_type: 'agent', text: 'Como posso ajudar?' },
          { sender_type: 'customer', text: 'Quero conhecer' },
        ],
      },
    ]);
    await processAutoTraining(db);
    expect(rpc).toHaveBeenCalledWith('ai_autotraining_messages', {
      p_job: 'job',
      p_lease: 'lease',
    });
    expect(h.config).toHaveBeenCalledWith(db, 'account', {
      agentId: 'agent',
      requireActive: false,
    });
    expect(updates[0]).toMatchObject({
      processed: 1,
      skipped: 0,
      attempts: 0,
      lease_token: null,
    });
    expect(eq).toHaveBeenCalledWith('lease_token', 'lease');
    expect(eq).toHaveBeenCalledWith('account_id', 'account');
    expect(eq).toHaveBeenCalledWith('status', 'running');
    expect(h.usage).toHaveBeenCalledOnce();
  });
  it('creates a review draft and never enables agents or CRM actions', async () => {
    const { db, updates } = database({
      ...base,
      processed: 1,
      summaries: ['Estilo consultivo'],
    });
    h.generate.mockResolvedValue({
      text: JSON.stringify({
        settings: {
          persona: 'Consultora',
          is_active: true,
          crmActionsEnabled: true,
        },
        warnings: ['Confirmar condições atuais'],
      }),
      usage: null,
    });
    await processAutoTraining(db);
    expect(updates[0]).toMatchObject({
      status: 'ready',
      draft: {
        settings: { persona: 'Consultora' },
        warnings: ['Confirmar condições atuais'],
      },
    });
  });
  it('retries malformed output and ends after three failed attempts', async () => {
    h.generate.mockResolvedValue({ text: 'não é json', usage: null });
    const first = database(base, [
      { messages: [{ sender_type: 'agent', text: 'teste' }] },
    ]);
    await processAutoTraining(first.db);
    expect(first.updates[0]).toMatchObject({ status: 'queued' });
    const last = database({ ...base, attempts: 3 }, [
      { messages: [{ sender_type: 'agent', text: 'teste' }] },
    ]);
    await processAutoTraining(last.db);
    expect(last.updates[0]).toMatchObject({ status: 'failed' });
    expect(last.updates[0].error).not.toContain('não é json');
  });
  it('advances missing or deleted text without inventing observations', async () => {
    const { db, updates } = database(base, []);
    await processAutoTraining(db);
    expect(updates[0]).toMatchObject({ processed: 1, skipped: 1 });
    expect(h.generate).not.toHaveBeenCalled();
  });
});
