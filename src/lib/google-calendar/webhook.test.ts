import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  single: vi.fn(),
  pull: vi.fn(),
}));
vi.mock('next/server', async () => ({
  ...(await vi.importActual('next/server')),
  after: mocks.after,
}));
vi.mock('./client', () => ({
  calendarAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.single }) }),
    }),
  }),
}));
vi.mock('./inbound', () => ({ pullCalendarChanges: mocks.pull }));
import { POST } from '@/app/api/google-calendar/webhook/route';
import { GET as cron } from '@/app/api/google-calendar/cron/route';

const channel = 'b10503e8-de9e-4602-9bb7-ddf791a3f383';
const request = (token = 'secret', resource = 'resource-a', state = 'exists') =>
  new Request('https://organizap.tpxdigital.com/api/google-calendar/webhook', {
    method: 'POST',
    headers: {
      'x-goog-channel-id': channel,
      'x-goog-channel-token': token,
      'x-goog-resource-id': resource,
      'x-goog-resource-state': state,
    },
  });
describe('Authenticated calendar callbacks', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.single.mockResolvedValue({
      data: {
        account_id: 'account-a',
        calendar_id: 'calendar-a',
        channel_token_hash: createHash('sha256').update('secret').digest('hex'),
        resource_id: 'resource-a',
        channel_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      },
      error: null,
    });
  });
  it('accepts only the authenticated resource and schedules the matching account/calendar', async () => {
    expect((await POST(request())).status).toBe(204);
    await mocks.after.mock.calls[0][0]();
    expect(mocks.pull).toHaveBeenCalledWith('account-a', 'calendar-a');
  });
  it('rejects incorrect tokens and resource IDs without processing changes', async () => {
    expect((await POST(request('wrong'))).status).toBe(401);
    expect((await POST(request('secret', 'foreign-resource'))).status).toBe(
      401
    );
    expect(mocks.after).not.toHaveBeenCalled();
  });
  it('accepts the initial handshake without pulling an unregistered resource', async () => {
    expect((await POST(request('secret', '', 'sync'))).status).toBe(204);
    expect(mocks.after).not.toHaveBeenCalled();
  });
  it('rejects unknown or expired channels', async () => {
    mocks.single.mockResolvedValueOnce({ data: null, error: null });
    expect((await POST(request())).status).toBe(401);
    mocks.single.mockResolvedValueOnce({
      data: {
        channel_token_hash: createHash('sha256').update('secret').digest('hex'),
        resource_id: 'resource-a',
        channel_expires_at: '2020-01-01T00:00:00Z',
      },
      error: null,
    });
    expect((await POST(request())).status).toBe(401);
  });
  it('requires scheduler authentication', async () => {
    process.env.CRON_SECRET = 'scheduler-secret';
    expect(
      (
        await cron(
          new Request(
            'https://organizap.tpxdigital.com/api/google-calendar/cron'
          )
        )
      ).status
    ).toBe(401);
    expect(
      (
        await cron(
          new Request(
            'https://organizap.tpxdigital.com/api/google-calendar/cron',
            { headers: { authorization: 'Bearer wrong' } }
          )
        )
      ).status
    ).toBe(401);
  });
});
