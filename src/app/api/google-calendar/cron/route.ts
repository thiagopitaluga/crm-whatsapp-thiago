import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { calendarAdmin } from '@/lib/google-calendar/client';
import { pullCalendarChanges } from '@/lib/google-calendar/inbound';
import { ensureCalendarSyncState } from '@/lib/google-calendar/state';

export const runtime = 'nodejs';
export const maxDuration = 180;

export async function GET(request: Request) {
  const actual = Buffer.from(
    request.headers.get('authorization')?.replace(/^Bearer /, '') || ''
  );
  const expected = Buffer.from(
    process.env.GOOGLE_CALENDAR_CRON_SECRET ||
      process.env.CRON_SECRET ||
      process.env.AUTOMATION_CRON_SECRET ||
      ''
  );
  if (
    !expected.length ||
    actual.length !== expected.length ||
    !timingSafeEqual(actual, expected)
  )
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const db = calendarAdmin();
  const { data: connections, error } = await db
    .from('google_calendar_connections')
    .select('account_id,calendar_id')
    .eq('status', 'connected');
  if (error)
    return NextResponse.json(
      { error: 'Calendar connections unavailable' },
      { status: 503 }
    );
  for (const connection of connections ?? [])
    await ensureCalendarSyncState(
      connection.account_id,
      connection.calendar_id || 'primary'
    );
  const accountIds = (connections ?? []).map(
    (connection) => connection.account_id
  );
  if (!accountIds.length) return NextResponse.json({ processed: 0 });
  // Recover writes interrupted by a process shutdown, without touching active edits.
  const recovery = await db
    .from('tasks')
    .update({ google_calendar_sync_status: 'error' })
    .in('account_id', accountIds)
    .eq('google_calendar_sync_status', 'pending')
    .lt('updated_at', new Date(Date.now() - 5 * 60_000).toISOString());
  if (recovery.error)
    return NextResponse.json(
      { error: 'Calendar recovery unavailable' },
      { status: 503 }
    );
  const { data: states, error: stateError } = await db
    .from('google_calendar_sync_states')
    .select('account_id,calendar_id')
    .in('account_id', accountIds)
    .order('last_synced_at', { ascending: true, nullsFirst: true })
    .limit(25);
  if (stateError)
    return NextResponse.json(
      { error: 'Calendar states unavailable' },
      { status: 503 }
    );
  const result = { processed: 0, updated: 0, deleted: 0, failed: 0 };
  const deadline = Date.now() + 90_000;
  for (const state of states ?? []) {
    if (Date.now() > deadline) break;
    try {
      const changes = await pullCalendarChanges(
        state.account_id,
        state.calendar_id
      );
      result.updated += changes.updated;
      result.deleted += changes.deleted;
      result.processed++;
    } catch {
      result.failed++;
    }
  }
  return NextResponse.json(result);
}
