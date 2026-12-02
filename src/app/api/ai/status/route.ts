import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { normalizeAiAgentSettings } from '@/lib/ai/agent-settings';
import type { AiChannelStatus } from '@/lib/ai/chat-status';

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const [config, agents] = await Promise.all([
      supabase
        .from('ai_configs')
        .select(
          'api_key,is_active,auto_reply_enabled,auto_reply_max_per_conversation,agent_settings,automation_paused'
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
    const configured = Boolean(data?.api_key);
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
        !data?.automation_paused &&
        profile.is_active &&
        profile.auto_reply_enabled &&
        normalizeAiAgentSettings(profile.settings).inboundEnabled,
      maxReplies: profile.auto_reply_max_per_conversation ?? 3,
    }));
    return NextResponse.json({
      channels,
      configured,
      enabled: configured && !data?.automation_paused,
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
    const { data, error } = await supabase
      .from('ai_configs')
      .select('api_key')
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!data?.api_key)
      return NextResponse.json(
        { error: 'Configure uma chave em Agentes de IA antes de ligar a IA.' },
        { status: 409 }
      );
    const { error: updateError } = await supabase
      .from('ai_configs')
      .update({ automation_paused: !body.enabled })
      .eq('account_id', accountId);
    if (updateError) throw updateError;
    return NextResponse.json({ configured: true, enabled: body.enabled });
  } catch (error) {
    return toErrorResponse(error);
  }
}
