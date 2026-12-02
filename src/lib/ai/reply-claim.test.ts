import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { claimPendingAiReply } from './reply-claim';
function database(
  sender = 'customer',
  exists = true,
  duplicate = false,
  cancelled = false,
  type = 'text'
) {
  const insert = vi
    .fn()
    .mockResolvedValue({ error: duplicate ? { code: '23505' } : null });
  const from = (table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      insert,
      update: () => chain,
      maybeSingle: async () => ({
        data:
          table === 'conversations'
            ? exists
              ? { id: 'conversation' }
              : null
            : table === 'messages'
              ? {
                  id: 'source',
                  sender_type: sender,
                  content_type: type,
                  content_text: 'Oi',
                }
              : cancelled
                ? { source_message_id: 'source' }
                : null,
        error: null,
      }),
    };
    return chain;
  };
  return { db: { from } as unknown as SupabaseClient, insert };
}
describe('AI reply deduplication', () => {
  it('claims a pending inbound exactly once', async () => {
    const { db, insert } = database();
    expect(await claimPendingAiReply(db, 'account', 'conversation')).toBe(
      'source'
    );
    expect(insert).toHaveBeenCalledWith({
      conversation_id: 'conversation',
      source_message_id: 'source',
      account_id: 'account',
    });
  });
  it('does not resend an in-progress or completed reply', async () => {
    expect(
      await claimPendingAiReply(
        database('customer', true, true).db,
        'account',
        'conversation'
      )
    ).toBeNull();
  });
  it('allows a safe cancelled-before-send reply to be requested again', async () => {
    expect(
      await claimPendingAiReply(
        database('customer', true, true, true).db,
        'account',
        'conversation'
      )
    ).toBe('source');
  });
  it('does not reply to an already answered thread or an unavailable audio transcription', async () => {
    for (const setup of [
      database('agent'),
      database('bot'),
      database('customer', true, false, false, 'audio'),
      database('customer', false),
    ]) {
      expect(
        await claimPendingAiReply(setup.db, 'account', 'conversation')
      ).toBeNull();
      expect(setup.insert).not.toHaveBeenCalled();
    }
  });
});
