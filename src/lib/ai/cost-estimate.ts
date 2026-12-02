// Standard synchronous text-token prices in USD per million tokens.
// Verified 2026-12-02 against the official model/pricing pages below.
// Estimates exclude cache discounts, taxes, audio, tools and custom contracts.
export const AI_PRICING_CHECKED_AT = '2026-12-02';
export const AI_PRICING_SOURCES = [
  {
    name: 'OpenAI GPT-5.4 mini',
    url: 'https://developers.openai.com/api/docs/models/gpt-5.4-mini',
  },
  {
    name: 'OpenAI GPT-5.4',
    url: 'https://developers.openai.com/api/docs/models/gpt-5.4',
  },
  {
    name: 'Anthropic Claude',
    url: 'https://platform.claude.com/docs/en/about-claude/pricing',
  },
];
const PRICES: Record<string, { input: number; output: number }> = {
  'openai:gpt-5.4-mini': { input: 0.75, output: 4.5 },
  'openai:gpt-5.4': { input: 2.5, output: 15 },
  'anthropic:claude-haiku-4-5-20251001': { input: 1, output: 5 },
  'anthropic:claude-sonnet-4-6': { input: 3, output: 15 },
};
export function estimateTextCostUsd(row: {
  provider: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
}): number | null {
  if(row.provider==='ollama' && Number.isFinite(row.prompt_tokens) && Number.isFinite(row.completion_tokens) && row.prompt_tokens>=0 && row.completion_tokens>=0)return 0;
  const price = PRICES[`${row.provider}:${row.model}`];
  if (
    !price ||
    !Number.isFinite(row.prompt_tokens) ||
    !Number.isFinite(row.completion_tokens) ||
    row.prompt_tokens < 0 ||
    row.completion_tokens < 0
  )
    return null;
  // Long-context tiers need their own accounting; do not silently use base rates.
  if (row.model === 'gpt-5.4' && row.prompt_tokens > 272000) return null;
  return (
    (row.prompt_tokens * price.input + row.completion_tokens * price.output) /
    1_000_000
  );
}
