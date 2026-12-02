import type { SupabaseClient } from '@supabase/supabase-js';

export async function claimPendingAiReply(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  options: { retryHandoff?: boolean } = {}
) {
  const { data: conversation, error: conversationError } = await db
    .from('conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (conversationError) throw conversationError;
  if (!conversation) return null;
  const { data: message, error } = await db
    .from('messages')
    .select('id,sender_type,content_type,content_text')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (
    !message ||
    message.sender_type !== 'customer' ||
    message.content_type !== 'text' ||
    !message.content_text?.trim()
  )
    return null;
  const { error: claimError } = await db.from('ai_reply_claims').insert({
    conversation_id: conversationId,
    source_message_id: message.id,
    account_id: accountId,
  });
  if (claimError?.code === '23505') {
    const { data: recovered, error: recoveryError } = await db
      .from('ai_reply_claims')
      .update({ status: 'processing', updated_at: new Date().toISOString() })
      .eq('conversation_id', conversationId)
      .eq('source_message_id', message.id)
      .in(
        'status',
        options.retryHandoff ? ['cancelled', 'handoff'] : ['cancelled']
      )
      .select('source_message_id')
      .maybeSingle();
    if (recoveryError) throw recoveryError;
    return recovered ? (message.id as string) : null;
  }
  if (claimError) throw claimError;
  return message.id as string;
}

export async function finishAiReply(
  db: SupabaseClient,
  conversationId: string,
  sourceMessageId: string,
  status: 'sent' | 'handoff' | 'failed' | 'cancelled'
) {
  const { error } = await db
    .from('ai_reply_claims')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('conversation_id', conversationId)
    .eq('source_message_id', sourceMessageId);
  if (error)
    console.error('[ai reply claim] status update failed:', error.code);
}
