import { beforeEach, describe, expect, it, vi } from 'vitest';
import { validateEventInput } from './event-input';

const mocks = vi.hoisted(() => ({ role: vi.fn(), connection: vi.fn(), request: vi.fn(), calendars: vi.fn() }));
vi.mock('@/lib/auth/account', () => ({ requireRole: mocks.role, getCurrentAccount: mocks.role, toErrorResponse: () => new Response('{}', { status: 403 }) }));
vi.mock('@/lib/google-calendar/client', () => ({ getCalendarConnection: mocks.connection, googleCalendarRequest: mocks.request, listWritableCalendars: mocks.calendars, calendarEventsPath: (id: string) => `/calendars/${id}/events` }));
import { POST } from '@/app/api/google-calendar/events/route';

const valid = { requestId: 'b10503e8-de9e-4602-9bb7-ddf791a3f383', title: 'Apresentação', startsAt: '2026-12-01T12:00:00-03:00', endsAt: '2026-12-01T12:30:00-03:00', timeZone: 'America/Sao_Paulo', createMeet: true };
const request = (body: unknown) => new Request('https://organizap.tpxdigital.com/api/google-calendar/events', { method: 'POST', body: JSON.stringify(body) });

describe('Google Calendar event creation', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.role.mockResolvedValue({ accountId: 'account-a', supabase: {} });
    mocks.connection.mockResolvedValue({ calendar_id: 'chosen-calendar', status: 'connected' });
    mocks.calendars.mockResolvedValue([{ id: 'another-calendar', name: 'Reuniões' }]);
  });
  it('preserves the instant supplied by the local timezone and rejects inverted dates', () => {
    expect(validateEventInput(valid).startsAt).toBe('2026-12-01T15:00:00.000Z');
    expect(() => validateEventInput({ ...valid, endsAt: valid.startsAt })).toThrow('término');
    expect(() => validateEventInput({ ...valid, timeZone: 'invalid' })).toThrow('Fuso');
    expect(() => validateEventInput({ ...valid, attendees: ['invalid-email'] })).toThrow('e-mails');
  });
  it('requires an authorized role before attempting Google access', async () => {
    mocks.role.mockRejectedValue(new Error('Forbidden'));
    expect((await POST(request(valid))).status).toBe(403);
    expect(mocks.connection).not.toHaveBeenCalled();
  });
  it('creates Meet in the selected calendar and sends invites only to supplied guests', async () => {
    mocks.request.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    mocks.request.mockResolvedValueOnce(Response.json({ id: 'created', htmlLink: 'https://calendar.google.com/event', hangoutLink: 'https://meet.google.com/test' }));
    const response = await POST(request({ ...valid, attendees: ['guest@example.com'] }));
    expect(response.status).toBe(200);
    const [connection, path, init] = mocks.request.mock.calls[1];
    expect(connection.calendar_id).toBe('chosen-calendar');
    expect(path).toContain('conferenceDataVersion=1&sendUpdates=all');
    const event = JSON.parse(init.body);
    expect(event.conferenceData.createRequest.conferenceSolutionKey.type).toBe('hangoutsMeet');
    expect(event.attendees).toEqual([{ email: 'guest@example.com' }]);
    expect(event.start).toEqual({ dateTime: '2026-12-01T15:00:00.000Z', timeZone: 'America/Sao_Paulo' });
  });
  it('returns an existing event on retry without sending invitations again', async () => {
    mocks.request.mockResolvedValue(Response.json({ id: 'already-created', htmlLink: 'https://calendar.google.com/event' }));
    expect((await POST(request(valid))).status).toBe(200);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(mocks.request.mock.calls[0][1]).toMatch(/chosen-calendar\/events\/org[0-9a-f]{64}$/);
  });
  it('never sends contact information from another account to Google', async () => {
    const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }) };
    query.select.mockReturnValue(query); query.eq.mockReturnValue(query);
    mocks.role.mockResolvedValue({ accountId: 'account-a', supabase: { from: () => query } });
    expect((await POST(request({ ...valid, contactId: 'contact-from-another-account' }))).status).toBe(400);
    expect(query.eq).toHaveBeenCalledWith('account_id', 'account-a');
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it('stops gracefully when Google is disconnected', async () => {
    mocks.connection.mockResolvedValue(null);
    expect((await POST(request(valid))).status).toBe(409);
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it('uses the per-event calendar without changing the connection default', async () => {
    mocks.request.mockResolvedValueOnce(new Response('{}', { status: 404 }));
    mocks.request.mockResolvedValueOnce(Response.json({ id: 'created' }));
    expect((await POST(request({ ...valid, calendarId: 'another-calendar' }))).status).toBe(200);
    expect(mocks.request.mock.calls[1][1]).toContain('/calendars/another-calendar/events?');
    expect(mocks.request.mock.calls[1][0].calendar_id).toBe('chosen-calendar');
  });
  it('rejects a calendar not writable by the connected account before sending data', async () => {
    expect((await POST(request({ ...valid, calendarId: 'unavailable-calendar' }))).status).toBe(400);
    expect(mocks.request).not.toHaveBeenCalled();
    expect(() => validateEventInput({ ...valid, calendarId: '  ' })).toThrow('Agenda');
  });
});
