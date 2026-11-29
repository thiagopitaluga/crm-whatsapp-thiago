import { randomUUID } from 'node:crypto';
import {
  calendarAdmin,
  calendarEventsPath,
  getCalendarConnection,
  googleCalendarRequest,
} from './client';
import {
  ensureCalendarSyncState,
  ensureCalendarWatch,
  type CalendarSyncState,
} from './state';

export type GoogleEventTime = {
  dateTime?: string;
  date?: string;
  timeZone?: string;
};
export type GoogleTaskEvent = {
  id: string;
  etag?: string;
  status?: string;
  summary?: string;
  start?: GoogleEventTime;
  end?: GoogleEventTime;
};
type LinkedTask = {
  id: string;
  updated_at: string;
  google_calendar_event_id: string | null;
  google_calendar_etag: string | null;
  google_calendar_sync_status: string;
};

export function eventStartInstant(
  start?: GoogleEventTime,
  calendarTimeZone = 'America/Sao_Paulo'
) {
  if (start?.dateTime && Number.isFinite(Date.parse(start.dateTime)))
    return new Date(start.dateTime).toISOString();
  if (!start?.date || !/^\d{4}-\d{2}-\d{2}$/.test(start.date)) return null;
  // Tasks need an instant: all-day events are due at 09:00 in the calendar's zone.
  const desired = Date.parse(`${start.date}T09:00:00Z`);
  let instant = desired;
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: start.timeZone || calendarTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    for (let i = 0; i < 2; i++) {
      const parts = Object.fromEntries(
        formatter
          .formatToParts(new Date(instant))
          .map(({ type, value }) => [type, value])
      );
      const local = Date.parse(
        `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`
      );
      instant += desired - local;
    }
    return new Date(instant).toISOString();
  } catch {
    return null;
  }
}

export function eventTaskChanges(event: GoogleTaskEvent, timeZone?: string) {
  if (event.status === 'cancelled') return { deleted: true as const };
  const dueAt = eventStartInstant(event.start, timeZone);
  if (!dueAt) return null;
  return {
    deleted: false as const,
    values: {
      due_at: dueAt,
      ...(event.summary?.trim()
        ? { title: event.summary.trim().slice(0, 200) }
        : {}),
      google_calendar_etag: event.etag || null,
      google_calendar_start: {
        ...event.start,
        ...(event.start?.date
          ? {
              timeZone: event.start.timeZone || timeZone || 'America/Sao_Paulo',
            }
          : {}),
      },
      google_calendar_end: event.end || null,
      google_calendar_sync_status: 'synced',
      google_calendar_last_synced_at: new Date().toISOString(),
    },
  };
}

