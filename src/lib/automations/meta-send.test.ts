import { expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const send = vi.hoisted(() => vi.fn());
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: send,
  engineSendInteractiveButtons: vi.fn(),
  engineSendInteractiveList: vi.fn(),
}));

import { engineSendText } from './meta-send';

it('uses the channel-aware sender for automation text', async () => {
  const args = {
    accountId: 'account', userId: 'author',
    conversationId: 'conversation', contactId: 'contact', text: 'Olá',
  };
  send.mockResolvedValueOnce({ whatsapp_message_id: 'evolution-message', message_id: 'stored' });
  expect(await engineSendText(args)).toMatchObject({ whatsapp_message_id: 'evolution-message' });
  expect(send).toHaveBeenCalledWith(args);
});
