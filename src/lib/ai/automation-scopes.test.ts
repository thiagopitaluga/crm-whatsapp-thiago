import { describe, expect, it } from 'vitest';
import { aiScopePaused } from './automation-scopes';
describe('AI scope isolation', () => {
  it.each([
    [false, false, false, false],
    [true, false, true, false],
    [false, true, false, true],
    [true, true, true, true],
  ])('chat=%s CRM=%s', (chat, crm, chatExpected, crmExpected) => {
    const row = { chat_paused: chat, crm_paused: crm };
    expect(aiScopePaused(row, 'chat')).toBe(chatExpected);
    expect(aiScopePaused(row, 'crm')).toBe(crmExpected);
    expect(aiScopePaused(row, 'any')).toBe(chat && crm);
    expect(aiScopePaused(row, 'both')).toBe(chat || crm);
  });
});
