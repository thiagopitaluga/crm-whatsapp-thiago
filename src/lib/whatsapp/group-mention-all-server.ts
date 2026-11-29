import { fetchQrConnector } from './qr-connector';
import { supabaseAdmin } from '@/lib/ai/admin-client';

/** Recheck live group ownership before scheduling an @todos campaign. */
export async function canMentionAllInGroups(
  accountId: string,
  groupJids: string[],
  senderChannelId?: string | null
): Promise<boolean> {
  let channelOptions;
  if (senderChannelId) {
    const { data: channel, error } = await supabaseAdmin()
      .from('whatsapp_channels')
      .select('evolution_instance_name,channel_key')
      .eq('account_id', accountId)
      .eq('id', senderChannelId)
      .eq('provider', 'evolution')
      .maybeSingle();
    if (error || !channel) return false;
    channelOptions = {
      instanceName: channel.evolution_instance_name,
      channelKey: channel.channel_key,
    };
  }
  const response = await fetchQrConnector(
    accountId,
    'groups',
    {},
    channelOptions
  );
  if (!response.ok) return false;
  const payload = (await response.json()) as {
    member_tools_version?: unknown;
    groups?: Array<{ id?: unknown; is_admin?: unknown }>;
  };
  if (payload.member_tools_version !== 1 || !Array.isArray(payload.groups))
    return false;
  const administered = new Set(
    payload.groups
      .filter(
        (group) => group.is_admin === true && typeof group.id === 'string'
      )
      .map((group) => group.id as string)
  );
  return groupJids.every((jid) => administered.has(jid));
}
