import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const db = vi.hoisted(() => ({
  insert: vi.fn(async () => ({ error: null })),
  linkedAccount: 'other-tenant',
  update: vi.fn(async () => ({ error: null })),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({ accountId: 'tenant', userId: 'owner' }),
  toErrorResponse: () => Response.json({ error: 'failed' }, { status: 500 }),
}));
vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const query = {
        insert: db.insert,
        delete: () => query,
        eq: () => query,
        gt: () => query,
        select: () => query,
        update: () => {
          db.update();
          return query;
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ error: null }).then(resolve),
        maybeSingle: async () => ({
          error: null,
          data:
            table === 'instagram_oauth_sessions'
              ? { state_hash: 'valid' }
              : { account_id: db.linkedAccount },
        }),
      };
      return query;
    },
  }),
}));
vi.mock('@/lib/instagram/access-token', () => ({
  instagramAuthorizationToken: () => 'temporary-token',
  exchangeInstagramToken: async () => ({
    accessToken: 'long-token',
    expiresAt: '2027-01-01T00:00:00Z',
  }),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  encrypt: () => 'encrypted-token',
}));
import { GET } from './route';

const origin = 'https://organizap.tpxdigital.com';
function request(path: string, host = 'organizap.tpxdigital.com') {
  return new NextRequest('https://0.0.0.0:3000/api/instagram/connect' + path, {
    headers: { host, 'x-forwarded-proto': 'https' },
  });
}

describe('Instagram OAuth behind the production reverse proxy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', origin);
    vi.stubEnv('INSTAGRAM_APP_ID', 'instagram-product');
    vi.stubEnv('INSTAGRAM_APP_SECRET', 'secret');
    vi.stubEnv('ENCRYPTION_KEY', 'key');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('starts OAuth with the public callback despite an internal request URL', async () => {
    const response = await GET(request('?from=connections'));
    expect(response.status).toBe(307);
    const target = new URL(response.headers.get('location')!);
    expect(target.origin).toBe('https://www.instagram.com');
    expect(target.searchParams.get('redirect_uri')).toBe(
      origin + '/api/instagram/connect'
    );
    expect(target.searchParams.get('state')).toMatch(/^[a-f0-9]{64}$/);
    expect(response.headers.get('set-cookie')).toContain(
      '__Host-instagram-oauth='
    );
    expect(db.insert).toHaveBeenCalledOnce();
  });

  it('returns configuration errors to the public Connections page', async () => {
    vi.stubEnv('INSTAGRAM_APP_SECRET', '');
    const response = await GET(request('?from=connections'));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(
      origin + '/connections?tab=instagram&connection=not-configured'
    );
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('returns failed callbacks to the public site without consuming a session', async () => {
    const response = await GET(request('?state=invalid'));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(
      origin + '/instagram?connection=error'
    );
    expect(db.insert).not.toHaveBeenCalled();
  });

  it('rejects a different host and cannot redirect back to that host', async () => {
    const response = await GET(request('', 'other.example'));
    expect(response.headers.get('location')).toBe(
      origin + '/instagram?connection=not-configured'
    );
    expect(db.insert).not.toHaveBeenCalled();
  });

  it.each(['other-tenant', 'tenant'])(
    'handles a completed authorization with existing account %s',
    async (account) => {
      db.linkedAccount = account;
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ access_token: 'temporary-token' })
        )
        .mockResolvedValueOnce(
          Response.json({ user_id: '12345', username: 'profile' })
        )
        .mockResolvedValueOnce(Response.json({ success: true }));
      vi.stubGlobal('fetch', fetcher);
      const state = 'a'.repeat(64);
      const callback = request('?state=' + state + '&code=authorization-code');
      callback.cookies.set('__Host-instagram-oauth', state);
      const response = await GET(callback);
      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toBe(
        origin +
          '/instagram?connection=' +
          (account === 'tenant' ? 'connected' : 'already-linked')
      );
      expect(fetcher).toHaveBeenCalledTimes(account === 'tenant' ? 3 : 2);
      expect(db.update).toHaveBeenCalledTimes(account === 'tenant' ? 1 : 0);
      expect(db.insert).not.toHaveBeenCalled();
    }
  );
});
