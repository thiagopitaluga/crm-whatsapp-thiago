import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

type Context = { params: Promise<{ pipelineId: string }> };
export async function GET(_request: Request, { params }: Context) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { pipelineId } = await params;
    const { data: pipeline, error } = await supabase
      .from('pipelines')
      .select('id')
      .eq('id', pipelineId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!pipeline)
      return NextResponse.json(
        { error: 'Funil não encontrado.' },
        { status: 404 }
      );
    const [progress, config] = await Promise.all([
      supabase.rpc('pipeline_ai_analysis_progress', {
        p_pipeline_id: pipelineId,
      }),
      supabase
        .from('ai_configs')
        .select('automation_paused,crm_paused')
        .eq('account_id', accountId)
        .maybeSingle(),
    ]);
    if (progress.error) throw progress.error;
    if (config.error) throw config.error;
    return NextResponse.json({
      ...progress.data,
      global_paused: Boolean(config.data?.crm_paused ?? config.data?.automation_paused),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin');
    const { pipelineId } = await params;
    const limit = checkRateLimit(`pipeline-ai-toggle:${userId}`, {
      limit: 15,
      windowMs: 60000,
    });
    if (!limit.success) return rateLimitResponse(limit);
    const body = await request.json().catch(() => null);
    if (typeof body?.enabled !== 'boolean')
      return NextResponse.json(
        { error: 'Informe se a análise deve ficar ativada.' },
        { status: 400 }
      );
    const { data: pipeline, error } = await supabase
      .from('pipelines')
      .select('id')
      .eq('id', pipelineId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!pipeline)
      return NextResponse.json(
        { error: 'Funil não encontrado.' },
        { status: 404 }
      );
    if (body.enabled) {
      const { data: config, error: configError } = await supabase
        .from('ai_configs')
        .select('api_key,automation_paused,crm_paused')
        .eq('account_id', accountId)
        .maybeSingle();
      if (configError) throw configError;
      if (!config?.api_key)
        return NextResponse.json(
          {
            error:
              'Cadastre uma chave em Agentes de IA antes de iniciar a análise.',
          },
          { status: 400 }
        );
      if (config.crm_paused ?? config.automation_paused)
        return NextResponse.json(
          {
            error:
            'A IA do CRM está pausada. Ative-a no controle de IA ao lado do tema para iniciar.',
          },
          { status: 409 }
        );
    }
    const { error: writeError } = await supabaseAdmin().rpc(
      'set_pipeline_ai_analysis',
      {
        p_account_id: accountId,
        p_pipeline_id: pipelineId,
        p_enabled: body.enabled,
        p_user_id: userId,
      }
    );
    if (writeError) throw writeError;
    return NextResponse.json({ enabled: body.enabled });
  } catch (error) {
    return toErrorResponse(error);
  }
}
