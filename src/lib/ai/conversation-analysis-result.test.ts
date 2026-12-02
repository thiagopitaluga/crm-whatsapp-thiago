import { describe, expect, it } from 'vitest';
import { parseConversationAnalysis, temperatureFromScore } from './conversation-analysis-result';
import { normalizeAiAgentSettings } from './agent-settings';

const result = {
  temperature: 'hot',
  quality: 'high',
  summary: 'Cliente pediu visita.',
  reasoning: 'Intenção explícita de avançar.',
  next_step: 'Confirmar disponibilidade.',
  score: 80,
  signals: [],
};

describe('conversation analysis output validation', () => {
  it('accepts structured classification and fenced provider JSON', () => {
    expect(
      parseConversationAnalysis('```json\n' + JSON.stringify(result) + '\n```')
    ).toEqual(result);
  });
  it('never changes temperature when evidence is insufficient', () => {
    expect(
      parseConversationAnalysis(
        JSON.stringify({ ...result, quality: 'insufficient' })
      ).temperature
    ).toBeNull();
  });
  it.each([
    { ...result, quality: 'insufficient', temperature: 'null' },
    { ...result, quality: 'insufficient', temperature: undefined },
  ])('preserves temperature for insufficient provider evidence %j', (value) => {
    expect(parseConversationAnalysis(JSON.stringify(value)).temperature).toBeNull();
  });
  it.each([
    { ...result, temperature: 'boiling' },
    { ...result, quality: 'excellent' },
    { ...result, summary: '' },
    { ...result, summary: 42 },
    { ...result, reasoning: null },
    { ...result, next_step: null },
    [],
    null,
  ])('rejects malformed provider output %j', (value) => {
    expect(() => parseConversationAnalysis(JSON.stringify(value))).toThrow();
  });
  it('limits model text to storage bounds', () => {
    const parsed = parseConversationAnalysis(
      JSON.stringify({
        ...result,
        summary: 'a'.repeat(3000),
        reasoning: 'b'.repeat(900),
        next_step: 'c'.repeat(900),
      })
    );
    expect(parsed.summary).toHaveLength(1800);
    expect(parsed.reasoning).toHaveLength(700);
    expect(parsed.next_step).toHaveLength(700);
  });
  it.each([[0, 'cold'], [34, 'cold'], [35, 'warm'], [69, 'warm'], [70, 'hot'], [100, 'hot']])('uses a consistent score scale %s', (score, temperature) => {
    expect(temperatureFromScore(score as number)).toBe(temperature);
  });
  it.each([-1, 101, 40.5, '72', undefined])('rejects invalid score %s', (score) => {
    expect(() => parseConversationAnalysis(JSON.stringify({ ...result, score }))).toThrow();
  });
});

describe('independent CRM intelligence settings', () => {
  it('defaults new agents to disabled', () => {
    expect(normalizeAiAgentSettings({})).toMatchObject({
      conversationAnalysisEnabled: false,
      crmActionsEnabled: false,
    });
  });
  it('retains existing CRM rules for active legacy agents', () => {
    expect(normalizeAiAgentSettings({}, true).crmActionsEnabled).toBe(true);
    expect(
      normalizeAiAgentSettings({ crmActionsEnabled: false }, true)
        .crmActionsEnabled
    ).toBe(false);
  });
  it('normalizes independent switches without coercing strings', () => {
    expect(
      normalizeAiAgentSettings({
        conversationAnalysisEnabled: true,
        crmActionsEnabled: false,
      })
    ).toMatchObject({
      conversationAnalysisEnabled: true,
      crmActionsEnabled: false,
    });
    expect(
      normalizeAiAgentSettings({ conversationAnalysisEnabled: 'true' })
        .conversationAnalysisEnabled
    ).toBe(false);
  });
});
