import { NextResponse } from 'next/server';
import { assistantAccount } from '@/lib/ai/crm-assistant-access';
import { toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { logAiUsage } from '@/lib/ai/usage';
import { AiError } from '@/lib/ai/types';
import { loadFunnelContactHistory } from '@/lib/ai/funnel-agent';
import {
  assistantContext,
  compactAssistantSnapshot,
  assistantSystemPrompt,
  parseAssistantAnswer,
  isUuid,
  type AssistantSnapshot,
} from '@/lib/ai/crm-assistant-context';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
export const maxDuration = 240;
const fail = (error: string, status = 400, extra = {}) =>
  NextResponse.json({ error, ...extra }, { status });
const messageColumns = 'id,role,content,sources,metadata,created_at,request_id';
const threadColumns = 'id,title,focus_contact_id,busy_until,updated_at';
async function snapshot(
  accountId: string,
  pipeline: string | null,
  days: number
) {
  const db = supabaseAdmin();
  if (pipeline) {
    const { data, error } = await db
      .from('pipelines')
      .select('id')
      .eq('account_id', accountId)
      .eq('id', pipeline)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
  }
  const { data, error } = await db.rpc('crm_assistant_snapshot', {
    p_account: accountId,
    p_pipeline: pipeline,
    p_days: days,
  });
  if (error) throw error;
  return data as AssistantSnapshot;
}
export async function GET(request: Request) {
  try {
    const { supabase, accountId, userId } = await assistantAccount();
    const query = new URL(request.url).searchParams;
    const search = query.get('q')?.trim().slice(0, 80);
    if (search) {
      if (search.length < 2) return NextResponse.json({ contacts: [] });
      const digits = search.replace(/\D/g, '');
      const filter = search.replace(/[\\%_]/g, '\\$&');
      let lookup = supabase
        .from('contacts')
        .select('id,name,phone')
        .eq('account_id', accountId);
      lookup =
        digits.length >= 3 && !/[\p{L}]/u.test(search)
          ? lookup.ilike('phone', `%${digits}%`)
          : lookup.ilike('name', `%${filter}%`);
      const { data, error } = await lookup.order('name').limit(8);
      if (error) throw error;
      return NextResponse.json(
        { contacts: data ?? [] },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const pipeline = query.get('pipeline') || null,
      days = Number(query.get('days') || 7);
    if ((pipeline && !isUuid(pipeline)) || ![7, 30, 90].includes(days))
      return fail('Selecione um funil e um período válidos.');
    const data = await snapshot(accountId, pipeline, days);
    if (!data) return fail('Funil não encontrado nesta conta.', 404);
    const { data: config, error: configError } = await supabase
      .from('ai_configs')
      .select(
        'api_key,local_enabled,local_connection_id,local_model,local_crm_enabled,provider,model'
      )
      .eq('account_id', accountId)
      .maybeSingle();
    if (configError) throw configError;
    const configured = !!(
      config?.api_key ||
      (config?.local_enabled &&
        config?.local_connection_id &&
        config?.local_model &&
        config?.local_crm_enabled)
    );
    const overview = {
      generated_at: data.generated_at,
      summary: data.summary,
      pipelines: data.pipelines,
      days,
      configured,
      scope:
        'Funis, análises de leads, conversas individuais sincronizadas e tarefas.',
    };
    if (query.get('view') === 'overview')
      return NextResponse.json(overview, {
        headers: { 'Cache-Control': 'no-store' },
      });
    const db = supabaseAdmin();
    const { data: threads, error } = await db
      .from('ai_assistant_threads')
      .select(threadColumns)
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(30);
    if (error) throw error;
    const selected = query.get('thread_id') || threads?.[0]?.id;
    if (selected && !isUuid(selected)) return fail('Conversa inválida.');
    const { data: thread, error: threadError } = selected
      ? await db
          .from('ai_assistant_threads')
          .select(threadColumns)
          .eq('id', selected)
          .eq('account_id', accountId)
          .eq('user_id', userId)
          .maybeSingle()
      : { data: null, error: null };
    if (threadError) throw threadError;
    if (selected && !thread) return fail('Conversa não encontrada.', 404);
    const { data: messages, error: messageError } = thread
      ? await db
          .from('ai_assistant_messages')
          .select(messageColumns)
          .eq('thread_id', thread.id)
          .eq('account_id', accountId)
          .eq('user_id', userId)
          .order('position', { ascending: false })
          .limit(60)
      : { data: [], error: null };
    if (messageError) throw messageError;
    let focus = null;
    if (thread?.focus_contact_id) {
      const result = await supabase
        .from('contacts')
        .select('id,name,phone')
        .eq('account_id', accountId)
        .eq('id', thread.focus_contact_id)
        .maybeSingle();
      if (result.error) throw result.error;
      focus = result.data;
    }
    return NextResponse.json(
      {
        ...overview,
        threads: threads ?? [],
        thread,
        focus,
        messages: [...(messages ?? [])].reverse(),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function POST(request: Request) {
  let active: {
    accountId: string;
    userId: string;
    thread: string;
    token: string;
  } | null = null;
  try {
    const { supabase, accountId, userId } = await assistantAccount();
    for (const [key, limits] of [
      [`crm-assistant:${userId}`, RATE_LIMITS.aiDraft],
      [`crm-assistant-account:${accountId}`, RATE_LIMITS.aiDraftAccount],
    ] as const) {
      const limit = checkRateLimit(key, limits);
      if (!limit.success) return rateLimitResponse(limit);
    }
    const raw = await request.text();
    if (raw.length > 12000) return fail('A pergunta excedeu o limite.', 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail('Envie uma pergunta válida.');
    }
    const question =
      typeof body?.question === 'string' ? body.question.trim() : '';
    if (
      !question ||
      question.length > 3000 ||
      !isUuid(body?.thread_id) ||
      !isUuid(body?.request_id)
    )
      return fail(
        'Envie uma pergunta de até 3.000 caracteres em uma conversa válida.'
      );
    const pipeline = body.pipeline || null,
      days = body.days ?? 7,
      focusId = body.contact_id || null;
    if (
      (pipeline && !isUuid(pipeline)) ||
      (focusId && !isUuid(focusId)) ||
      ![7, 30, 90].includes(days)
    )
      return fail('Filtro inválido.');
    const timeZone =
      typeof body.time_zone === 'string' ? body.time_zone : 'America/Sao_Paulo';
    try {
      new Intl.DateTimeFormat('pt-BR', { timeZone }).format();
    } catch {
      return fail('Fuso horário inválido.');
    }
    const config = await loadAiConfig(supabase, accountId, {
      requireActive: false,
      automationScope: 'crm',
    });
    if (!config)
      return fail(
        'Configure a IA para consultas do CRM em Agentes de IA.',
        400,
        { code: 'ai_not_configured' }
      );
    const data = await snapshot(accountId, pipeline, days);
    if (!data) return fail('Funil não encontrado nesta conta.', 404);
    const db = supabaseAdmin();
    let focus = null;
    if (focusId) {
      focus = await loadFunnelContactHistory(db, accountId, focusId);
      if (!focus) return fail('Contato não encontrado nesta conta.', 404);
      focus = {
        ...focus,
        recent_messages: focus.recent_messages.slice(-24).map((message) => ({
          ...message,
          text: message.text?.slice(0, 500),
        })),
      };
    }
    const { data: reservation, error: reserveError } = await db.rpc(
      'reserve_assistant_turn',
      {
        p_account: accountId,
        p_user: userId,
        p_thread: body.thread_id,
        p_request: body.request_id,
        p_question: question,
        p_focus: focusId,
      }
    );
    if (reserveError) {
      if (reserveError.message.includes('assistant_busy'))
        return fail(
          'Esta conversa já está sendo respondida. Aguarde a conclusão.',
          409,
          { code: 'assistant_busy' }
        );
      if (reserveError.message.includes('thread_not_found'))
        return fail('Conversa não encontrada.', 404);
      if (reserveError.message.includes('thread_limit'))
        return fail('Você atingiu o limite de 100 conversas do assistente.');
      if (reserveError.message.includes('request_conflict'))
        return fail('Esta solicitação já foi usada para outra pergunta.', 409);
      throw reserveError;
    }
    if (reservation.completed)
      return NextResponse.json({
        message: reservation.message,
        thread_id: body.thread_id,
        reused: true,
        overview: { generated_at: data.generated_at, summary: data.summary },
      });
    active = {
      accountId,
      userId,
      thread: body.thread_id,
      token: reservation.token,
    };
    const { data: history, error: historyError } = await db
      .from('ai_assistant_messages')
      .select('role,content')
      .eq('thread_id', body.thread_id)
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .order('position', { ascending: false })
      .limit(12);
    if (historyError) throw historyError;
    const local = !!config.localConnection;
    const context = assistantContext(
      local ? compactAssistantSnapshot(data) : data,
      local && focus
        ? {
            ...focus,
            recent_messages: focus.recent_messages
              .slice(-4)
              .map((message) => ({
                ...message,
                text: message.text?.slice(0, 200),
              })),
          }
        : focus,
      timeZone
    );
    const model = local
      ? {
          generated_at: data.generated_at,
          summary: data.summary,
          opportunities: context.model.opportunities.map((row) => ({
            ref: row.ref,
            lead: row.lead,
            score: row.score,
            stage: row.stage,
            needs_reply: row.needs_reply,
            next_step: row.next_step.slice(0, 80),
            analysis: row.analysis_summary.slice(0, 90),
            analysis_may_be_outdated: row.analysis_may_be_outdated,
          })),
          waiting: context.model.waiting
            .slice(0, 2)
            .map((row) => ({
              ref: row.ref,
              lead: row.lead,
              channel: row.channel,
              last_message_date: row.last_message_date,
              last_message: row.last_message.slice(0, 80),
            })),
          tasks: context.model.tasks.slice(0, 2),
          focused_contact: context.model.focused_contact,
        }
      : context.model;
    const response = await generateReply({
      config: {
        ...config,
        agentSettings: {
          ...config.agentSettings,
          maxTokens: local ? 600 : 3000,
          creativity: 0.2,
        },
      },
      systemPrompt: assistantSystemPrompt(model, local),
      messages: [...(history ?? [])]
        .slice(0, local ? 3 : 12)
        .reverse()
        .map((message) => ({
          role: message.role as 'user' | 'assistant',
          content: message.content.slice(
            0,
            local ? (message.content === question ? 3000 : 600) : 5000
          ),
        })),
    });
    await logAiUsage(db, {
      accountId,
      conversationId: null,
      mode: 'draft',
      provider: config.provider,
      model: config.model,
      usage: response.usage,
    });
    const parsed = parseAssistantAnswer(response.text, context.sources);
    const { data: finished, error: finishError } = await db.rpc(
      'finish_assistant_turn',
      {
        p_account: accountId,
        p_user: userId,
        p_thread: body.thread_id,
        p_request: body.request_id,
        p_token: reservation.token,
        p_answer: parsed.content,
        p_sources: parsed.sources,
      }
    );
    if (finishError) throw finishError;
    if (!finished)
      throw new Error(
        'A conversa foi atualizada durante a resposta. Abra novamente para conferir.'
      );
    const metadata = {
      snapshot_at: data.generated_at,
      provider: response.usage?.provider ?? config.provider,
      model: response.usage?.model ?? config.model,
      days,
      pipeline_id: pipeline,
    };
    const { data: message, error: readError } = await db
      .from('ai_assistant_messages')
      .update({ metadata })
      .eq('thread_id', body.thread_id)
      .eq('account_id', accountId)
      .eq('user_id', userId)
      .eq('request_id', body.request_id)
      .eq('role', 'assistant')
      .select(messageColumns)
      .single();
    if (readError) throw readError;
    active = null;
    return NextResponse.json({
      thread_id: body.thread_id,
      message,
      overview: { generated_at: data.generated_at, summary: data.summary },
    });
  } catch (error) {
    if (active) {
      await supabaseAdmin()
        .from('ai_assistant_threads')
        .update({ busy_until: null, busy_token: null })
        .eq('id', active.thread)
        .eq('account_id', active.accountId)
        .eq('user_id', active.userId)
        .eq('busy_token', active.token);
      return fail(
        error instanceof AiError
          ? error.message
          : 'Não foi possível concluir a resposta. Sua pergunta foi salva e pode ser tentada novamente.',
        error instanceof AiError ? error.status : 502,
        {
          code: error instanceof AiError ? error.code : 'assistant_failed',
          saved_question: true,
        }
      );
    }
    return toErrorResponse(error);
  }
}
