import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  request: vi.fn(),
  watch: vi.fn(),
  ensure: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('./client', () => ({
  getCalendarConnection: mocks.connection,
  googleCalendarRequest: mocks.request,
  calendarEventsPath: (id: string) => `/calendars/${id}/events`,
  calendarAdmin: () => ({ from: mocks.from, rpc: mocks.rpc }),
}));
vi.mock('./state', async () => ({
  ...(await vi.importActual('./state')),
  ensureCalendarSyncState: mocks.ensure,
  ensureCalendarWatch: mocks.watch,
}));
import { eventStartInstant, pullCalendarChanges } from './inbound';
import { validChannelToken } from './state';

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
const task = () => ({
  id: 'task-a',
  account_id: 'account-a',
  google_calendar_id: 'calendar-a',
  google_calendar_event_id: 'event-a',
  title: 'Antigo',
  due_at: '2026-12-01T12:00:00Z',
  updated_at: '2026-11-29T12:00:00Z',
  google_calendar_etag: 'old',
  google_calendar_sync_status: 'synced',
});
function query(table: string) {
  const predicates: ((row: Row) => boolean)[] = [];
  let operation = 'select',
    values: Row = {};
  let range = [0, Infinity];
  const run = () => {
    const rows = (tables[table] ?? [])
      .filter((row) => predicates.every((fn) => fn(row)))
      .slice(range[0], range[1] + 1);
    if (operation === 'update')
      rows.forEach((row) => Object.assign(row, values));
    if (operation === 'delete')
      tables[table] = tables[table].filter((row) => !rows.includes(row));
    return { data: structuredClone(rows), error: null };
  };
  const builder = {
    select: () => builder,
    update: (input: Row) => {
      operation = 'update';
      values = input;
      return builder;
    },
    delete: () => {
      operation = 'delete';
      return builder;
    },
    eq: (key: string, value: unknown) => {
      predicates.push((row) => row[key] === value);
      return builder;
    },
    neq: (key: string, value: unknown) => {
      predicates.push((row) => row[key] !== value);
      return builder;
    },
    not: (key: string) => {
      predicates.push((row) => row[key] != null);
      return builder;
    },
    is: (key: string, value: unknown) => {
      predicates.push((row) => row[key] === value);
      return builder;
    },
    range: (from: number, to: number) => {
      range = [from, to];
      return builder;
    },
    single: async () => {
      const result = run();
      return { ...result, data: result.data[0] };
    },
    then: (resolve: (value: ReturnType<typeof run>) => unknown) =>
      Promise.resolve(run()).then(resolve),
  };
  return builder;
}
const event = {
  id: 'event-a',
  etag: 'new',
  summary: 'Visita reagendada',
  start: { dateTime: '2026-12-02T15:30:00-03:00' },
  end: { dateTime: '2026-12-02T16:30:00-03:00' },
};

