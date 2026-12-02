export type ConversationAnalysisResult = {
  temperature: 'cold' | 'warm' | 'hot' | null;
  quality: 'low' | 'medium' | 'high' | 'insufficient';
  summary: string;
  reasoning: string;
  next_step: string;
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
  const field = (name: string, max: number, required = true) => {
    if (typeof data[name] !== 'string' || (required && !data[name].trim()))
      throw Error(`Campo ${name} ausente na análise.`);
    return data[name].trim().slice(0, max);
  };
  return {
    temperature:
      data.quality === 'insufficient'
        ? null
        : (data.temperature as ConversationAnalysisResult['temperature']),
    quality: data.quality as ConversationAnalysisResult['quality'],
    summary: field('summary', 1800),
    reasoning: field('reasoning', 700),
    next_step: field('next_step', 700, false),
  };
}
