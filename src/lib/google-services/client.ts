import 'server-only';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';

export type GoogleService = 'analytics' | 'business_profile';
export const GOOGLE_SCOPES: Record<GoogleService, string> = {
  analytics: 'https://www.googleapis.com/auth/analytics.readonly',
  business_profile: 'https://www.googleapis.com/auth/business.manage',
};
export const GOOGLE_LABELS: Record<GoogleService, string> = {
  analytics: 'Google Analytics 4',
  business_profile: 'Perfil da Empresa no Google',
};
export class GoogleServiceError extends Error {}

export function parseGoogleService(value: string | null): GoogleService | null {
  return value === 'analytics' || value === 'business_profile' ? value : null;
}

export function googleServiceCredentials() {
  return {
    clientId: process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim(),
    clientSecret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim(),
  };
}

export interface GoogleServiceConnection {
  account_id: string;
  service: GoogleService;
  user_id: string;
  access_token_encrypted: string;
  refresh_token_encrypted: string;
  token_expires_at: string | null;
  selected_resource: string | null;
  selected_label: string | null;
  scopes: string[];
}

export async function getGoogleServiceConnection(
  accountId: string,
  service: GoogleService
) {
  const { data, error } = await supabaseAdmin()
    .from('google_service_connections')
    .select('*')
    .eq('account_id', accountId)
    .eq('service', service)
    .maybeSingle();
  if (error) throw error;
  return data as GoogleServiceConnection | null;
}

async function refreshToken(connection: GoogleServiceConnection) {
  const { clientId, clientSecret } = googleServiceCredentials();
  if (!clientId || !clientSecret)
    throw new GoogleServiceError('OAuth do Google não configurado.');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: decrypt(connection.refresh_token_encrypted),
      grant_type: 'refresh_token',
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const payload = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!response.ok || !payload.access_token)
    throw new GoogleServiceError('A autorização expirou. Reconecte o Google.');
  const expiresAt = new Date(
    Date.now() + (payload.expires_in ?? 3600) * 1000
  ).toISOString();
  const encrypted = encrypt(payload.access_token);
  const { error } = await supabaseAdmin()
    .from('google_service_connections')
    .update({
      access_token_encrypted: encrypted,
      token_expires_at: expiresAt,
      updated_at: new Date().toISOString(),
    })
    .eq('account_id', connection.account_id)
    .eq('service', connection.service);
  if (error) throw error;
  connection.access_token_encrypted = encrypted;
  connection.token_expires_at = expiresAt;
  return payload.access_token;
}

export async function googleServiceRequest<T>(
  connection: GoogleServiceConnection,
  url: string,
  body?: object
): Promise<T> {
  const send = (token: string) =>
    fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
    });
  const valid =
    connection.token_expires_at &&
    Date.parse(connection.token_expires_at) > Date.now() + 60_000;
  let response = await send(
    valid
      ? decrypt(connection.access_token_encrypted)
      : await refreshToken(connection)
  );
  if (response.status === 401)
    response = await send(await refreshToken(connection));
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    if (response.status === 403 && connection.service === 'business_profile')
      throw new GoogleServiceError(
        'O projeto Google Cloud precisa de aprovação para as APIs do Perfil da Empresa e acesso a esta unidade.'
      );
    if (response.status === 403 && connection.service === 'analytics')
      throw new GoogleServiceError(
        'Ative as APIs Google Analytics Admin e Analytics Data no projeto Cloud e confirme acesso à propriedade GA4.'
      );
    throw new GoogleServiceError(
      payload.error?.message?.slice(0, 240) ||
        `A API do Google retornou erro ${response.status}.`
    );
  }
  return response.json() as Promise<T>;
}

export interface GoogleResource {
  id: string;
  label: string;
}

export async function listGoogleResources(connection: GoogleServiceConnection) {
  const resources: GoogleResource[] = [];
  let pageToken = '';
  for (let page = 0; page < 10; page += 1) {
    if (connection.service === 'analytics') {
      const url = new URL(
        'https://analyticsadmin.googleapis.com/v1beta/accountSummaries'
      );
      url.searchParams.set('pageSize', '200');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const data = await googleServiceRequest<{
        accountSummaries?: {
          displayName?: string;
          propertySummaries?: { property?: string; displayName?: string }[];
        }[];
        nextPageToken?: string;
      }>(connection, url.toString());
      for (const account of data.accountSummaries ?? [])
        for (const property of account.propertySummaries ?? [])
          if (property.property && /^properties\/\d+$/.test(property.property))
            resources.push({
              id: property.property,
              label: `${property.displayName || property.property} · ${account.displayName || 'Google Analytics'}`,
            });
      pageToken = data.nextPageToken || '';
    } else {
      const url = new URL(
        'https://mybusinessbusinessinformation.googleapis.com/v1/accounts/-/locations'
      );
      url.searchParams.set('readMask', 'name,title');
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const data = await googleServiceRequest<{
        locations?: { name?: string; title?: string }[];
        nextPageToken?: string;
      }>(connection, url.toString());
      for (const location of data.locations ?? [])
        if (location.name && /^locations\/\d+$/.test(location.name))
          resources.push({
            id: location.name,
            label: location.title || location.name,
          });
      pageToken = data.nextPageToken || '';
    }
    if (!pageToken) break;
  }
  return resources;
}