describe('Google to CRM synchronization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    tables = {
      google_calendar_sync_states: [
        {
          account_id: 'account-a',
          calendar_id: 'calendar-a',
          sync_token: 'old-cursor',
          page_token: null,
          lease_id: null,
        },
      ],
      tasks: [
        task(),
        { ...task(), id: 'foreign', account_id: 'account-b' },
        { ...task(), id: 'other-calendar', google_calendar_id: 'calendar-b' },
      ],
    };
    mocks.from.mockImplementation(query);
    mocks.rpc.mockImplementation((_name, args) => {
      tables.google_calendar_sync_states[0].lease_id = args.p_lease_id;
      return { data: true, error: null };
    });
    mocks.connection.mockResolvedValue({
      account_id: 'account-a',
      calendar_id: 'calendar-a',
      status: 'connected',
    });
    mocks.request.mockResolvedValue(
      Response.json({ items: [event], nextSyncToken: 'new-cursor' })
    );
  });
  it('updates the linked task time and title, preserving account/calendar isolation', async () => {
    expect(await pullCalendarChanges('account-a', 'calendar-a')).toMatchObject({
      updated: 1,
      deleted: 0,
    });
    expect(tables.tasks[0]).toMatchObject({
      title: 'Visita reagendada',
      due_at: '2026-12-02T18:30:00.000Z',
      google_calendar_etag: 'new',
    });
    expect(tables.tasks[1].title).toBe('Antigo');
    expect(tables.tasks[2].title).toBe('Antigo');
    expect(tables.google_calendar_sync_states[0].sync_token).toBe('new-cursor');
    expect(
      mocks.from.mock.calls.every(([name]) =>
        ['tasks', 'google_calendar_sync_states'].includes(name)
      )
    ).toBe(true);
  });
  it('deletes only the linked task when Google explicitly cancels the event', async () => {
    mocks.request.mockResolvedValue(
      Response.json({
        items: [{ id: 'event-a', status: 'cancelled' }],
        nextSyncToken: 'new-cursor',
      })
    );
    expect(await pullCalendarChanges('account-a', 'calendar-a')).toMatchObject({
      deleted: 1,
    });
    expect(tables.tasks.map((row) => row.id)).toEqual([
      'foreign',
      'other-calendar',
    ]);
  });
  it('does not import unrelated Google events or trust a supplied CRM task marker', async () => {
    mocks.request.mockResolvedValue(
      Response.json({
        items: [
          {
            ...event,
            id: 'foreign-event',
            extendedProperties: { private: { organizap_task_id: 'task-a' } },
          },
        ],
        nextSyncToken: 'new-cursor',
      })
    );
    expect(await pullCalendarChanges('account-a', 'calendar-a')).toMatchObject({
      updated: 0,
      deleted: 0,
    });
    expect(tables.tasks[0]).toEqual(task());
  });
  it('does not interpret missing events as deleted, including a reset after token expiry', async () => {
    mocks.request
      .mockReset()
      .mockResolvedValueOnce(new Response('{}', { status: 410 }))
      .mockResolvedValueOnce(
        Response.json({ items: [], nextSyncToken: 'reset-cursor' })
      );
    await pullCalendarChanges('account-a', 'calendar-a');
    expect(tables.tasks).toHaveLength(3);
    expect(mocks.request.mock.calls[1][1]).not.toContain('syncToken');
    expect(tables.google_calendar_sync_states[0].sync_token).toBe(
      'reset-cursor'
    );
  });
  it('does not advance the cursor on API failures or pending outgoing writes', async () => {
    tables.tasks[0].google_calendar_sync_status = 'pending';
    await expect(
      pullCalendarChanges('account-a', 'calendar-a')
    ).rejects.toThrow('in progress');
    expect(tables.google_calendar_sync_states[0].sync_token).toBe('old-cursor');
    expect(tables.google_calendar_sync_states[0].lease_id).toBeNull();
    mocks.request.mockResolvedValue(new Response('{}', { status: 403 }));
    await expect(
      pullCalendarChanges('account-a', 'calendar-a')
    ).rejects.toThrow('403');
    expect(tables.tasks).toHaveLength(3);
  });
  it('protects a CRM edit that occurs after tasks were read', async () => {
    mocks.request.mockImplementation(() => {
      tables.tasks[0].updated_at = '2026-11-29T13:00:00Z';
      return Response.json({ items: [event], nextSyncToken: 'new-cursor' });
    });
    await expect(
      pullCalendarChanges('account-a', 'calendar-a')
    ).rejects.toThrow('concurrently');
    expect(tables.tasks[0].title).toBe('Antigo');
    expect(tables.google_calendar_sync_states[0].sync_token).toBe('old-cursor');
  });
  it('defers a new export before its event ID is saved and recovers an interrupted acknowledgment', async () => {
    tables.tasks[0].google_calendar_event_id = null;
    tables.tasks[0].google_calendar_sync_status = 'pending';
    const payload = {
      items: [{ ...event, id: 'orgtaska' }],
      nextSyncToken: 'new-cursor',
    };
    mocks.request.mockImplementation(() => Response.json(payload));
    await expect(
      pullCalendarChanges('account-a', 'calendar-a')
    ).rejects.toThrow('in progress');
    expect(tables.google_calendar_sync_states[0].sync_token).toBe('old-cursor');
    tables.tasks[0].google_calendar_sync_status = 'error';
    expect(await pullCalendarChanges('account-a', 'calendar-a')).toMatchObject({
      updated: 1,
    });
    expect(tables.tasks[0].google_calendar_event_id).toBe('orgtaska');
  });
  it('handles paginated changes and ignores its own outgoing echo', async () => {
    mocks.request
      .mockReset()
      .mockResolvedValueOnce(
        Response.json({
          items: [{ ...event, etag: 'old' }],
          nextPageToken: 'page-2',
        })
      )
      .mockResolvedValueOnce(
        Response.json({ items: [], nextSyncToken: 'new-cursor' })
      );
    expect(await pullCalendarChanges('account-a', 'calendar-a')).toMatchObject({
      updated: 0,
    });
    expect(mocks.request.mock.calls[1][1]).toContain('pageToken=page-2');
    expect(tables.google_calendar_sync_states[0].page_token).toBeNull();
  });
  it('skips an already leased calendar', async () => {
    mocks.rpc.mockResolvedValue({ data: false, error: null });
    expect(await pullCalendarChanges('account-a', 'calendar-a')).toMatchObject({
      skipped: true,
    });
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it('normalizes timed/all-day events and validates channel tokens', () => {
    expect(eventStartInstant({ date: '2026-12-02' }, 'America/Sao_Paulo')).toBe(
      '2026-12-02T12:00:00.000Z'
    );
    expect(eventStartInstant({ date: '2026-07-02' }, 'Europe/London')).toBe(
      '2026-07-02T08:00:00.000Z'
    );
    expect(eventStartInstant({ dateTime: 'invalid' })).toBeNull();
    const hash = createHash('sha256').update('secret').digest('hex');
    expect(validChannelToken('secret', hash)).toBe(true);
    expect(validChannelToken('wrong', hash)).toBe(false);
    expect(validChannelToken('', null)).toBe(false);
  });
});
