import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from './config';
import {
  analyzeConversation,
  analysisChannelAllowed,
} from './conversation-analysis';

type Item = {
  pipeline_id: string;
  deal_id: string;
  account_id: string;
  conversation_id: string;
  source_message_id: string;
  lease_token: string;
  attempts: number;
};

export async function processPipelineAnalysis(db: SupabaseClient, limit = 6) {
  const result = { processed: 0, skipped: 0, failed: 0, deferred: 0 };
  const { data: controls, error } = await db
    .from('ai_pipeline_analysis_controls')
    .select('pipeline_id')
    .eq('enabled', true)
    .order('last_scan_at', { ascending: true, nullsFirst: true })
    .limit(8);
  if (error) throw error;
  if (!controls?.length) return result;
  for (const control of controls ?? []) {
    const { error: syncError } = await db.rpc('sync_pipeline_ai_analysis', {
      p_pipeline_id: control.pipeline_id,
    });
    if (syncError) throw syncError;
  }
  const deadline = Date.now() + 150000;
  let claimed = 0;
  async function worker() {
    while (claimed < limit && Date.now() < deadline) {
      claimed++;
      const { data, error: claimError } = await db.rpc(
        'claim_pipeline_ai_analysis'
      );
      if (claimError) throw claimError;
      if (!data) return;
      const item = data as Item;
      async function finish(
        status: string,
        reason: string | null = null,
        retry = false
      ) {
        const { error } = await db
          .from('ai_pipeline_analysis_items')
          .update({
            status,
            reason,
            lease_until: null,
            lease_token: null,
            available_at: new Date(
              Date.now() + (retry ? 60000 : 0)
            ).toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('pipeline_id', item.pipeline_id)
          .eq('deal_id', item.deal_id)
          .eq('account_id', item.account_id)
          .eq('lease_token', item.lease_token);
        if (error) throw error;
      }
      try {
        const [control, conversation, cached] = await Promise.all([
          db
            .from('ai_pipeline_analysis_controls')
            .select('enabled')
            .eq('pipeline_id', item.pipeline_id)
            .eq('account_id', item.account_id)
            .maybeSingle(),
          db
            .from('conversations')
            .select('channel,whatsapp_channel_key')
            .eq('id', item.conversation_id)
            .eq('account_id', item.account_id)
            .maybeSingle(),
          db
            .from('ai_conversation_analyses')
            .select('source_message_id')
            .eq('conversation_id', item.conversation_id)
            .eq('account_id', item.account_id)
            .maybeSingle(),
        ]);
        for (const response of [control, conversation, cached])
          if (response.error) throw response.error;
        if (!control.data?.enabled) {
          await finish('pending', null, true);
          result.deferred++;
          continue;
        }
        if (cached.data?.source_message_id === item.source_message_id) {
          await finish('done');
          result.processed++;
          continue;
        }
        const channel =
          conversation.data?.whatsapp_channel_key ||
          conversation.data?.channel ||
          'whatsapp_cloud';
        const config = await loadAiConfig(db, item.account_id, {
          channel,
          requireActive: false,
          requireAutomation: true,
          automationScope:'crm',
        });
        if (!config) {
          const state = await db
            .from('ai_configs')
            .select('automation_paused,crm_paused')
            .eq('account_id', item.account_id)
            .maybeSingle();
          if (state.error) throw state.error;
          if (state.data?.crm_paused ?? state.data?.automation_paused) {
            await finish('pending', null, true);
            result.deferred++;
            continue;
          }
        }
        if (
          !conversation.data ||
          !config ||
          !analysisChannelAllowed(config, channel)
        ) {
          await finish(
            'skipped',
            'Conecte o canal do contato a um agente com uma chave de IA válida.'
          );
          result.skipped++;
          continue;
        }
        await analyzeConversation(db, item.account_id, item.conversation_id, {
          ...config,
          agentSettings: {
            ...config.agentSettings,
            conversationAnalysisEnabled: true,
          },
        });
        await finish('done');
        result.processed++;
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (message.includes('Ainda não há mensagens')) {
          await finish(
            'skipped',
            'Sem histórico de texto do lead suficiente para analisar.'
          );
          result.skipped++;
        } else if (item.attempts < 3) {
          await finish(
            'pending',
            'Nova tentativa automática em instantes.',
            true
          );
          result.deferred++;
        } else {
          await finish(
            'failed',
            'Não foi possível concluir. Confira a chave, o saldo e as configurações do agente.'
          );
          result.failed++;
          console.error(
            '[pipeline AI] item failed',
            item.pipeline_id,
            item.deal_id
          );
        }
      }
    }
  }
  await Promise.all([worker(), worker()]);
  return result;
}
