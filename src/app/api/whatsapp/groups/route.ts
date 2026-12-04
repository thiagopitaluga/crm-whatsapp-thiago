import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import {
  fetchQrConnector,
  QrConnectorConfigurationError,
} from '@/lib/whatsapp/qr-connector';

export const runtime = 'nodejs';
export const maxDuration = 120;

type ConnectorGroup = {
  id?: unknown;
  subject?: unknown;
  participant_count?: unknown;
  is_admin?: unknown;
  announcement?: unknown;
};

/** Lists only metadata for groups available to this account's QR session. */
export async function GET(request: Request) {
  try {
    const { accountId, userId, supabase } = await requireRole('agent');
    const params = new URL(request.url).searchParams;
    const channelId = params.get('channel_id');
    const forceRefresh = params.get('refresh') === '1';
    if (forceRefresh) {
      const limit = checkRateLimit(`group-refresh:${accountId}:${userId}`, { limit: 1, windowMs: 60_000 });
      if (!limit.success) return rateLimitResponse(limit);
    }
    if (channelId) {
      const { data: channel } = await supabase.from('whatsapp_channels')
        .select('evolution_instance_name,channel_key').eq('id', channelId)
        .eq('account_id', accountId).eq('provider', 'evolution').maybeSingle();
      if (!channel) return NextResponse.json({ error: 'Número não encontrado nesta conta.' }, { status: 404 });
      let response: Response;
      try {
        response = await fetchQrConnector(accountId, 'groups', { signal: AbortSignal.timeout(90_000) },
          { instanceName: channel.evolution_instance_name, channelKey: channel.channel_key });
      } catch (error) {
        console.error('[groups] channel sync failed:', error);
        return NextResponse.json({ error: 'O WhatsApp demorou para responder. Tente atualizar a lista de grupos novamente.' }, { status: 503 });
      }
      if (!response.ok) return unavailable(response.status);
      const payload = await response.json() as { groups?: ConnectorGroup[]; admin_detection_version?: number; member_tools_version?: number };
      const groups = (payload.groups ?? []).filter((row): row is ConnectorGroup & { id: string; subject: string } =>
        typeof row.id === 'string' && row.id.endsWith('@g.us') && typeof row.subject === 'string').map((row) => ({
          group_jid: row.id, subject: row.subject.trim().slice(0, 255) || 'Grupo sem nome',
          participant_count: typeof row.participant_count === 'number' ? row.participant_count : 0,
          is_admin: row.is_admin === true, announcement: typeof row.announcement === 'boolean' ? row.announcement : null,
        }));
      if (groups.length) await supabase.from('whatsapp_groups').upsert(groups.map((group) => ({
        ...group, account_id: accountId, last_seen_at: new Date().toISOString(),
      })), { onConflict: 'account_id,group_jid' });
      const { data: details } = groups.length ? await supabase.from('whatsapp_groups').select('group_jid,folder,labels,last_message_at')
        .eq('account_id', accountId).in('group_jid', groups.map((group) => group.group_jid)) : { data: [] };
      const byJid = new Map((details ?? []).map((row) => [row.group_jid, row]));
      return NextResponse.json({ groups: groups.map((group) => ({ ...group,
        folder: byJid.get(group.group_jid)?.folder ?? '', labels: byJid.get(group.group_jid)?.labels ?? [],
        last_message_at: byJid.get(group.group_jid)?.last_message_at ?? null,
      })), admin_filter_available: payload.admin_detection_version === 2,
        member_tools_available: payload.member_tools_version === 1 }, { headers: { 'cache-control': 'no-store' } });
    }
    const claim = forceRefresh ? { data: true, error: null } : await supabase.rpc(
      'claim_whatsapp_group_sync', { p_account_id: accountId }
    );
    if (claim.error) throw claim.error;
    if (!claim.data) {
      const { data: cached, error } = await supabase
        .from('whatsapp_groups')
        .select(
          'group_jid, subject, participant_count, is_admin, announcement, folder, labels, last_message_at'
        )
        .eq('account_id', accountId)
        .order('subject');
      if (error) throw error;
      return NextResponse.json(
        {
          groups: cached ?? [],
          warning:
            'Exibindo a última lista sincronizada. Aguarde alguns minutos para atualizar novamente.',
        },
        { headers: { 'cache-control': 'no-store' } }
      );
    }
    let response: Response;
    try {
      response = await fetchQrConnector(accountId, 'groups', { signal: AbortSignal.timeout(90_000) });
    } catch (error) {
      console.error('[groups] sync failed:', error);
      const { data: cached, error: cacheError } = await supabase
        .from('whatsapp_groups')
        .select('group_jid, subject, participant_count, is_admin, announcement, folder, labels, last_message_at')
        .eq('account_id', accountId).order('subject');
      if (!cacheError && cached?.length) return NextResponse.json({
        groups: cached,
        warning: 'O WhatsApp demorou para responder. Exibindo a última lista sincronizada; tente atualizar novamente.',
      }, { headers: { 'cache-control': 'no-store' } });
      return NextResponse.json({ error: 'O WhatsApp demorou para responder. Tente atualizar a lista de grupos novamente.' }, { status: 503 });
    }
    if (!response.ok) {
      const { data: cached } = await supabase
        .from('whatsapp_groups')
        .select(
          'group_jid, subject, participant_count, is_admin, announcement, folder, labels, last_message_at'
        )
        .eq('account_id', accountId)
        .order('subject');
      if (cached?.length)
        return NextResponse.json(
          {
            groups: cached,
            warning:
              'Não foi possível atualizar os grupos agora. A lista exibida é a última sincronizada.',
          },
          { headers: { 'cache-control': 'no-store' } }
        );
      return unavailable(response.status);
    }
    const payload = (await response.json()) as {
      groups?: ConnectorGroup[];
      admin_detection_version?: number;
      member_tools_version?: number;
    };
    const adminFilterAvailable = payload.admin_detection_version === 2;
    const memberToolsAvailable = payload.member_tools_version === 1;
    const groups = (payload.groups ?? [])
      .filter(
        (
          row
        ): row is Required<Pick<ConnectorGroup, 'id' | 'subject'>> &
          ConnectorGroup =>
          typeof row.id === 'string' &&
          row.id.endsWith('@g.us') &&
          typeof row.subject === 'string'
      )
      .map((row) => ({
        group_jid: row.id as string,
        subject:
          (row.subject as string).trim().slice(0, 255) || 'Grupo sem nome',
        participant_count:
          typeof row.participant_count === 'number' &&
          row.participant_count >= 0
            ? row.participant_count
            : 0,
        is_admin: row.is_admin === true,
        announcement:
          typeof row.announcement === 'boolean' ? row.announcement : null,
      }));

    // The directory is a cache for the schedule/audit UI. The authoritative
    // recipient check is repeated by the connector immediately before send.
    if (groups.length > 0) {
      const { error } = await supabase.from('whatsapp_groups').upsert(
        groups.map((group) => ({
          ...group,
          account_id: accountId,
          last_seen_at: new Date().toISOString(),
        })),
        { onConflict: 'account_id,group_jid' }
      );
      if (error)
        console.error('[groups] failed to cache directory:', error.message);
    }
    if (groups.length === 0) {
      return NextResponse.json(
        {
          groups: [],
          admin_filter_available: adminFilterAvailable,
          member_tools_available: memberToolsAvailable,
        },
        { headers: { 'cache-control': 'no-store' } }
      );
    }
    const { data: details } = await supabase
      .from('whatsapp_groups')
      .select('group_jid, folder, labels, last_message_at')
      .eq('account_id', accountId)
      .in(
        'group_jid',
        groups.map((group) => group.group_jid)
      );
    const byJid = new Map((details ?? []).map((row) => [row.group_jid, row]));
    return NextResponse.json(
      {
        admin_filter_available: adminFilterAvailable,
        member_tools_available: memberToolsAvailable,
        groups: groups.map((group) => ({
          ...group,
          folder: byJid.get(group.group_jid)?.folder ?? '',
          labels: byJid.get(group.group_jid)?.labels ?? [],
          last_message_at: byJid.get(group.group_jid)?.last_message_at ?? null,
        })),
      },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (error) {
    return handle(error);
  }
}

function unavailable(status: number) {
  return NextResponse.json(
    {
      error:
        status === 409
          ? 'Conecte o WhatsApp por QR para visualizar os grupos.'
          : 'Não foi possível carregar os grupos agora.',
    },
    { status: status === 409 ? 409 : 502 }
  );
}

function handle(error: unknown) {
  if (error instanceof QrConnectorConfigurationError) {
    return NextResponse.json(
      { error: 'O conector QR não está configurado neste ambiente.' },
      { status: 503 }
    );
  }
  return toErrorResponse(error);
}
