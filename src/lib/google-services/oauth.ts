import 'server-only';

import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { encrypt } from '@/lib/whatsapp/encryption';
import {
  googleServiceCredentials,
  GOOGLE_SCOPES,
  type GoogleService,
} from './client';

export async function handleGoogleServiceCallback(
  request: NextRequest,
  state: { accountId: string; userId: string; service: GoogleService }
) {
  const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || request.url)
    .origin;
  const tab =
    state.service === 'analytics' ? 'google-analytics' : 'google-business';
  const redirect = (result: string) =>
    NextResponse.redirect(
      `${origin}/connections?tab=${tab}&google_service=${result}`
    );
  const signature =
    request.nextUrl.searchParams.get('state')?.split('.')[1] ?? '';
  const cookie = request.cookies.get('google_service_oauth_state')?.value ?? '';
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
    const { clientId, clientSecret } = googleServiceCredentials();
    if (!clientId || !clientSecret) return redirect('not_configured');
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${origin}/api/google-calendar/callback`,
        grant_type: 'authorization_code',
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
    });
    const tokens = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (
      !response.ok ||
      !tokens.access_token ||
      !tokens.scope?.split(' ').includes(GOOGLE_SCOPES[state.service])
    )
      return redirect('error');
    const db = supabaseAdmin();
    const { data: previous, error: readError } = await db
      .from('google_service_connections')
      .select('refresh_token_encrypted,selected_resource,selected_label')
      .eq('account_id', state.accountId)
      .eq('service', state.service)
      .maybeSingle();
    if (readError) throw readError;
    if (!tokens.refresh_token && !previous?.refresh_token_encrypted)
      return redirect('error');
    const { error } = await db.from('google_service_connections').upsert(
      {
        account_id: state.accountId,
        service: state.service,
        user_id: state.userId,
        access_token_encrypted: encrypt(tokens.access_token),
        refresh_token_encrypted: tokens.refresh_token
          ? encrypt(tokens.refresh_token)
          : previous?.refresh_token_encrypted,
        token_expires_at: new Date(
          Date.now() + (tokens.expires_in ?? 3600) * 1000
        ).toISOString(),
        selected_resource: previous?.selected_resource ?? null,
        selected_label: previous?.selected_label ?? null,
        scopes: tokens.scope?.split(' ').filter(Boolean) ?? [],
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id,service' }
    );
    if (error) throw error;
    const result = redirect('connected');
    result.cookies.set('google_service_oauth_state', '', {
      httpOnly: true,
      secure: origin.startsWith('https://'),
      sameSite: 'lax',
      path: '/api/google-calendar/callback',
      maxAge: 0,
    });
    return result;
  } catch (error) {
    console.error('[google-services] OAuth callback failed:', error);
    return redirect('error');
  }
}
