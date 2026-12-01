import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  googleServiceCredentials,
  GOOGLE_SCOPES,
  parseGoogleService,
} from '@/lib/google-services/client';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const service = parseGoogleService(
      new URL(request.url).searchParams.get('service')
    );
    if (!service)
      return NextResponse.json(
        { error: 'Integração inválida.' },
        { status: 400 }
      );
    const ctx = await requireRole('admin');
    const origin = new URL(process.env.NEXT_PUBLIC_SITE_URL || request.url)
      .origin;
    const tab =
      service === 'analytics' ? 'google-analytics' : 'google-business';
    const { clientId, clientSecret } = googleServiceCredentials();
    if (!clientId || !clientSecret || !process.env.ENCRYPTION_KEY)
      return NextResponse.redirect(
        `${origin}/connections?tab=${tab}&google_service=not_configured`
      );
    const payload = Buffer.from(
      JSON.stringify({
        kind: 'google_service',
        service,
        accountId: ctx.accountId,
        userId: ctx.userId,
        exp: Date.now() + 10 * 60_000,
      })
    ).toString('base64url');
    const signature = crypto
      .createHmac('sha256', process.env.ENCRYPTION_KEY)
      .update(payload)
      .digest('base64url');
    const authorization = new URL(
      'https://accounts.google.com/o/oauth2/v2/auth'
    );
    authorization.searchParams.set('client_id', clientId);
    authorization.searchParams.set(
      'redirect_uri',
      `${origin}/api/google-calendar/callback`
    );
    authorization.searchParams.set('response_type', 'code');
    authorization.searchParams.set('scope', GOOGLE_SCOPES[service]);
    authorization.searchParams.set('access_type', 'offline');
    authorization.searchParams.set('prompt', 'select_account consent');
    authorization.searchParams.set('state', `${payload}.${signature}`);
    const response = NextResponse.redirect(authorization);
    response.cookies.set('google_service_oauth_state', signature, {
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
