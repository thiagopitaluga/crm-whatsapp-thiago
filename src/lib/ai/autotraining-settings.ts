import { normalizeAiAgentSettings } from './agent-settings';

// Shared with the review UI. Credentials, activation, channels and CRM actions
// deliberately cannot be learned or changed through this workflow.
export const TRAINING_FIELDS = [
  ['persona', 'Persona'],
  ['objective', 'Objetivo'],
  ['tone', 'Tom de voz'],
  ['houseStyle', 'Estilo de atendimento'],
  ['vocabulary', 'Vocabulário'],
  ['initialGreeting', 'Saudação'],
  ['behaviorInstructions', 'Comportamento'],
  ['qualificationQuestions', 'Perguntas de qualificação'],
  ['objectionResponses', 'Como tratar objeções'],
  ['permittedTopics', 'Assuntos permitidos'],
  ['prohibitedTopics', 'Limites e assuntos proibidos'],
  ['handoffRules', 'Quando chamar uma pessoa'],
] as const;
export type TrainingField = (typeof TRAINING_FIELDS)[number][0];
export type TrainingSettings = Partial<Record<TrainingField, string>>;

export function trainingSettings(value: unknown): TrainingSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const normalized = normalizeAiAgentSettings(source);
  return Object.fromEntries(
    TRAINING_FIELDS.flatMap(([key]) => {
      if (typeof source[key] !== 'string' || !source[key].trim()) return [];
      if (
        key === 'tone' &&
        !['Formal', 'Consultivo', 'Casual', 'Direto'].includes(
          source[key] as string
        )
      )
        return [];
      return [[key, normalized[key]]];
    })
  );
}

export function parseTrainingJson(raw: string): Record<string, unknown> {
  const text = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Resposta da IA fora do formato esperado.');
  return value as Record<string, unknown>;
}

export function redactTrainingText(raw: string): string {
  return raw
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, '[e-mail]')
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/(?:\+?\d[\d ().-]{7,}\d)/g, '[número]');
}

export function trainingTranscript(
  messages: { sender_type: string; text: string }[]
): string {
  // RPC returns newest first. Keep the most recent turns within a strict budget
  // before reversing so one long conversation cannot crowd out the others.
  let remaining = 2500;
  const turns: string[] = [];
  for (const message of messages) {
    const line =
      `${message.sender_type === 'agent' ? 'Atendente' : 'Cliente'}: ${redactTrainingText(message.text).slice(0, 600)}`.slice(
        0,
        remaining
      );
    if (!line) break;
    turns.push(line);
    remaining -= line.length;
  }
  return turns.reverse().join('\n');
}
