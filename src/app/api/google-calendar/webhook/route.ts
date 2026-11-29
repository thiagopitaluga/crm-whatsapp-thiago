import { after, NextResponse } from 'next/server';
import { calendarAdmin } from '@/lib/google-calendar/client';
import { pullCalendarChanges } from '@/lib/google-calendar/inbound';
import { validChannelToken } from '@/lib/google-calendar/state';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  const channelId = request.headers.get('x-goog-channel-id') || '';
  const token = request.headers.get('x-goog-channel-token') || '';
  if (!/^[0-9a-f-]{36}$/i.test(channelId) || !token || token.length > 256)
    return new NextResponse(null, { status: 401 });
  const { data: state, error } = await calendarAdmin()
    .from('google_calendar_sync_states')
    .select(
      'account_id,calendar_id,channel_token_hash,resource_id,channel_expires_at'
    )
    .eq('channel_id', channelId)
    .maybeSingle();
  if (error) return new NextResponse(null, { status: 503 });
  if (!state || !validChannelToken(token, state.channel_token_hash))
    return new NextResponse(null, { status: 401 });
  // Google's initial handshake may arrive before the watch response is persisted.
  if (request.headers.get('x-goog-resource-state') === 'sync')
    return new NextResponse(null, { status: 204 });
  if (
    !state.resource_id ||
    state.resource_id !== request.headers.get('x-goog-resource-id') ||
    !state.channel_expires_at ||
    Date.parse(state.channel_expires_at) <= Date.now()
  )
    return new NextResponse(null, { status: 401 });
  after(async () => {
    try {
      await pullCalendarChanges(state.account_id, state.calendar_id);
    } catch {
      console.error(
        '[google-calendar] Webhook processing deferred to periodic sync'
      );
    }
  });
  return new NextResponse(null, { status: 204 });
}
