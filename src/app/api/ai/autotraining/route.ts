import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadAiConfig } from '@/lib/ai/config';
import { trainingSettings } from '@/lib/ai/autotraining-settings';

const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const columns =
  'id,agent_id,channel_key,status,total,processed,skipped,draft,error,created_at,updated_at';
const fail = (error: string, status = 400) =>
  NextResponse.json({ error }, { status });
export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const agent = new URL(request.url).searchParams.get('agent_id');
    if (!uuid(agent)) return fail('Selecione um agente válido.');
    const { data, error } = await supabase
      .from('ai_autotraining_jobs')
      .select(columns)
      .eq('account_id', accountId)
      .eq('agent_id', agent)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return NextResponse.json(
      { job: data },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin');
    const body = await request.json().catch(() => ({}));
    if (
      !uuid(body.agent_id) ||
      typeof body.channel_key !== 'string' ||
      !/^whatsapp_(cloud|evolution)(:[a-zA-Z0-9-]{1,80})?$/.test(
        body.channel_key
      )
    )
      return fail('Selecione um agente e um WhatsApp válidos.');
    const limit = body.limit ?? 1000;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
      return fail('Escolha de 1 a 1.000 conversas.');
    // Every lookup remains scoped to the authenticated organization, even though
    // the durable job itself is created using a service-only RPC.
    const channel = await supabase
      .from('whatsapp_channels')
      .select('id')
      .eq('account_id', accountId)
      .eq('channel_key', body.channel_key)
      .maybeSingle();
    if (channel.error) throw channel.error;
    if (!channel.data) {
      const legacy =
        body.channel_key === 'whatsapp_cloud'
          ? await supabase
              .from('whatsapp_config')
              .select('id')
              .eq('account_id', accountId)
              .limit(1)
          : body.channel_key === 'whatsapp_evolution'
            ? await supabase
                .from('conversations')
                .select('id')
                .eq('account_id', accountId)
                .eq('channel', 'whatsapp_evolution')
                .is('whatsapp_channel_key', null)
                .limit(1)
            : { data: [], error: null };
      if (legacy.error) throw legacy.error;
      if (!legacy.data?.length)
        return fail('WhatsApp não encontrado nesta conta.', 404);
    }
    const config = await loadAiConfig(supabase, accountId, {
      agentId: body.agent_id,
      requireActive: false,
    });
    if (!config)
      return fail(
        'Configure o provedor, o modelo e a chave de IA do agente antes de treinar.'
      );
    const { data, error } = await supabaseAdmin().rpc('start_ai_autotraining', {
      p_account: accountId,
      p_agent: body.agent_id,
      p_user: userId,
      p_channel: body.channel_key,
      p_limit: limit,
    });
    if (error) {
      if (error.code === '23505')
        return fail('Este agente já tem uma análise em andamento.', 409);
      if (error.message.includes('no_training_history'))
        return fail(
          'Este WhatsApp ainda não tem conversas sincronizadas com mensagens de texto do cliente e do atendente.'
        );
      if (error.message.includes('agent_not_found'))
        return fail('Agente não encontrado.', 404);
      throw error;
    }
    return NextResponse.json({ id: data }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function PATCH(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const body = await request.json().catch(() => ({}));
    if (!uuid(body.id)) return fail('Treinamento inválido.');
    const { data: job, error } = await supabase
      .from('ai_autotraining_jobs')
      .select('id,status')
      .eq('account_id', accountId)
      .eq('id', body.id)
      .maybeSingle();
    if (error) throw error;
    if (!job) return fail('Treinamento não encontrado.', 404);
    const db = supabaseAdmin();
    if (body.action === 'cancel') {
      const result = await db
        .from('ai_autotraining_jobs')
        .update({
          status: 'cancelled',
          lease_token: null,
          lease_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', job.id)
        .eq('account_id', accountId)
        .in('status', ['queued', 'running', 'ready'])
        .select('id');
      if (result.error) throw result.error;
      if (!result.data?.length)
        return fail('Este treinamento já foi concluído.', 409);
      return NextResponse.json({ success: true });
    }
    if (body.action !== 'apply') return fail('Ação inválida.');
    const settings = trainingSettings(body.settings);
    if (!Object.keys(settings).length)
      return fail('Selecione ao menos um campo para aplicar.');
    const result = await db.rpc('apply_ai_autotraining', {
      p_account: accountId,
      p_job: job.id,
      p_settings: settings,
    });
    if (result.error) {
      if (result.error.message.includes('agent_changed'))
        return fail(
          'O agente foi editado depois do início desta análise. Inicie outro treinamento para preservar suas alterações.',
          409
        );
      if (result.error.message.includes('training_not_ready'))
        return fail('A análise ainda não está pronta para aplicar.', 409);
      throw result.error;
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
