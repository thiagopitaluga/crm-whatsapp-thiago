import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  calendarAdmin,
  calendarEventsPath,
  googleCalendarRequest,
  type CalendarConnection,
} from './client';

export type CalendarSyncState = {
  account_id: string;
  calendar_id: string;
  sync_token: string | null;
  page_token: string | null;
  channel_id: string | null;
  channel_token_hash: string | null;
  resource_id: string | null;
  channel_expires_at: string | null;
  last_synced_at: string | null;
};

export async function ensureCalendarSyncState(
  accountId: string,
  calendarId: string
) {
  const { error } = await calendarAdmin()
    .from('google_calendar_sync_states')
    .upsert(
      { account_id: accountId, calendar_id: calendarId },
      { onConflict: 'account_id,calendar_id', ignoreDuplicates: true }
    );
  if (error) throw error;
}

export function validChannelToken(token: string, expectedHash: string | null) {
  if (!token || !expectedHash || !/^[a-f0-9]{64}$/.test(expectedHash))
    return false;
  const actual = createHash('sha256').update(token).digest();
  return timingSafeEqual(actual, Buffer.from(expectedHash, 'hex'));
}

// Called while the calendar's lease is held. Google channels expire and must be renewed.
export async function ensureCalendarWatch(
  connection: CalendarConnection,
  state: CalendarSyncState
) {
  if (
    state.channel_expires_at &&
    new Date(state.channel_expires_at).getTime() > Date.now() + 12 * 60 * 60_000
  )
    return;
  const db = calendarAdmin();
  const id = randomUUID(),
    token = randomBytes(32).toString('hex');
  const channel = db.from('google_calendar_sync_states');
  const { error } = await channel
    .update({
      channel_id: id,
      channel_token_hash: createHash('sha256').update(token).digest('hex'),
      resource_id: null,
      channel_expires_at: null,
    })
    .eq('account_id', state.account_id)
    .eq('calendar_id', state.calendar_id);
  if (error) throw error;
  const origin = new URL(
    process.env.NEXT_PUBLIC_SITE_URL || 'https://organizap.tpxdigital.com'
  ).origin;
  const response = await googleCalendarRequest(
    connection,
    `${calendarEventsPath(state.calendar_id)}/watch`,
    {
      method: 'POST',
      body: JSON.stringify({
        id,
        type: 'web_hook',
        address: `${origin}/api/google-calendar/webhook`,
        token,
        params: { ttl: '604800' },
      }),
    }
  );
  if (!response.ok)
    throw new Error(`Google calendar watch: ${response.status}`);
  const result = (await response.json()) as {
    resourceId?: string;
    expiration?: string;
  };
  if (!result.resourceId || !result.expiration)
    throw new Error('Invalid calendar watch response');
  const { error: savedError } = await db
    .from('google_calendar_sync_states')
    .update({
      resource_id: result.resourceId,
      channel_expires_at: new Date(Number(result.expiration)).toISOString(),
      watch_error: null,
    })
    .eq('account_id', state.account_id)
    .eq('calendar_id', state.calendar_id)
    .eq('channel_id', id);
  if (savedError) throw savedError;
  if (state.channel_id && state.resource_id) {
    // Stopping an old watch is best-effort; expired/old channels cannot authenticate callbacks.
    await googleCalendarRequest(connection, '/channels/stop', {
      method: 'POST',
      body: JSON.stringify({
        id: state.channel_id,
        resourceId: state.resource_id,
      }),
    }).catch(() => null);
  }
}
