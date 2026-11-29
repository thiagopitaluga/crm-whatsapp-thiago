import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  request: vi.fn(),
  from: vi.fn(),
  ensure: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
}));
vi.mock('./client', () => ({
  getCalendarConnection: mocks.connection,
  googleCalendarRequest: mocks.request,
  calendarEventsPath: (id: string) => `/calendars/${id}/events`,
  calendarAdmin: () => ({ from: mocks.from }),
}));
vi.mock('./state', () => ({ ensureCalendarSyncState: mocks.ensure }));
import { deleteCalendarTask, syncCalendarTask } from './tasks';

const task = {
  id: 'abc-def',
  account_id: 'account-a',
  contact_id: null,
  title: 'Visita',
  description: null,
  due_at: '2026-12-02T15:00:00Z',
  status: 'open',
  google_calendar_event_id: 'event-a',
  google_calendar_id: 'original-calendar',
  google_calendar_etag: 'known-etag',
  updated_at: '2026-11-29T12:00:00Z',
  google_calendar_start: { dateTime: '2026-12-01T15:00:00Z' },
  google_calendar_end: { dateTime: '2026-12-01T16:00:00Z' },
};
describe('Outgoing calendar synchronization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    const query = {
      update: mocks.update,
      eq: mocks.eq,
      select: vi.fn(),
      maybeSingle: vi.fn(),
    };
    for (const method of [mocks.from, mocks.update, mocks.eq])
      method.mockReturnValue(query);
    // Pending claims return the current task; metadata writes return an affected row.
    query.select.mockReturnValue({
      maybeSingle: query.maybeSingle,
      then: (resolve: (result: unknown) => unknown) =>
        Promise.resolve({ data: [{ id: task.id }], error: null }).then(resolve),
    });
    query.maybeSingle.mockResolvedValue({ data: task, error: null });
    mocks.connection.mockResolvedValue({
      account_id: 'account-a',
      calendar_id: 'new-default',
      status: 'connected',
    });
    mocks.request.mockResolvedValue(Response.json({ etag: 'new-etag' }));
  });
  it('keeps the original calendar, duration, and an optimistic Google version guard', async () => {
    expect(await syncCalendarTask(task)).toBe('synced');
    const [, path, init] = mocks.request.mock.calls[0];
    expect(path).toBe('/calendars/original-calendar/events/event-a');
    expect(init.headers).toEqual({ 'If-Match': 'known-etag' });
    const event = JSON.parse(init.body);
    expect(event.start.dateTime).toBe('2026-12-02T15:00:00.000Z');
    expect(event.end.dateTime).toBe('2026-12-02T16:00:00.000Z');
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({
        google_calendar_etag: 'new-etag',
        google_calendar_sync_status: 'synced',
      })
    );
    expect(mocks.from).not.toHaveBeenCalledWith('contacts');
  });
  it.each([404, 410, 412])(
    'does not recreate or blindly overwrite an existing event after Google returns %s',
    async (status) => {
      mocks.request.mockResolvedValue(new Response('{}', { status }));
      await expect(syncCalendarTask(task)).rejects.toThrow(String(status));
      expect(mocks.request).toHaveBeenCalledTimes(1);
      expect(mocks.request.mock.calls[0][2].method).toBe('PATCH');
    }
  );
  it('deletes from the originally linked calendar and accepts already-deleted events', async () => {
    mocks.request.mockResolvedValue(new Response('{}', { status: 410 }));
    await expect(deleteCalendarTask(task)).resolves.toBeUndefined();
    expect(mocks.request.mock.calls[0][1]).toContain('original-calendar');
    expect(mocks.request.mock.calls[0][2].method).toBe('DELETE');
  });
});
