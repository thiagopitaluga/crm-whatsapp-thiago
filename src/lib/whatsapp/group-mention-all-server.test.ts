import { beforeEach, describe, expect, it, vi } from 'vitest';
const { connector, admin, eq, channel } = vi.hoisted(() => ({
  connector: vi.fn(),
  admin: vi.fn(),
  eq: vi.fn(),
  channel: vi.fn(),
}));
vi.mock('./qr-connector', () => ({ fetchQrConnector: connector }));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: admin }));
import { canMentionAllInGroups } from './group-mention-all-server';

describe('mention-all sender validation', () => {
  beforeEach(() => {
    const q = { select: vi.fn(), eq, maybeSingle: channel };
    q.select.mockReturnValue(q);
    eq.mockReturnValue(q);
    admin.mockReturnValue({ from: () => q });
    channel.mockResolvedValue({
      data: { evolution_instance_name: 'sender-a', channel_key: 'key-a' },
      error: null,
    });
    connector.mockResolvedValue(
      Response.json({
        member_tools_version: 1,
        groups: [
          { id: 'vip@g.us', is_admin: true },
          { id: 'other@g.us', is_admin: false },
        ],
      })
    );
  });
  it('checks the actual chosen sender and the current account', async () => {
    expect(
      await canMentionAllInGroups('account-a', ['vip@g.us'], 'number-a')
    ).toBe(true);
    expect(eq).toHaveBeenCalledWith('account_id', 'account-a');
    expect(eq).toHaveBeenCalledWith('id', 'number-a');
    expect(connector).toHaveBeenCalledWith(
      'account-a',
      'groups',
      {},
      { instanceName: 'sender-a', channelKey: 'key-a' }
    );
  });
  it('rejects an inaccessible sender without querying the provider', async () => {
    channel.mockResolvedValue({ data: null, error: null });
    expect(
      await canMentionAllInGroups('account-a', ['vip@g.us'], 'foreign-number')
    ).toBe(false);
    expect(connector).not.toHaveBeenCalled();
  });
  it('rejects non-admin groups and missing provider capabilities', async () => {
    expect(
      await canMentionAllInGroups(
        'account-a',
        ['vip@g.us', 'other@g.us'],
        'number-a'
      )
    ).toBe(false);
    connector.mockResolvedValue(
      Response.json({ groups: [{ id: 'vip@g.us', is_admin: true }] })
    );
    expect(await canMentionAllInGroups('account-a', ['vip@g.us'])).toBe(false);
  });
});
