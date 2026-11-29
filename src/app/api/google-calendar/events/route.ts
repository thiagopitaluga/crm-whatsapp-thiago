import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account';
import { validateEventInput } from '@/lib/google-calendar/event-input';
import { calendarEventsPath, getCalendarConnection, googleCalendarRequest, listWritableCalendars } from '@/lib/google-calendar/client';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const ctx = await getCurrentAccount();
    const connection = await getCalendarConnection(ctx.accountId);
    if (!connection || connection.status !== 'connected') return NextResponse.json({ events: [] });
    const calendarId = request.nextUrl.searchParams.get('calendar_id') || connection.calendar_id || 'primary';
    if (request.nextUrl.searchParams.has('calendar_id')) {
      const calendars = await listWritableCalendars(connection);
      if (!calendars.some((calendar) => calendar.id === calendarId || (calendarId === 'primary' && calendar.primary))) {
        return NextResponse.json({ error: 'Agenda indisponível nesta conexão.' }, { status: 400 });
      }
    }
    const from = new Date(request.nextUrl.searchParams.get('from') || '');
    const to = new Date(request.nextUrl.searchParams.get('to') || '');
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to.getTime() <= from.getTime() || to.getTime() - from.getTime() > 62 * 86_400_000) {
      return NextResponse.json({ error: 'Período inválido' }, { status: 400 });
    }
    const params = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
    const response = await googleCalendarRequest(connection, `${calendarEventsPath(calendarId)}?${params}`);
    if (!response.ok) throw new Error(`Google events: ${response.status}`);
    const payload = (await response.json()) as { items?: { id: string; summary?: string; htmlLink?: string; hangoutLink?: string; start?: { dateTime?: string; date?: string }; extendedProperties?: { private?: { organizap_task_id?: string } } }[] };
    return NextResponse.json({ events: (payload.items ?? []).filter((event) => !event.extendedProperties?.private?.organizap_task_id).map((event) => ({
      id: event.id,
      title: event.summary || 'Evento',
      starts_at: event.start?.dateTime || event.start?.date || null,
      url: event.htmlLink || null,
      meet_url: event.hangoutLink || null,
    })) });
  } catch (error) { return toErrorResponse(error); }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    let input;
    try { input = validateEventInput(await request.json()); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Evento inválido.' }, { status: 400 }); }
    const connection = await getCalendarConnection(ctx.accountId);
    if (!connection || connection.status !== 'connected') return NextResponse.json({ error: 'Conecte o Google Agenda em Conexões → Google Agenda antes de agendar.' }, { status: 409 });
    const calendarId = input.calendarId || connection.calendar_id || 'primary';
    if (input.calendarId) {
      const calendars = await listWritableCalendars(connection);
      if (!calendars.some((calendar) => calendar.id === calendarId || (calendarId === 'primary' && calendar.primary))) {
        return NextResponse.json({ error: 'Selecione uma agenda com permissão de edição nesta conexão.' }, { status: 400 });
      }
    }
    let contactDetails = '';
    if (input.contactId) {
      const { data, error } = await ctx.supabase.from('contacts').select('id,name,phone').eq('id', input.contactId).eq('account_id', ctx.accountId).maybeSingle();
      if (error || !data) return NextResponse.json({ error: 'Contato não encontrado nesta conta.' }, { status: 400 });
      contactDetails = `Contato no Organizap: ${data.name || ''}\nTelefone: ${data.phone || ''}`;
    }
    // Stable, account-scoped IDs prevent duplicate events and invitations on retries.
    const id = `org${createHash('sha256').update(`${ctx.accountId}:${input.requestId}`).digest('hex')}`;
    const path = calendarEventsPath(calendarId);
    let response = await googleCalendarRequest(connection, `${path}/${id}`);
    if (response.status === 404) {
      response = await googleCalendarRequest(connection, `${path}?conferenceDataVersion=1&sendUpdates=${input.attendees?.length ? 'all' : 'none'}`, {
        method: 'POST',
        body: JSON.stringify({
          id,
          summary: input.title,
          description: [input.description, contactDetails].filter(Boolean).join('\n\n'),
          location: input.location,
          start: { dateTime: input.startsAt, timeZone: input.timeZone },
          end: { dateTime: input.endsAt, timeZone: input.timeZone },
          attendees: input.attendees?.map((email) => ({ email })),
          ...(input.createMeet ? { conferenceData: { createRequest: { requestId: id, conferenceSolutionKey: { type: 'hangoutsMeet' } } } } : {}),
          extendedProperties: { private: { organizap_account_id: ctx.accountId, ...(input.contactId ? { organizap_contact_id: input.contactId } : {}) } },
        }),
      });
      if (response.status === 409) response = await googleCalendarRequest(connection, `${path}/${id}`);
    }
    if (!response.ok) {
      console.error('[google-calendar] create event failed:', response.status);
      return NextResponse.json({ error: response.status === 400 && input.createMeet ? 'Esta agenda não permitiu gerar o Google Meet. Selecione uma agenda compatível ou crie um evento sem videochamada.' : 'O Google não conseguiu criar o evento. Confira a conexão e a permissão de edição da agenda.' }, { status: 502 });
    }
    const event = await response.json() as { id: string; htmlLink?: string; hangoutLink?: string; conferenceData?: { createRequest?: { status?: { statusCode?: string } } } };
    return NextResponse.json({ event: { id: event.id, url: event.htmlLink || null, meet_url: event.hangoutLink || null, meet_status: event.conferenceData?.createRequest?.status?.statusCode || null } });
  } catch (error) { return toErrorResponse(error); }
}
