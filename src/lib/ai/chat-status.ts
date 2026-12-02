export type AiChannelStatus = {
  channel_keys: string[];
  configured: boolean;
  active: boolean;
  maxReplies: number;
};
export type AiChatState = 'active' | 'paused' | 'needs_human' | 'off';
export function resolveAiChatStatus(
  conversation: {
    whatsapp_channel_key?: string | null;
    channel?: string | null;
    ai_autoreply_disabled?: boolean | null;
    assigned_agent_id?: string | null;
    ai_handoff_summary?: string | null;
    ai_reply_count?: number | null;
    status?: string;
  },
  channels: AiChannelStatus[]
): AiChatState {
  const channel =
    conversation.whatsapp_channel_key ||
    conversation.channel ||
    'whatsapp_cloud';
  const profile =
    channels.find((entry) => entry.channel_keys.includes(channel)) ??
    channels.find((entry) =>
      entry.channel_keys.includes(channel.split(':', 1)[0])
    );
  if (!profile?.configured) return 'off';
  if (conversation.status === 'closed') return 'paused';
  if (conversation.ai_handoff_summary && conversation.ai_autoreply_disabled)
    return 'needs_human';
  if (conversation.ai_autoreply_disabled || conversation.assigned_agent_id)
    return 'paused';
  if (!profile.active) return 'off';
  if ((conversation.ai_reply_count ?? 0) >= profile.maxReplies)
    return 'needs_human';
  return 'active';
}
export const AI_CHAT_LABELS: Record<AiChatState, string> = {
  active: 'IA ativa',
  paused: 'IA pausada',
  needs_human: 'Intervenção humana',
  off: 'IA desativada',
};
