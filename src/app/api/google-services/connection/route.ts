import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { hasMinRole } from '@/lib/auth/roles';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import {
  getGoogleServiceConnection,
  googleServiceCredentials,
  GoogleServiceError,
  listGoogleResources,
  parseGoogleService,
} from '@/lib/google-services/client';

export const runtime = 'nodejs';
export const maxDuration = 60;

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
    const ctx = await requireRole('viewer');
    const connection = await getGoogleServiceConnection(ctx.accountId, service);
    const credentials = googleServiceCredentials();
    let resources: Awaited<ReturnType<typeof listGoogleResources>> = [];
    let resourceError: string | null = null;
    if (connection && hasMinRole(ctx.role, 'admin')) {
      try {
        resources = await listGoogleResources(connection);
      } catch (error) {
        resourceError =
          error instanceof Error
            ? error.message
            : 'Falha ao listar recursos do Google.';
      }
    }
    return NextResponse.json(
      {
        configured: Boolean(credentials.clientId && credentials.clientSecret),
        connected: Boolean(connection),
        selectedResource: connection?.selected_resource ?? null,
        selectedLabel: connection?.selected_label ?? null,
        resources,
        resourceError,
      },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      service?: string;
      action?: string;
      resource?: string;
    };
    const service = parseGoogleService(body.service ?? null);
    if (!service)
      return NextResponse.json(
        { error: 'Integração inválida.' },
        { status: 400 }
      );
    const ctx = await requireRole('admin');
    const db = supabaseAdmin();
    if (body.action === 'disconnect') {
      const { error } = await db
        .from('google_service_connections')
        .delete()
        .eq('account_id', ctx.accountId)
        .eq('service', service);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }
    if (body.action !== 'select')
      return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
    const connection = await getGoogleServiceConnection(ctx.accountId, service);
    if (!connection)
      return NextResponse.json(
        { error: 'Conecte sua conta Google primeiro.' },
        { status: 400 }
      );
    const resources = await listGoogleResources(connection);
    const selected = resources.find((item) => item.id === body.resource);
    if (!selected)
      return NextResponse.json(
        { error: 'Selecione um recurso autorizado pelo Google.' },
        { status: 400 }
      );
    const { error } = await db
      .from('google_service_connections')
      .update({
        selected_resource: selected.id,
        selected_label: selected.label,
        updated_at: new Date().toISOString(),
      })
      .eq('account_id', ctx.accountId)
      .eq('service', service);
    if (error) throw error;
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof GoogleServiceError)
      return NextResponse.json({ error: error.message }, { status: 422 });
    return toErrorResponse(error);
  }
}
