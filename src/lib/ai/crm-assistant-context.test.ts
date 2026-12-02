import { describe, it, expect } from 'vitest';
import {
  assistantContext,
  compactAssistantSnapshot,
  parseAssistantAnswer,
  type AssistantSnapshot,
} from './crm-assistant-context';
const id = '255e2e48-fa51-4c2e-b5e1-2b17eb607aec';
const snapshot: AssistantSnapshot = {
  generated_at: '2026-12-02T12:00:00Z',
  days: 7,
  pipelines: [],
  summary: {
    open_deals: 500,
    hot_leads: 200,
    needs_reply: 300,
    overdue_tasks: 2,
    stalled_deals: 100,
    new_deals: 40,
  },
  opportunities: [
    {
      id,
      contact_name: 'Ana',
      conversation_id: id,
      pipeline: 'Vendas',
      stage: 'Contato',
      analyzed_at: '2026-12-01',
      last_message_at: '2026-12-02',
      score: 90,
    },
  ],
  stalled: [],
  waiting: [],
  tasks: [],
  upcoming_tasks: [],
  recent_moves: [],
  open_value_by_currency: [
    { currency: 'BRL', total: 200 },
    { currency: 'USD', total: 10 },
  ],
};
describe('CRM assistant grounded context', () => {
  it('reduces local detail without changing account totals', () => {
    const data = compactAssistantSnapshot({
      ...snapshot,
      opportunities: Array.from({ length: 20 }, () => ({
        ...snapshot.opportunities[0],
        summary: 'x'.repeat(650),
      })),
    });
    expect(data.summary).toEqual(snapshot.summary);
    expect(data.opportunities).toHaveLength(3);
    expect(String(data.opportunities[0].summary)).toHaveLength(160);
  });
  it('keeps exact totals independent from capped samples, currencies and stale analysis', () => {
    const result = assistantContext(snapshot, null, 'America/Sao_Paulo');
    expect(result.model.summary.open_deals).toBe(500);
    expect(result.model.opportunities).toHaveLength(1);
    expect(result.model.opportunities[0].analysis_may_be_outdated).toBe(true);
    expect(result.model.open_value_by_currency).toHaveLength(2);
  });
  it('resolves only server-owned reference codes and ignores model-provided URLs', () => {
    const context = assistantContext(snapshot, null, 'UTC');
    const answer = parseAssistantAnswer(
      JSON.stringify({
        answer: 'Priorize Ana.',
        references: ['R1', 'fake', 'https://evil.example'],
        sources: [{ href: 'https://evil.example' }],
      }),
      context.sources
    );
    expect(answer.sources).toHaveLength(1);
    expect(answer.sources[0].href).toBe(`/inbox?c=${id}&channel=all`);
  });
  it('deduplicates records cited in more than one priority list', () => {
    const context = assistantContext(
      { ...snapshot, stalled: snapshot.opportunities },
      null,
      'UTC'
    );
    expect(context.sources).toHaveLength(1);
    expect(context.model.stalled[0].ref).toBe('R1');
  });
  it.each(['not json', '[]', '{"answer":""}', '{"answer":12}'])(
    'rejects invalid provider output %s',
    (raw) => expect(() => parseAssistantAnswer(raw, [])).toThrow()
  );
});
