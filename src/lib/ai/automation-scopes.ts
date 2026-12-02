export type AiAutomationScope = 'chat' | 'crm' | 'any' | 'both';
export function aiAutomationScopes(
  row:
    | {
        automation_paused?: boolean;
        chat_paused?: boolean;
        crm_paused?: boolean;
      }
    | null
    | undefined
) {
  return {
    chatPaused: row?.chat_paused ?? Boolean(row?.automation_paused),
    crmPaused: row?.crm_paused ?? Boolean(row?.automation_paused),
  };
}
export function aiScopePaused(
  row: Parameters<typeof aiAutomationScopes>[0],
  scope: AiAutomationScope
) {
  const { chatPaused, crmPaused } = aiAutomationScopes(row);
  return scope === 'any'
    ? chatPaused && crmPaused
    : scope === 'both'
      ? chatPaused || crmPaused
      : scope === 'crm'
        ? crmPaused
        : chatPaused;
}
