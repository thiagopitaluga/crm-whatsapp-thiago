import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('viewer');
    const pipelineId = new URL(request.url).searchParams.get('pipelineId');
    if (!pipelineId || !/^[0-9a-f-]{36}$/i.test(pipelineId)) {
      return NextResponse.json({ error: 'Funil inválido.' }, { status: 400 });
    }

    const { data: pipeline, error: pipelineError } = await ctx.supabase
      .from('pipelines')
      .select('id')
      .eq('account_id', ctx.accountId)
      .eq('id', pipelineId)
      .maybeSingle();
    if (pipelineError) throw pipelineError;
    if (!pipeline) {
      return NextResponse.json(
        { error: 'Funil não encontrado.' },
        { status: 404 }
      );
    }

    const { data, error } = await supabaseAdmin().rpc(
      'pipeline_unanswered_deals',
      { p_account: ctx.accountId, p_pipeline: pipelineId }
    );
    if (error) throw error;
    return NextResponse.json(
      { dealIds: (data ?? []).map((row: { deal_id: string }) => row.deal_id) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
