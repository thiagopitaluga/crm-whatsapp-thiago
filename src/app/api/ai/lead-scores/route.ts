import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { normalizeAiAgentSettings } from '@/lib/ai/agent-settings';
import type { LeadTemperaturePreview } from '@/lib/ai/conversation-analysis-result';

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const pipelineId = new URL(request.url).searchParams.get('pipeline_id');
    if (!pipelineId || !/^[0-9a-f-]{36}$/i.test(pipelineId))
      return NextResponse.json({ error: 'Funil inválido.' }, { status: 400 });
    const [deals, config, agents, batchControl] = await Promise.all([
      supabase
        .from('deals')
        .select('contact_id')
        .eq('pipeline_id', pipelineId)
        .eq('account_id', accountId),
      supabase
        .from('ai_configs')
        .select('api_key,agent_settings,is_active')
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase
        .from('ai_agents')
        .select('id,settings,channel_keys,is_default,is_active')
        .eq('account_id', accountId),
      supabase.from('ai_pipeline_analysis_controls').select('enabled').eq('pipeline_id',pipelineId).eq('account_id',accountId).maybeSingle(),
    ]);
    for (const result of [deals, config, agents, batchControl])
      if (result.error) throw result.error;
    const scores: Record<string, LeadTemperaturePreview> = {};
    if (!config.data?.api_key) return NextResponse.json({ scores });
    const ids = [
      ...new Set(
        (deals.data ?? []).map((deal) => deal.contact_id).filter(Boolean)
      ),
    ] as string[];
    // Batch lookups avoid one API request per card and oversized URL filters.
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      const [conversations, analyses] = await Promise.all([
        supabase
          .from('conversations')
          .select('id,contact_id,channel,whatsapp_channel_key,last_message_at')
          .eq('account_id', accountId)
          .in('contact_id', batch)
          .order('last_message_at', { ascending: false, nullsFirst: false }),
        supabase
          .from('ai_conversation_analyses')
          .select(
            'conversation_id,temperature,score,corrected_temperature,corrected_score'
          )
          .eq('account_id', accountId)
          .in('contact_id', batch),
      ]);
      if (conversations.error) throw conversations.error;
      if (analyses.error) throw analyses.error;
      const byConversation = new Map(
        (analyses.data ?? []).map((analysis) => [
          analysis.conversation_id,
          analysis,
        ])
      );
      for (const conversation of conversations.data ?? []) {
        if (!conversation.contact_id || scores[conversation.contact_id])
          continue;
        const channel =
          conversation.whatsapp_channel_key ||
          conversation.channel ||
          'whatsapp_cloud';
        const family = channel.split(':', 1)[0];
        const profiles = agents.data ?? [];
        const agent =
          profiles.find((profile) =>
            (profile.channel_keys ?? []).includes(channel)
          ) ??
          profiles.find((profile) =>
            (profile.channel_keys ?? []).includes(family)
          ) ??
          profiles.find((profile) => profile.is_default);
        const settings = normalizeAiAgentSettings(
          agent?.settings ?? config.data.agent_settings
        );
        const channels = agent?.channel_keys ?? settings.enabledChannels;
        const analysis = byConversation.get(conversation.id);
        if (
          (!settings.conversationAnalysisEnabled && !batchControl.data?.enabled && !analysis) ||
          !channels.some((key: string) => key === channel || key === family)
        )
          continue;
        scores[conversation.contact_id] = {
          enabled: true,
          conversation_id: conversation.id,
          temperature:
            analysis?.corrected_temperature ?? analysis?.temperature ?? null,
          score: analysis?.corrected_score ?? analysis?.score ?? null,
          corrected: Boolean(analysis?.corrected_temperature),
        };
      }
    }
    return NextResponse.json({ scores });
  } catch (error) {
    return toErrorResponse(error);
  }
}
