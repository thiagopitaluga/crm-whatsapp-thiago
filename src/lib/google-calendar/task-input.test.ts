import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ role: vi.fn(), sync: vi.fn(), from: vi.fn(), insert: vi.fn(), update: vi.fn(), eq: vi.fn(), select: vi.fn(), single: vi.fn(), maybeSingle: vi.fn() }));
vi.mock('next/server', async () => ({ ...await vi.importActual('next/server'), after: vi.fn() }));
vi.mock('@/lib/auth/account', () => ({ requireRole: mocks.role, toErrorResponse: () => new Response('{}', { status: 403 }) }));
vi.mock('@/lib/google-calendar/tasks', () => ({ syncCalendarTask: mocks.sync, deleteCalendarTask: vi.fn() }));
import { POST, PATCH } from '@/app/api/tasks/route';

const body = { title: 'Revisar planejamento', due_at: '2026-12-01T15:00:00Z' };
const request = (input: unknown) => new Request('https://organizap.tpxdigital.com/api/tasks', { method: 'POST', body: JSON.stringify(input) });

describe('Optional task contact', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const query = { insert: mocks.insert, update: mocks.update, select: mocks.select, eq: mocks.eq, single: mocks.single, maybeSingle: mocks.maybeSingle };
    for (const method of [mocks.from, mocks.insert, mocks.update, mocks.select, mocks.eq]) method.mockReturnValue(query);
    mocks.single.mockResolvedValue({ data: { id: 'task-a', account_id: 'account-a', contact_id: null, ...body }, error: null });
    mocks.role.mockResolvedValue({ accountId: 'account-a', userId: 'user-a', supabase: { from: mocks.from } });
    mocks.sync.mockResolvedValue('synced');
  });
  it('creates and synchronizes a task with no contact or deal', async () => {
    const response = await POST(request(body));
    expect(response.status).toBe(200);
    expect(mocks.insert).toHaveBeenCalledWith(expect.objectContaining({ account_id: 'account-a', user_id: 'user-a', contact_id: null, deal_id: null }));
    expect(mocks.sync).toHaveBeenCalledWith(expect.objectContaining({ contact_id: null }));
    expect(mocks.from).not.toHaveBeenCalledWith('contacts');
  });
  it('clears the linked deal when removing a lead from an existing task', async () => {
    expect((await PATCH(request({ id: 'task-a', contact_id: null }))).status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({ contact_id: null, deal_id: null, google_calendar_sync_status: 'pending' });
    expect(mocks.eq).toHaveBeenCalledWith('account_id', 'account-a');
  });
  it('still rejects a contact outside this account', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null });
    expect((await POST(request({ ...body, contact_id: 'foreign-contact' }))).status).toBe(400);
    expect(mocks.eq).toHaveBeenCalledWith('account_id', 'account-a');
    expect(mocks.insert).not.toHaveBeenCalled();
  });
  it('retains required title and due date validation', async () => {
    expect((await POST(request({ title: 'Task' }))).status).toBe(400);
    expect((await POST(request({ due_at: body.due_at }))).status).toBe(400);
    expect((await POST(request({ ...body, due_at: 'invalid' }))).status).toBe(400);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
