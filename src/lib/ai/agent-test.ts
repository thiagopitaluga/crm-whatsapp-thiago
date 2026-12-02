import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from './config';
import { retrieveKnowledge, retrieveTrainingExamples } from './knowledge';
import { generateReply } from './generate';
import { buildSystemPrompt } from './defaults';
import { latestUserMessage } from './query';
import { AiError, type ChatMessage } from './types';
import { logAiUsage } from './usage';

export const testTokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
export function testLinkLimits(value: Record<string, unknown>) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const hours = value.hours ?? 24,
    responses = value.responses ?? 30;
  if (
    typeof hours !== 'number' ||
    !Number.isInteger(hours) ||
    hours < 1 ||
    hours > 168 ||
    typeof responses !== 'number' ||
    !Number.isInteger(responses) ||
    responses < 1 ||
    responses > 500
  )
    return null;
  return { hours, responses };
}
export async function generateAgentTest(
  db: SupabaseClient,
  accountId: string,
  agentId: string | undefined,
  messages: ChatMessage[],
  external = false
) {
  const config = await loadAiConfig(db, accountId, {
    requireActive: false,
    agentId,
  });
  if (!config)
    throw new AiError(
      'Configure o provedor de IA e o agente para iniciar o teste.',
      { code: 'ai_not_configured', status: 400 }
    );
  const latest = latestUserMessage(messages);
  const knowledge = await retrieveKnowledge(db, accountId, config, latest);
  // Public testers receive only the agent's configured knowledge, never private chat training examples or CRM tools.
  const trainingExamples =
    !external && config.agentSettings.autoTrainingEnabled
      ? await retrieveTrainingExamples(db, accountId, latest, 3, config.agentId)
      : [];
  const systemPrompt = buildSystemPrompt({
    userPrompt: config.systemPrompt,
    mode: 'auto_reply',
    knowledge,
    agentSettings: config.agentSettings,
    trainingExamples,
  });
  const result = await generateReply({
    config,
    systemPrompt,
    messages: messages.slice(-20),
  });
  await logAiUsage(db, {
    accountId,
    conversationId: null,
    mode: 'draft',
    provider: config.provider,
    model: config.model,
    usage: result.usage,
  });
  return result;
}
