import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import { normalizeAiAgentSettings } from '@/lib/ai/agent-settings';
import type { AiChannelStatus } from '@/lib/ai/chat-status';
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const [config, agents] = await Promise.all([
      supabase
        .from('ai_configs')
        .select(
          'api_key,is_active,auto_reply_enabled,auto_reply_max_per_conversation,agent_settings'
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
    const configured = Boolean(config.data?.api_key);
    const profiles = agents.data?.length
      ? agents.data.map((profile) => ({
          ...profile,
          channel_keys: profile.channel_keys ?? [],
        }))
      : config.data
        ? [
            {
              ...config.data,
              settings: config.data.agent_settings,
              channel_keys: normalizeAiAgentSettings(config.data.agent_settings)
                .enabledChannels,
            },
          ]
        : [];
    const channels: AiChannelStatus[] = profiles.map((profile) => ({
      channel_keys: profile.channel_keys,
      configured,
      active:
        configured &&
        profile.is_active &&
        profile.auto_reply_enabled &&
        normalizeAiAgentSettings(profile.settings).inboundEnabled,
      maxReplies: profile.auto_reply_max_per_conversation ?? 3,
    }));
    return NextResponse.json({ channels });
  } catch (error) {
    return toErrorResponse(error);
  }
}
