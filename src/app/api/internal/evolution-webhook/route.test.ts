import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const mocks = vi.hoisted(() => ({
  ingest: vi.fn(),
  dispatch: vi.fn(),
  sendAi: vi.fn(),
  count: 2,
}));

vi.mock('@/lib/automations/engine', () => ({ runAutomationsForTrigger: mocks.dispatch }));
vi.mock('@/lib/ai/auto-reply', () => ({ dispatchInboundToAiReply: mocks.sendAi }));
vi.mock('@/lib/leads/ingest', () => ({ ingestExternalWhatsAppMessage: mocks.ingest }));
vi.mock('@/lib/attribution/click-tracking', () => ({ resolveInboundAttribution: vi.fn() }));
vi.mock('@/lib/attribution/ctwa-inbound', () => ({ recordEvolutionCtwaAttribution: vi.fn() }));
vi.mock('@/lib/broadcasts/evolution-actions', () => ({ applyEvolutionCampaignReply: vi.fn() }));
vi.mock('@/lib/whatsapp/qr-connector', () => ({
  isValidEvolutionWebhookSecret: () => true,
  getEvolutionInstanceName: () => 'account-instance',
  fetchEvolutionMediaBase64: vi.fn(),
}));
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => ({
      update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      select: () => ({
        eq: () => ({
          eq: () => Promise.resolve({ count: mocks.count, error: null }),
          maybeSingle: () => Promise.resolve({ data: table === 'accounts' ? { owner_user_id: 'owner' } : null, error: null }),
        }),
      }),
    }),
  }),
}));

import { POST } from './route';

const accountId = '1f72b801-6645-4c8e-9648-4588fd2d2363';

function request(id: string, message: Record<string, unknown>) {
  return new Request(`https://organizap.test/api/internal/evolution-webhook?account_id=${accountId}`, {
    method: 'POST',
    headers: { 'x-evolution-webhook-secret': 'test' },
    body: JSON.stringify({
      event: 'messages.upsert',
      instance: 'account-instance',
      data: { key: { remoteJid: '5511999999999@s.whatsapp.net', id, fromMe: false }, message },
    }),
  });
}

describe('Evolution inbound automation dispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.count = 2;
    mocks.ingest.mockResolvedValue({
      conversationId: 'conversation', contactId: 'contact',
      contactCreated: false, messageInserted: true,
    });
  });

  it('dispatches keyword and message triggers once for a newly stored inbound', async () => {
    const response = await POST(request('msg1', { conversation: 'quero comprar' }));
    expect(response.status).toBe(200);
    expect(mocks.dispatch.mock.calls.map(([input]) => input.triggerType)).toEqual([
      'new_message_received', 'keyword_match',
    ]);
    expect(mocks.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      accountId, contactId: 'contact',
      context: expect.objectContaining({ message_text: 'quero comprar', conversation_id: 'conversation' }),
    }));
  });

  it('ignores a replay so it cannot send the same automation twice', async () => {
    mocks.ingest.mockResolvedValueOnce({
      conversationId: 'conversation', contactId: 'contact',
      contactCreated: false, messageInserted: false,
    });
    await POST(request('msg1', { conversation: 'quero comprar' }));
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('routes button reply identifiers and first contact messages', async () => {
    mocks.count = 1;
    mocks.ingest.mockResolvedValueOnce({
      conversationId: 'conversation', contactId: 'contact',
      contactCreated: true, messageInserted: true,
    });
    await POST(request('msg2', {
      buttonsResponseMessage: { selectedButtonId: 'offer_yes', selectedDisplayText: 'Sim' },
    }));
    expect(mocks.dispatch.mock.calls.map(([input]) => input.triggerType)).toEqual([
      'new_contact_created', 'first_inbound_message',
      'new_message_received', 'keyword_match', 'interactive_reply',
    ]);
    expect(mocks.dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
      context: expect.objectContaining({ interactive_reply_id: 'offer_yes' }),
    }));
  });
});
