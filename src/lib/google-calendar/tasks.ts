import {
  calendarAdmin,
  calendarEventsPath,
  getCalendarConnection,
  googleCalendarRequest,
} from './client';
import { ensureCalendarSyncState } from './state';
import { eventStartInstant, type GoogleEventTime } from './inbound';

type CalendarTask = {
  id: string;
  account_id: string;
  contact_id: string | null;
  title: string;
  description: string | null;
  due_at: string;
  status: string;
  google_calendar_event_id: string | null;
  google_calendar_id?: string | null;
  google_calendar_etag?: string | null;
  google_calendar_start?: GoogleEventTime | null;
  google_calendar_end?: GoogleEventTime | null;
  updated_at?: string;
};

function eventId(taskId: string) {
  // Google permits base32hex characters in caller-supplied event IDs.
  return `org${taskId.replaceAll('-', '').toLowerCase()}`;
}

export async function syncCalendarTask(
  task: CalendarTask
): Promise<'synced' | 'not_connected'> {
  const db = calendarAdmin();
  const connection = await getCalendarConnection(task.account_id);
  if (!connection || connection.status !== 'connected') {
    await db
      .from('tasks')
      .update({ google_calendar_sync_status: 'not_connected' })
      .eq('id', task.id)
      .eq('account_id', task.account_id);
    return 'not_connected';
  }
  const calendarId =
    task.google_calendar_id || connection.calendar_id || 'primary';
  let pending = db
    .from('tasks')
    .update({
      google_calendar_sync_status: 'pending',
      google_calendar_id: calendarId,
    })
    .eq('id', task.id)
    .eq('account_id', task.account_id);
  if (task.updated_at) pending = pending.eq('updated_at', task.updated_at);
  const { data: claimed, error: pendingError } = await pending
    .select('*')
    .maybeSingle();
  if (pendingError) throw pendingError;
  if (!claimed)
    throw new Error('A tarefa foi alterada durante a sincronização.');
  task = claimed as CalendarTask;
  const id = task.google_calendar_event_id || eventId(task.id);
  const start = new Date(task.due_at);
  const previousDuration =
    Date.parse(task.google_calendar_end?.dateTime || '') -
    Date.parse(task.google_calendar_start?.dateTime || '');
  const end = new Date(
    start.getTime() + (previousDuration > 0 ? previousDuration : 30 * 60_000)
  );
  const preserveAllDay = Boolean(
    task.google_calendar_start?.date &&
    task.google_calendar_end?.date &&
    eventStartInstant(task.google_calendar_start) === start.toISOString()
  );
  const contact = task.contact_id
    ? (
        await db
          .from('contacts')
          .select('name,phone')
          .eq('id', task.contact_id)
          .eq('account_id', task.account_id)
          .maybeSingle()
      ).data
    : null;
  const details = [
    task.description,
    contact?.name ? `Contato: ${contact.name}` : null,
    contact?.phone ? `Telefone: ${contact.phone}` : null,
    task.status === 'completed' ? 'Concluída no OrganiZAP' : null,
  ]
    .filter(Boolean)
    .join('\n\n');
  const event = {
    id,
    summary: task.title,
    description: details,
    start: preserveAllDay
      ? { date: task.google_calendar_start!.date }
      : { dateTime: start.toISOString() },
    end: preserveAllDay
      ? { date: task.google_calendar_end!.date }
      : { dateTime: end.toISOString() },
    extendedProperties: { private: { organizap_task_id: task.id } },
  };
  const path = calendarEventsPath(calendarId);
  const send = (method: 'POST' | 'PATCH') =>
    googleCalendarRequest(
      connection,
      method === 'POST' ? path : `${path}/${encodeURIComponent(id)}`,
      {
        method,
        ...(method === 'PATCH' && task.google_calendar_etag
          ? { headers: { 'If-Match': task.google_calendar_etag } }
          : {}),
        body: JSON.stringify(event),
      }
    );

  try {
    await ensureCalendarSyncState(task.account_id, calendarId);
    let response = await send(task.google_calendar_event_id ? 'PATCH' : 'POST');
    if (response.status === 409) response = await send('PATCH');
    // A missing/deleted previously linked event must never be recreated automatically.
    if (!response.ok)
      throw new Error(`Google Calendar API: ${response.status}`);
    const remote = (await response.json()) as {
      etag?: string;
      start?: GoogleEventTime;
      end?: GoogleEventTime;
    };
    const { data: saved, error } = await db
      .from('tasks')
      .update({
        google_calendar_event_id: id,
        google_calendar_id: calendarId,
        google_calendar_etag: remote.etag || null,
        google_calendar_start: remote.start || event.start,
        google_calendar_end: remote.end || event.end,
        google_calendar_sync_status: 'synced',
        google_calendar_last_synced_at: new Date().toISOString(),
      })
      .eq('id', task.id)
      .eq('account_id', task.account_id)
      .eq('updated_at', task.updated_at!)
      .select('id');
    if (error) throw error;
    if (!saved?.length)
      throw new Error('A tarefa foi alterada durante a sincronização.');
    return 'synced';
  } catch (error) {
    await db
      .from('tasks')
      .update({ google_calendar_sync_status: 'error' })
      .eq('id', task.id)
      .eq('account_id', task.account_id)
      .eq('updated_at', task.updated_at!);
    throw error;
  }
}

export async function deleteCalendarTask(task: CalendarTask) {
  if (!task.google_calendar_event_id) return;
  const connection = await getCalendarConnection(task.account_id);
  if (!connection || connection.status !== 'connected') return;
  const response = await googleCalendarRequest(
    connection,
    `${calendarEventsPath(task.google_calendar_id || connection.calendar_id || 'primary')}/${encodeURIComponent(task.google_calendar_event_id)}`,
    { method: 'DELETE' }
  );
  if (!response.ok && response.status !== 404 && response.status !== 410)
    throw new Error(`Google Calendar API: ${response.status}`);
}
