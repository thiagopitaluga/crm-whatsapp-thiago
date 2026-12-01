import type { SupabaseClient } from '@supabase/supabase-js'
import type { IngestLeadResult } from '@/lib/leads/ingest'
import { runAutomationsForTrigger } from './engine'

/** Shared fan-out for trusted non-Cloud WhatsApp connectors. */
export async function dispatchIngestedWhatsAppAutomations(
  db: SupabaseClient,
  accountId: string,
  result: IngestLeadResult | null,
  direction: 'inbound' | 'outbound',
  messageText: string,
  interactiveReplyId?: string | null,
): Promise<void> {
  if (direction !== 'inbound' || !result?.messageInserted) return
  const { count, error } = await db.from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', result.conversationId)
    .eq('sender_type', 'customer')
  if (error) console.error('[automations] first inbound check failed:', error)
  const context = {
    conversation_id: result.conversationId,
    message_text: messageText,
    interactive_reply_id: interactiveReplyId ?? undefined,
  }
  const triggers = [
    ...(result.contactCreated ? ['new_contact_created'] as const : []),
    ...(!error && count === 1 ? ['first_inbound_message'] as const : []),
    'new_message_received',
    'keyword_match',
    ...(interactiveReplyId ? ['interactive_reply'] as const : []),
  ] as const
  for (const triggerType of triggers)
    await runAutomationsForTrigger({ accountId, triggerType, contactId: result.contactId, context })
}
