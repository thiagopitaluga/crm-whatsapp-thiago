import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  googleAdsOAuthCredentials,
  GOOGLE_ADS_SCOPE,
} from '@/lib/google-ads/client';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const { clientId, clientSecret } = googleAdsOAuthCredentials();
    if (!clientId || !clientSecret || !process.env.ENCRYPTION_KEY)
      return NextResponse.redirect(
        new URL('/google-ads?connection=not_configured', request.url)
      );
    const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || request.url)
      .origin;
    const payload = Buffer.from(
      JSON.stringify({
        kind: 'google_ads',
        accountId: ctx.accountId,
        userId: ctx.userId,
        exp: Date.now() + 10 * 60_000,
      })
    ).toString('base64url');
    const signature = crypto
      .createHmac('sha256', process.env.ENCRYPTION_KEY)
      .update(payload)
      .digest('base64url');
    const state = `${payload}.${signature}`;
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', clientId);
    // Reuse the callback already registered for Google Agenda on this OAuth client.
    url.searchParams.set(
      'redirect_uri',
      `${origin}/api/google-calendar/callback`
    );
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', GOOGLE_ADS_SCOPE);
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'select_account consent');
    url.searchParams.set('state', state);
    const response = NextResponse.redirect(url);
    response.cookies.set('google_ads_oauth_state', signature, {
      httpOnly: true,
      secure: origin.startsWith('https://'),
      sameSite: 'lax',
      path: '/api/google-calendar/callback',
      maxAge: 600,
    });
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}
