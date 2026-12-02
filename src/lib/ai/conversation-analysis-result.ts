export type ConversationAnalysisResult = {
  temperature: 'cold' | 'warm' | 'hot' | null;
  quality: 'low' | 'medium' | 'high' | 'insufficient';
  summary: string;
  reasoning: string;
  next_step: string;
  score: number | null;
  signals: string[];
};

export function temperatureFromScore(score: number): 'cold' | 'warm' | 'hot' {
  return score >= 70 ? 'hot' : score >= 35 ? 'warm' : 'cold';
}

export type LeadTemperaturePreview = {
  enabled: boolean;
  conversation_id: string;
  temperature: ConversationAnalysisResult['temperature'];
  score: number | null;
  corrected: boolean;
};

export type StoredConversationAnalysis = ConversationAnalysisResult & {
  conversation_id: string;
  source_message_id: string;
  analyzed_at: string;
  corrected_temperature: ConversationAnalysisResult['temperature'];
  corrected_score: number | null;
  correction_reason: string | null;
  corrected_at: string | null;
};

export function parseConversationAnalysis(
  text: string
): ConversationAnalysisResult {
  const value: unknown = JSON.parse(
    text
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/, '')
  );
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('A IA retornou uma análise inválida.');
  const data = value as Record<string, unknown>;
  if (
    data.quality !== 'insufficient' &&
    data.temperature !== null &&
    !['cold', 'warm', 'hot'].includes(String(data.temperature))
  )
    throw Error('Temperatura inválida na análise.');
  if (!['low', 'medium', 'high', 'insufficient'].includes(String(data.quality)))
    throw Error('Qualidade inválida na análise.');
  const score =
    data.quality === 'insufficient' || data.temperature === null
      ? null
      : data.score;
  if (
    score !== null &&
    (typeof score !== 'number' ||
      !Number.isInteger(score) ||
      score < 0 ||
      score > 100)
  )
    throw Error(
      'A pontuação da análise deve ser um número inteiro de 0 a 100.'
    );
  const field = (name: string, max: number, required = true) => {
    if (typeof data[name] !== 'string' || (required && !data[name].trim()))
      throw Error(`Campo ${name} ausente na análise.`);
    return data[name].trim().slice(0, max);
  };
  return {
    temperature: typeof score === 'number' ? temperatureFromScore(score) : null,
    score: score as number | null,
    signals: Array.isArray(data.signals)
      ? data.signals
          .filter(
            (signal): signal is string =>
              typeof signal === 'string' && Boolean(signal.trim())
          )
          .slice(0, 5)
          .map((signal) => signal.trim().slice(0, 300))
      : [],
    quality: data.quality as ConversationAnalysisResult['quality'],
    summary: field('summary', 1800),
    reasoning: field('reasoning', 700),
    next_step: field('next_step', 700, false),
  };
}
