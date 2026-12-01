import 'server-only';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';

export const GOOGLE_ADS_API_VERSION = 'v26';
export const GOOGLE_ADS_SCOPE = 'https://www.googleapis.com/auth/adwords';
export class GoogleAdsError extends Error {}
const GOOGLE_ADS_API = `https://googleads.googleapis.com/${GOOGLE_ADS_API_VERSION}`;

export interface GoogleAdsConnection {
  account_id: string;
  user_id: string;
  access_token_encrypted: string;
  refresh_token_encrypted: string;
  token_expires_at: string | null;
  selected_customer_id: string | null;
  login_customer_id: string | null;
  status: string;
  last_error: string | null;
}

export interface GoogleAdsAccount {
  id: string;
  name: string;
  currency: string;
  manager: boolean;
  loginCustomerId: string | null;
}

export function googleAdsOAuthCredentials() {
  return {
    clientId: (
      process.env.GOOGLE_ADS_CLIENT_ID || process.env.GOOGLE_CALENDAR_CLIENT_ID
    )?.trim(),
    clientSecret: (
      process.env.GOOGLE_ADS_CLIENT_SECRET ||
      process.env.GOOGLE_CALENDAR_CLIENT_SECRET
    )?.trim(),
  };
}

export async function getGoogleAdsConnection(accountId: string) {
  const { data, error } = await supabaseAdmin()
    .from('google_ads_connections')
    .select('*')
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) throw error;
  return data as GoogleAdsConnection | null;
}

async function refreshAccessToken(connection: GoogleAdsConnection) {
  const { clientId, clientSecret } = googleAdsOAuthCredentials();
  if (!clientId || !clientSecret)
    throw new GoogleAdsError('Credenciais OAuth do Google não configuradas.');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: decrypt(connection.refresh_token_encrypted),
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(20_000),
    cache: 'no-store',
  });
  const body = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!response.ok || !body.access_token)
    throw new GoogleAdsError(
      'A autorização do Google Ads expirou. Reconecte a conta.'
    );
  const expiresAt = new Date(
    Date.now() + (body.expires_in ?? 3600) * 1000
  ).toISOString();
  const encryptedAccessToken = encrypt(body.access_token);
  const { error } = await supabaseAdmin()
    .from('google_ads_connections')
    .update({
      access_token_encrypted: encryptedAccessToken,
      token_expires_at: expiresAt,
      status: 'connected',
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('account_id', connection.account_id);
  if (error) throw error;
  connection.access_token_encrypted = encryptedAccessToken;
  connection.token_expires_at = expiresAt;
  return body.access_token;
}

async function accessToken(connection: GoogleAdsConnection) {
  if (
    connection.token_expires_at &&
    new Date(connection.token_expires_at).getTime() > Date.now() + 60_000
  )
    return decrypt(connection.access_token_encrypted);
  return refreshAccessToken(connection);
}

async function adsRequest(
  connection: GoogleAdsConnection,
  path: string,
  query?: string,
  loginCustomerId?: string | null
) {
  const send = async (token: string) =>
    fetch(`${GOOGLE_ADS_API}${path}`, {
      method: query ? 'POST' : 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...(loginCustomerId ? { 'login-customer-id': loginCustomerId } : {}),
      },
      ...(query ? { body: JSON.stringify({ query }) } : {}),
      signal: AbortSignal.timeout(30_000),
      cache: 'no-store',
    });
  let response = await send(await accessToken(connection));
  if (response.status === 401)
    response = await send(await refreshAccessToken(connection));
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as {
      error?: { status?: string; message?: string };
    };
    const details = payload.error?.message?.slice(0, 240);
    if (response.status === 403)
      throw new GoogleAdsError(
        'O projeto Google Cloud precisa de acesso à API do Google Ads para contas reais. Confira a API e o nível Explorer.'
      );
    throw new GoogleAdsError(
      details || `Google Ads retornou erro ${response.status}.`
    );
  }
  return response.json() as Promise<unknown>;
}

export async function searchGoogleAds(
  connection: GoogleAdsConnection,
  customerId: string,
  query: string,
  loginCustomerId?: string | null
) {
  if (!/^\d{10}$/.test(customerId))
    throw new GoogleAdsError('ID de cliente Google Ads inválido.');
  const payload = await adsRequest(
    connection,
    `/customers/${customerId}/googleAds:searchStream`,
    query,
    loginCustomerId
  );
  if (!Array.isArray(payload))
    throw new GoogleAdsError('Resposta inválida da API do Google Ads.');
  return payload.flatMap(
    (batch: { results?: Record<string, unknown>[] }) => batch.results ?? []
  );
}

export async function listGoogleAdsAccounts(
  connection: GoogleAdsConnection
): Promise<GoogleAdsAccount[]> {
  const payload = (await adsRequest(
    connection,
    '/customers:listAccessibleCustomers'
  )) as { resourceNames?: string[] };
  const roots = (payload.resourceNames ?? [])
    .map((name) => name.replace('customers/', ''))
    .filter((id) => /^\d{10}$/.test(id))
    .slice(0, 20);
  const accounts = new Map<string, GoogleAdsAccount>();
  for (const root of roots) {
    const rows = await searchGoogleAds(
      connection,
      root,
      "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager, customer_client.level, customer_client.status FROM customer_client WHERE customer_client.level <= 3 AND customer_client.status = 'ENABLED'",
      null
    );
    for (const row of rows.slice(0, 300)) {
      const customer = row.customerClient as
        Record<string, unknown> | undefined;
      if (!customer) continue;
      const id = String(customer.id ?? '');
      if (!/^\d{10}$/.test(id) || accounts.has(id)) continue;
      accounts.set(id, {
        id,
        name: String(customer.descriptiveName || `Conta ${id}`),
        currency: String(customer.currencyCode || 'BRL'),
        manager: customer.manager === true,
        loginCustomerId: Number(customer.level ?? 0) > 0 ? root : null,
      });
    }
  }
  return [...accounts.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'pt-BR')
  );
}
