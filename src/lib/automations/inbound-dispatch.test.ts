import { beforeEach, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const dispatch = vi.hoisted(() => vi.fn())
vi.mock('./engine', () => ({ runAutomationsForTrigger: dispatch }))
import { dispatchIngestedWhatsAppAutomations } from './inbound-dispatch'

const result = { contactId: 'contact', contactCreated: false, conversationId: 'conversation', dealId: null, messageInserted: true }
const db = {
  from: () => ({ select: () => ({ eq: () => ({ eq: () => Promise.resolve({ count: 1, error: null }) }) }) }),
} as unknown as SupabaseClient

beforeEach(() => dispatch.mockClear())

it('dispatches every supported inbound trigger within the supplied account', async () => {
  await dispatchIngestedWhatsAppAutomations(db, 'account', result, 'inbound', 'preço', 'button-1')
  expect(dispatch.mock.calls.map(([input]) => input.triggerType)).toEqual([
    'first_inbound_message', 'new_message_received', 'keyword_match', 'interactive_reply',
  ])
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
    accountId: 'account', contactId: 'contact', context: expect.objectContaining({ interactive_reply_id: 'button-1' }),
  }))
})

it('never fires for a replay or an outbound message', async () => {
  await dispatchIngestedWhatsAppAutomations(db, 'account', { ...result, messageInserted: false }, 'inbound', 'preço')
  await dispatchIngestedWhatsAppAutomations(db, 'account', result, 'outbound', 'preço')
  expect(dispatch).not.toHaveBeenCalled()
})
