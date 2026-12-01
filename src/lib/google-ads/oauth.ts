import 'server-only';

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { encrypt } from '@/lib/whatsapp/encryption';
import { googleAdsOAuthCredentials, GOOGLE_ADS_SCOPE } from './client';

export async function handleGoogleAdsCallback(
  request: NextRequest,
  state: {
    accountId: string;
    userId: string;
  }
) {
  const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || request.url)
    .origin;
  const redirect = (result: string) =>
    NextResponse.redirect(`${origin}/google-ads?connection=${result}`);
  const signature =
    request.nextUrl.searchParams.get('state')?.split('.')[1] ?? '';
  const cookie = request.cookies.get('google_ads_oauth_state')?.value ?? '';
  if (
    !signature ||
    !cookie ||
    signature.length !== cookie.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(cookie))
  )
    return redirect('error');
  const code = request.nextUrl.searchParams.get('code');
  if (!code)
    return redirect(
      request.nextUrl.searchParams.has('error') ? 'cancelled' : 'error'
    );
  try {
    const ctx = await requireRole('admin');
    if (ctx.accountId !== state.accountId || ctx.userId !== state.userId)
      return redirect('error');
    const { clientId, clientSecret } = googleAdsOAuthCredentials();
    if (!clientId || !clientSecret) return redirect('not_configured');
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${origin}/api/google-calendar/callback`,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(20_000),
      cache: 'no-store',
    });
    const tokens = (await tokenResponse.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (
      !tokenResponse.ok ||
      !tokens.access_token ||
      !tokens.scope?.split(' ').includes(GOOGLE_ADS_SCOPE)
    )
      return redirect('error');
    const db = supabaseAdmin();
    const { data: previous } = await db
      .from('google_ads_connections')
      .select('refresh_token_encrypted,selected_customer_id,login_customer_id')
      .eq('account_id', state.accountId)
      .maybeSingle();
    if (!tokens.refresh_token && !previous?.refresh_token_encrypted)
      return redirect('error');
    const { error } = await db.from('google_ads_connections').upsert(
      {
        account_id: state.accountId,
        user_id: state.userId,
        access_token_encrypted: encrypt(tokens.access_token),
        refresh_token_encrypted: tokens.refresh_token
          ? encrypt(tokens.refresh_token)
          : previous?.refresh_token_encrypted,
        token_expires_at: new Date(
          Date.now() + (tokens.expires_in ?? 3600) * 1000
        ).toISOString(),
        selected_customer_id: previous?.selected_customer_id ?? null,
        login_customer_id: previous?.login_customer_id ?? null,
        status: 'connected',
        last_error: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' }
    );
    if (error) throw error;
    const response = redirect('connected');
    response.cookies.set('google_ads_oauth_state', '', {
      httpOnly: true,
      secure: origin.startsWith('https://'),
      sameSite: 'lax',
      path: '/api/google-calendar/callback',
      maxAge: 0,
    });
    return response;
  } catch (error) {
    console.error('[google-ads] OAuth callback failed:', error);
    return redirect('error');
  }
}
