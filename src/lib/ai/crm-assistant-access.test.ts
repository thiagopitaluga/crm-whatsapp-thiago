import { beforeEach, describe, it, expect, vi } from 'vitest';
const h = vi.hoisted(() => ({
  auth: vi.fn(),
  row: { data: { agents_can_view_inbox_messages: false }, error: null },
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.auth,
  ForbiddenError: class extends Error {
    status = 403;
  },
}));
import { assistantAccount } from './crm-assistant-access';
beforeEach(() => {
  vi.clearAllMocks();
  const q: Record<string, unknown> = {};
  for (const name of ['select', 'eq']) q[name] = () => q;
  q.single = async () => h.row;
  h.auth.mockResolvedValue({
    accountId: 'current',
    role: 'agent',
    supabase: { from: () => q },
  });
});
describe('CRM assistant message visibility', () => {
  it('requires an authenticated agent role', async () => {
    h.auth.mockRejectedValue(new Error('Unauthorized'));
    await expect(assistantAccount()).rejects.toThrow('Unauthorized');
    expect(h.auth).toHaveBeenCalledWith('agent');
  });
  it('does not expose conversation data when inbox access is disabled', async () => {
    await expect(assistantAccount()).rejects.toMatchObject({ status: 403 });
  });
  it('allows an agent after account message access is enabled', async () => {
    h.row.data.agents_can_view_inbox_messages = true;
    await expect(assistantAccount()).resolves.toMatchObject({
      accountId: 'current',
    });
    h.row.data.agents_can_view_inbox_messages = false;
  });
  it('allows an account administrator to consult their own account', async () => {
    h.auth.mockResolvedValue({ accountId: 'current', role: 'admin' });
    await expect(assistantAccount()).resolves.toMatchObject({
      accountId: 'current',
    });
  });
});
