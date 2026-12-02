import { describe, expect, it } from 'vitest';
import { estimateTextCostUsd } from './cost-estimate';
const row = {
  provider: 'openai',
  model: 'gpt-5.4-mini',
  prompt_tokens: 1_000_000,
  completion_tokens: 1_000_000,
};
describe('AI cost estimates', () => {
  it('records zero API charge for local inference while rejecting invalid counts',()=>{
    expect(estimateTextCostUsd({...row,provider:'ollama',model:'qwen3:1.7b'})).toBe(0);
    expect(estimateTextCostUsd({...row,provider:'ollama',prompt_tokens:-1})).toBeNull();
  });
  it('prices input and output separately using standard USD rates', () => {
    expect(estimateTextCostUsd(row)).toBe(5.25);
  });
  it('does not assign text prices to audio or unknown models', () => {
    expect(estimateTextCostUsd({ ...row, model: 'gpt-transcribe' })).toBeNull();
    expect(estimateTextCostUsd({ ...row, model: 'custom-model' })).toBeNull();
  });
  it('keeps provider price catalogs isolated', () => {
    expect(estimateTextCostUsd({ ...row, provider: 'anthropic' })).toBeNull();
    expect(
      estimateTextCostUsd({
        ...row,
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
      })
    ).toBe(18);
  });
  it('rejects invalid quantities and unsupported pricing tiers', () => {
    expect(estimateTextCostUsd({ ...row, prompt_tokens: -1 })).toBeNull();
    expect(estimateTextCostUsd({ ...row, prompt_tokens: NaN })).toBeNull();
    expect(estimateTextCostUsd({ ...row, model: 'gpt-5.4' })).toBeNull();
  });
});
