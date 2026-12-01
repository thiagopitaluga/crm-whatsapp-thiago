import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import {
  GoogleAdsError,
  getGoogleAdsConnection,
  googleAdsOAuthCredentials,
  listGoogleAdsAccounts,
} from '@/lib/google-ads/client';
import { hasMinRole } from '@/lib/auth/roles';
import { syncGoogleAds } from '@/lib/google-ads/sync';

export const runtime = 'nodejs';
export const maxDuration = 180;

export async function GET() {
  try {
    const ctx = await requireRole('viewer');
    const connection = await getGoogleAdsConnection(ctx.accountId);
    const { data: integrations, error } = await ctx.supabase
      .from('advertising_integrations')
      .select(
        'id,external_account_id,display_name,connection_status,is_active,last_sync_at,last_error'
      )
      .eq('account_id', ctx.accountId)
      .eq('provider', 'google_ads')
      .order('created_at');
    if (error) throw error;
    let accounts: Awaited<ReturnType<typeof listGoogleAdsAccounts>> = [];
    let accountError: string | null = null;
    if (connection && hasMinRole(ctx.role, 'admin')) {
      try {
        accounts = await listGoogleAdsAccounts(connection);
      } catch (cause) {
        accountError =
          cause instanceof Error
            ? cause.message
            : 'Não foi possível listar as contas Google Ads.';
      }
    }
    const credentials = googleAdsOAuthCredentials();
    return NextResponse.json(
      {
        configured: Boolean(credentials.clientId && credentials.clientSecret),
        connected: Boolean(connection),
        selectedCustomerId: connection?.selected_customer_id ?? null,
        accounts,
        accountError,
        integrations: integrations ?? [],
      },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');
    const body = (await request.json().catch(() => ({}))) as {
      action?: string;
      customerId?: string;
      days?: number;
    };
    const db = supabaseAdmin();
    const connection = await getGoogleAdsConnection(ctx.accountId);
    if (body.action === 'disconnect') {
      const { error } = await db
        .from('google_ads_connections')
        .delete()
        .eq('account_id', ctx.accountId);
      if (error) throw error;
      await db
        .from('advertising_integrations')
        .update({ is_active: false, connection_status: 'not_connected' })
        .eq('account_id', ctx.accountId)
        .eq('provider', 'google_ads');
      return NextResponse.json({ ok: true });
    }
    if (!connection)
      return NextResponse.json(
        { error: 'Conecte sua conta Google primeiro.' },
        { status: 400 }
      );
    if (body.action === 'select') {
      const accounts = await listGoogleAdsAccounts(connection);
      const selected = accounts.find(
        (item) => item.id === body.customerId && !item.manager
      );
      if (!selected)
        return NextResponse.json(
          {
            error:
              'Selecione uma conta de anúncios autorizada, não uma conta gerenciadora.',
          },
          { status: 400 }
        );
      const { error: connectionError } = await db
        .from('google_ads_connections')
        .update({
          selected_customer_id: selected.id,
          login_customer_id: selected.loginCustomerId,
          updated_at: new Date().toISOString(),
        })
        .eq('account_id', ctx.accountId);
      if (connectionError) throw connectionError;
      const { error: integrationError } = await db
        .from('advertising_integrations')
        .upsert(
          {
            account_id: ctx.accountId,
            provider: 'google_ads',
            external_account_id: selected.id,
            manager_account_id: selected.loginCustomerId,
            display_name: selected.name,
            connection_status: 'connected',
            is_active: true,
            access_scope: 'read',
            credential_ref: 'google_ads_connections',
            created_by: ctx.userId,
            metadata: { currency: selected.currency },
          },
          { onConflict: 'account_id,provider,external_account_id' }
        );
      if (integrationError) throw integrationError;
      return NextResponse.json({ ok: true });
    }
    if (body.action === 'sync') {
      const result = await syncGoogleAds(
        ctx.accountId,
        Number(body.days ?? 30)
      );
      return NextResponse.json(result);
    }
    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  } catch (error) {
    if (error instanceof GoogleAdsError)
      return NextResponse.json({ error: error.message }, { status: 422 });
    return toErrorResponse(error);
  }
}