export async function pullCalendarChanges(
  accountId: string,
  calendarId: string
) {
  const db = calendarAdmin();
  const connection = await getCalendarConnection(accountId);
  const result = { updated: 0, deleted: 0, skipped: false, partial: false };
  if (!connection || connection.status !== 'connected') return result;
  await ensureCalendarSyncState(accountId, calendarId);
  const leaseId = randomUUID();
  const { data: claimed, error: claimError } = await db.rpc(
    'claim_google_calendar_sync',
    { p_account_id: accountId, p_calendar_id: calendarId, p_lease_id: leaseId }
  );
  if (claimError) throw claimError;
  if (!claimed) return { ...result, skipped: true };
  const writeState = (values: Record<string, unknown>) =>
    db
      .from('google_calendar_sync_states')
      .update(values)
      .eq('account_id', accountId)
      .eq('calendar_id', calendarId)
      .eq('lease_id', leaseId);
  try {
    const { data, error } = await db
      .from('google_calendar_sync_states')
      .select('*')
      .eq('account_id', accountId)
      .eq('calendar_id', calendarId)
      .single();
    if (error) throw error;
    const state = data as CalendarSyncState;
    try {
      await ensureCalendarWatch(connection, state);
    } catch {
      await db
        .from('google_calendar_sync_states')
        .update({
          watch_error:
            'Avisos do Google indisponíveis; verificação periódica ativa.',
        })
        .eq('account_id', accountId)
        .eq('calendar_id', calendarId);
    }
    const tasks = new Map<string, LinkedTask>();
    for (let offset = 0; ; offset += 1000) {
      const { data: rows, error: taskError } = await db
        .from('tasks')
        .select(
          'id,updated_at,google_calendar_event_id,google_calendar_etag,google_calendar_sync_status'
        )
        .eq('account_id', accountId)
        .eq('google_calendar_id', calendarId)
        .range(offset, offset + 999);
      if (taskError) throw taskError;
      for (const task of rows ?? [])
        tasks.set(
          task.google_calendar_event_id ||
            `org${task.id.replaceAll('-', '').toLowerCase()}`,
          task as LinkedTask
        );
      if ((rows?.length ?? 0) < 1000) break;
    }
    const deadline = Date.now() + 65_000;
    let token = state.sync_token,
      pageToken = state.page_token,
      reset = false;
    do {
      const params = new URLSearchParams({
        maxResults: '250',
        showDeleted: 'true',
      });
      if (token) params.set('syncToken', token);
      if (pageToken) params.set('pageToken', pageToken);
      const response = await googleCalendarRequest(
        connection,
        `${calendarEventsPath(calendarId)}?${params}`
      );
      if (response.status === 410 && !reset) {
        token = null;
        pageToken = null;
        reset = true;
        const { error: resetError } = await writeState({
          sync_token: null,
          page_token: null,
        });
        if (resetError) throw resetError;
        continue;
      }
      if (!response.ok)
        throw new Error(`Google calendar pull: ${response.status}`);
      const page = (await response.json()) as {
        items?: GoogleTaskEvent[];
        nextSyncToken?: string;
        nextPageToken?: string;
        timeZone?: string;
      };
      for (const event of page.items ?? []) {
        const task = tasks.get(event.id);
        if (
          !task ||
          (event.status !== 'cancelled' &&
            event.etag &&
            event.etag === task.google_calendar_etag)
        )
          continue;
        // Do not consume a change while an outgoing write or a newer CRM edit is in flight.
        if (task.google_calendar_sync_status === 'pending')
          throw new Error('Calendar task write in progress');
        const change = eventTaskChanges(event, page.timeZone);
        if (!change) continue;
        const query = change.deleted
          ? db.from('tasks').delete().select('id')
          : db
              .from('tasks')
              .update({ ...change.values, google_calendar_event_id: event.id })
              .select('id');
        const linkedQuery = task.google_calendar_event_id
          ? query.eq('google_calendar_event_id', event.id)
          : query.is('google_calendar_event_id', null);
        const { data: changed, error: writeError } = await linkedQuery
          .eq('account_id', accountId)
          .eq('id', task.id)
          .eq('google_calendar_id', calendarId)
          .eq('updated_at', task.updated_at)
          .neq('google_calendar_sync_status', 'pending');
        if (writeError) throw writeError;
        if (!changed?.length)
          throw new Error('Calendar task changed concurrently');
        if (change.deleted) result.deleted++;
        else result.updated++;
      }
      pageToken = page.nextPageToken || null;
      if (!pageToken && !page.nextSyncToken)
        throw new Error('Missing Google sync cursor');
      const { error: cursorError } = await writeState({
        page_token: pageToken,
        ...(!pageToken
          ? {
              sync_token: page.nextSyncToken,
              last_synced_at: new Date().toISOString(),
              last_error: null,
            }
          : {}),
      });
      if (cursorError) throw cursorError;
      if (!pageToken) break;
    } while (Date.now() < deadline);
    result.partial = Boolean(pageToken);
    return result;
  } catch (error) {
    await writeState({
      last_error: 'A sincronização será tentada novamente automaticamente.',
    });
    throw error;
  } finally {
    await writeState({ lease_id: null, lease_until: null });
  }
}

export async function pullAccountCalendarChanges(accountId: string) {
  const db = calendarAdmin();
  const connection = await getCalendarConnection(accountId);
  if (!connection || connection.status !== 'connected')
    return { updated: 0, deleted: 0 };
  const { data: states, error } = await db
    .from('google_calendar_sync_states')
    .select('calendar_id')
    .eq('account_id', accountId);
  if (error) throw error;
  const calendars = new Set([
    connection.calendar_id || 'primary',
    ...(states ?? []).map((state) => state.calendar_id),
  ]);
  const total = { updated: 0, deleted: 0 };
  for (const calendarId of calendars) {
    const result = await pullCalendarChanges(accountId, calendarId);
    total.updated += result.updated;
    total.deleted += result.deleted;
  }
  return total;
}
