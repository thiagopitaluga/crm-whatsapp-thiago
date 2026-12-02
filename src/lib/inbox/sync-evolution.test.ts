import { describe, expect, it } from 'vitest';
import { normalizeSyncedMessage } from './sync-evolution';
const now = Date.now();
const record = {
  key: {
    id: 'provider-id',
    fromMe: false,
    remoteJid: '5511926106858@s.whatsapp.net',
  },
  messageTimestamp: Math.floor(now / 1000),
  message: { conversation: 'Mensagem recebida' },
};
describe('scoped Evolution conversation refresh', () => {
  it('keeps the real message timestamp and provider ID for deduplication', () => {
    expect(
      normalizeSyncedMessage(record, '+5511926106858', 'conversation', now)
    ).toMatchObject({
      conversation_id: 'conversation',
      message_id: 'provider-id',
      sender_type: 'customer',
      content_text: 'Mensagem recebida',
      status: 'delivered',
    });
  });
  it('never imports another contact or older history during refresh', () => {
    expect(
      normalizeSyncedMessage(record, '+5511999999999', 'conversation', now)
    ).toBeNull();
    expect(
      normalizeSyncedMessage(
        { ...record, messageTimestamp: Math.floor((now - 86401_000) / 1000) },
        '+5511926106858',
        'conversation',
        now
      )
    ).toBeNull();
  });
  it('recognizes LID alternate numbers and ephemeral texts', () => {
    const input = {
      ...record,
      key: {
        ...record.key,
        remoteJid: '123@lid',
        remoteJidAlt: record.key.remoteJid,
      },
      message: {
        ephemeralMessage: {
          message: { extendedTextMessage: { text: 'Oi de novo' } },
        },
      },
    };
    expect(
      normalizeSyncedMessage(input, '+5511926106858', 'conversation', now)
        ?.content_text
    ).toBe('Oi de novo');
  });
  it('does not replace an audio file with an unavailable media placeholder', () => {
    expect(
      normalizeSyncedMessage(
        {
          ...record,
          message: { audioMessage: { url: 'encrypted-provider-url' } },
        },
        '+5511926106858',
        'conversation',
        now
      )
    ).toBeNull();
  });
});
