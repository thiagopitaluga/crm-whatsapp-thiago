import type { SupabaseClient } from '@supabase/supabase-js';
import {
  fetchEvolutionRecentMessages,
  getEvolutionInstanceName,
} from '@/lib/whatsapp/qr-connector';

export function normalizeSyncedMessage(
  record: Record<string, unknown>,
  phone: string,
  conversationId: string,
  now = Date.now()
) {
  const key = record.key as Record<string, unknown> | undefined;
  const candidates = [key?.remoteJid, key?.remoteJidAlt].filter(
    (value): value is string => typeof value === 'string'
  );
  const number = phone.replace(/\D/g, '');
  if (
    !key ||
    typeof key.id !== 'string' ||
    !key.id ||
    !candidates.includes(number + '@s.whatsapp.net')
  )
    return null;
  const created = Number(record.messageTimestamp) * 1000;
  if (
    !Number.isFinite(created) ||
    created > now + 300_000 ||
    created < now - 86400_000
  )
    return null;
  let body = record.message as Record<string, unknown> | undefined;
  for (let i = 0; i < 5 && body; i++) {
    const wrapper = (body.ephemeralMessage ||
      body.viewOnceMessage ||
      body.viewOnceMessageV2) as
      { message?: Record<string, unknown> } | undefined;
    if (!wrapper?.message) break;
    body = wrapper.message;
  }
  if (!body) return null;
  const text =
    typeof body.conversation === 'string'
      ? body.conversation
      : (body.extendedTextMessage as { text?: string } | undefined)?.text;
  // Media requires the original webhook's secure media upload. Never replace it with a stub.
  if (typeof text !== 'string' || !text.trim()) return null;
  const status = String(record.status ?? '').toUpperCase();
  return {
    conversation_id: conversationId,
    message_id: key.id,
    sender_type: key.fromMe === true ? 'agent' : 'customer',
    content_type: 'text',
    content_text: text.trim(),
    status:
      key.fromMe !== true
        ? 'delivered'
        : status === 'READ' || status === '4'
          ? 'read'
          : status === 'DELIVERY_ACK' || status === '3'
            ? 'delivered'
            : 'sent',
    created_at: new Date(created).toISOString(),
  };
}

export async function syncEvolutionConversation(
  db: SupabaseClient,
  accountId: string,
  conversationId: string
) {
  const { data: conversation, error } = await db
    .from('conversations')
    .select('id,contact_id,channel,whatsapp_channel_key')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  if (!conversation) throw Error('Conversa não encontrada nesta conta.');
  const channel =
    conversation.whatsapp_channel_key || conversation.channel || '';
  if (!channel.startsWith('whatsapp_evolution')) return { imported: 0 };
  const [contact, connection] = await Promise.all([
    db
      .from('contacts')
      .select('phone')
      .eq('id', conversation.contact_id)
      .eq('account_id', accountId)
      .maybeSingle(),
    db
      .from('whatsapp_channels')
      .select('evolution_instance_name')
      .eq('account_id', accountId)
      .eq('channel_key', channel)
      .maybeSingle(),
  ]);
  if (contact.error) throw contact.error;
  if (connection.error) throw connection.error;
  if (!contact.data?.phone)
    throw Error('Contato sem telefone para sincronizar.');
  const instance =
    connection.data?.evolution_instance_name ||
    (channel === 'whatsapp_evolution'
      ? getEvolutionInstanceName(accountId)
      : null);
  if (!instance)
    throw Error(
      'A conexão desta conversa não foi encontrada. Confira em Conexões.'
    );
  const records = await fetchEvolutionRecentMessages(
    accountId,
    contact.data.phone,
    instance
  );
  const rows = records
    .map((record) =>
      normalizeSyncedMessage(record, contact.data!.phone, conversationId)
    )
    .filter((row) => row !== null);
  if (!rows.length) return { imported: 0 };
  const { data: inserted, error: insertError } = await db
    .from('messages')
    .upsert(rows, {
      onConflict: 'conversation_id,message_id',
      ignoreDuplicates: true,
    })
    .select('id');
  if (insertError) throw insertError;
  const { data: latest, error: latestError } = await db
    .from('messages')
    .select('content_text,created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestError) throw latestError;
  if (latest) {
    const { error: updateError } = await db
      .from('conversations')
      .update({
        last_message_text: latest.content_text,
        last_message_at: latest.created_at,
      })
      .eq('id', conversationId)
      .eq('account_id', accountId);
    if (updateError) throw updateError;
  }
  return { imported: inserted?.length ?? 0 };
}
