import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { normalizeAiAgentSettings } from '@/lib/ai/agent-settings';
import type { AiChannelStatus } from '@/lib/ai/chat-status';
import { aiAutomationScopes } from '@/lib/ai/automation-scopes';
import { supabaseAdmin } from '@/lib/ai/admin-client';

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const [config, agents] = await Promise.all([
      supabase
        .from('ai_configs')
        .select(
          'api_key,is_active,auto_reply_enabled,auto_reply_max_per_conversation,agent_settings,automation_paused,chat_paused,crm_paused,local_enabled,local_connection_id,local_model'
        )
        .eq('account_id', accountId)
        .maybeSingle(),
      supabase
        .from('ai_agents')
        .select(
          'channel_keys,is_active,auto_reply_enabled,auto_reply_max_per_conversation,settings'
        )
        .eq('account_id', accountId),
    ]);
    if (config.error) throw config.error;
    if (agents.error) throw agents.error;
    const data = config.data;
    const configured = Boolean(data?.api_key || (data?.local_enabled && data?.local_connection_id && data?.local_model));
    const { chatPaused, crmPaused } = aiAutomationScopes(data);
    const profiles = agents.data?.length
      ? agents.data.map((profile) => ({
          ...profile,
          channel_keys: profile.channel_keys ?? [],
        }))
      : data
        ? [
            {
              ...data,
              settings: data.agent_settings,
              channel_keys: normalizeAiAgentSettings(data.agent_settings)
                .enabledChannels,
            },
          ]
        : [];
    const channels: AiChannelStatus[] = profiles.map((profile) => ({
      channel_keys: profile.channel_keys,
      configured,
      active:
        configured &&
        !chatPaused &&
        profile.is_active &&
        profile.auto_reply_enabled &&
        normalizeAiAgentSettings(profile.settings).inboundEnabled,
      maxReplies: profile.auto_reply_max_per_conversation ?? 3,
    }));
    return NextResponse.json({
      channels,
      configured,
      enabled: configured && (!chatPaused || !crmPaused),
      chat_enabled: configured && !chatPaused,
      crm_enabled: configured && !crmPaused,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin');
    const limit = checkRateLimit(`ai-global-toggle:${userId}`, {
      limit: 20,
      windowMs: 60000,
    });
    if (!limit.success) return rateLimitResponse(limit);
    const body = await request.json().catch(() => null);
    if (typeof body?.enabled !== 'boolean')
      return NextResponse.json(
        { error: 'Informe se a IA deve ficar ligada ou desligada.' },
        { status: 400 }
      );
    const scope = body.scope ?? 'both';
    if (!['chat', 'crm', 'both'].includes(scope))
      return NextResponse.json(
        { error: 'Escolha IA no chat ou IA no CRM.' },
        { status: 400 }
      );
    const { data, error } = await supabase
      .from('ai_configs')
      .select('api_key,local_enabled,local_connection_id,local_model')
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!data?.api_key && !(data?.local_enabled && data?.local_connection_id && data?.local_model))
      return NextResponse.json(
        { error: 'Configure uma chave em Agentes de IA antes de ligar a IA.' },
        { status: 409 }
      );
    const { data: updated, error: updateError } = await supabaseAdmin().rpc(
      'set_account_ai_scope',
      { p_account_id: accountId, p_scope: scope, p_enabled: body.enabled }
    );
    if (updateError) throw updateError;
    return NextResponse.json({ configured: true, ...updated });
  } catch (error) {
    return toErrorResponse(error);
  }
}
