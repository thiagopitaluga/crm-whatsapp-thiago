import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  getGoogleServiceConnection,
  GoogleServiceError,
  parseGoogleService,
} from '@/lib/google-services/client';
import {
  googleAnalyticsReport,
  googleBusinessReport,
} from '@/lib/google-services/reports';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const service = parseGoogleService(params.get('service'));
    const days = Number(params.get('days') || 30);
    if (!service || ![7, 30, 90].includes(days))
      return NextResponse.json(
        { error: 'Consulta inválida.' },
        { status: 400 }
      );
    const ctx = await requireRole('viewer');
    const connection = await getGoogleServiceConnection(ctx.accountId, service);
    if (!connection?.selected_resource)
      return NextResponse.json({
        selected: false,
        metrics: [],
        columns: [],
        rows: [],
      });
    const report =
      service === 'analytics'
        ? await googleAnalyticsReport(connection, days)
        : await googleBusinessReport(connection, days);
    return NextResponse.json(
      { selected: true, resource: connection.selected_label, ...report },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof GoogleServiceError)
      return NextResponse.json({ error: error.message }, { status: 422 });
    return toErrorResponse(error);
  }
}
