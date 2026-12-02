import { describe, expect, it } from 'vitest';
import { resolveAiChatStatus } from './chat-status';
const channels = [
  {
    channel_keys: ['whatsapp_evolution'],
    configured: true,
    active: true,
    maxReplies: 3,
  },
];
const conversation = {
  whatsapp_channel_key: 'whatsapp_evolution:123',
  status: 'open',
  ai_reply_count: 0,
};
describe('conversation AI status', () => {
  it('shows active only when the routed agent can automatically respond', () => {
    expect(resolveAiChatStatus(conversation, channels)).toBe('active');
    expect(
      resolveAiChatStatus(conversation, [{ ...channels[0], active: false }])
    ).toBe('off');
    expect(resolveAiChatStatus(conversation, [])).toBe('off');
  });
  it('shows paused for takeover, assignment and a closed conversation', () => {
    expect(
      resolveAiChatStatus(
        { ...conversation, ai_autoreply_disabled: true },
        channels
      )
    ).toBe('paused');
    expect(
      resolveAiChatStatus(
        { ...conversation, assigned_agent_id: 'human' },
        channels
      )
    ).toBe('paused');
    expect(
      resolveAiChatStatus({ ...conversation, status: 'closed' }, channels)
    ).toBe('paused');
  });
  it('flags handoffs and exhausted reply budgets for human intervention', () => {
    expect(
      resolveAiChatStatus(
        {
          ...conversation,
          ai_autoreply_disabled: true,
          ai_handoff_summary: 'Precisa de uma pessoa',
          assigned_agent_id: 'human',
        },
        channels
      )
    ).toBe('needs_human');
    expect(
      resolveAiChatStatus({ ...conversation, ai_reply_count: 3 }, channels)
    ).toBe('needs_human');
  });
  it('honors an exact channel override before a generic profile', () => {
    expect(
      resolveAiChatStatus(conversation, [
        ...channels,
        {
          ...channels[0],
          channel_keys: ['whatsapp_evolution:123'],
          active: false,
        },
      ])
    ).toBe('off');
  });
});
