import { NextResponse } from 'next/server';
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadAiConfig } from '@/lib/ai/config';
import {
  analyzeConversation,
  ANALYSIS_COLUMNS,
  analysisChannelAllowed,
} from '@/lib/ai/conversation-analysis';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { temperatureFromScore } from '@/lib/ai/conversation-analysis-result';

type Context = { params: Promise<{ conversationId: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { conversationId } = await params;
    const { data: conversation, error } = await supabase
      .from('conversations')
      .select('id,channel,whatsapp_channel_key')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!conversation)
      return NextResponse.json(
        { error: 'Conversa não encontrada.' },
        { status: 404 }
      );
    const channel =
      conversation.whatsapp_channel_key ||
      conversation.channel ||
      'whatsapp_cloud';
    const config = await loadAiConfig(supabase, accountId, {
      channel,
      requireActive: false,
    });
    const { data: analysis, error: readError } = await supabase
      .from('ai_conversation_analyses')
      .select(ANALYSIS_COLUMNS)
      .eq('conversation_id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (readError) throw readError;
    return NextResponse.json({
      analysis,
      enabled: Boolean(
        config?.agentSettings.conversationAnalysisEnabled &&
        analysisChannelAllowed(config, channel)
      ),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(_request: Request, { params }: Context) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const { conversationId } = await params;
    const rate = checkRateLimit(`manual-analysis:${userId}`, {
      limit: 5,
      windowMs: 60_000,
    });
    if (!rate.success) return rateLimitResponse(rate);
    const { data: conversation, error } = await supabase
      .from('conversations')
      .select('id,channel,whatsapp_channel_key')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!conversation)
      return NextResponse.json(
        { error: 'Conversa não encontrada.' },
        { status: 404 }
      );
    const channel =
      conversation.whatsapp_channel_key ||
      conversation.channel ||
      'whatsapp_cloud';
    const config = await loadAiConfig(supabase, accountId, {
      channel,
      requireActive: false,
    });
    if (!config?.agentSettings.conversationAnalysisEnabled)
      return NextResponse.json(
        { error: 'Ative a análise de conversas em Agentes de IA.' },
        { status: 400 }
      );
    try {
      const analysis = await analyzeConversation(
        supabaseAdmin(),
        accountId,
        conversationId,
        config
      );
      return NextResponse.json({ analysis });
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Não foi possível analisar a conversa.',
        },
        { status: 422 }
      );
    }
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const { conversationId } = await params;
    const body = await request.json().catch(() => null);
    if (
      !body ||
      typeof body !== 'object' ||
      typeof body.analyzed_at !== 'string' ||
      !Number.isFinite(Date.parse(body.analyzed_at))
    )
      return NextResponse.json(
        { error: 'Reabra a avaliação para corrigir a versão atual.' },
        { status: 400 }
      );
    const reset = body.reset === true;
    if (
      !reset &&
      (!Number.isInteger(body.score) ||
        body.score < 0 ||
        body.score > 100 ||
        body.temperature !== temperatureFromScore(body.score) ||
        typeof body.reason !== 'string' ||
        !body.reason.trim() ||
        body.reason.length > 2000)
    )
      return NextResponse.json(
        {
          error:
            'Escolha a temperatura, uma pontuação compatível de 0 a 100 e informe o motivo.',
        },
        { status: 400 }
      );
    const { data: conversation, error } = await supabase
      .from('conversations')
      .select('id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!conversation)
      return NextResponse.json(
        { error: 'Conversa não encontrada.' },
        { status: 404 }
      );
    const db = supabaseAdmin();
    const { data: saved, error: saveError } = await db.rpc(
      'correct_ai_lead_score',
      {
        p_account_id: accountId,
        p_conversation_id: conversationId,
        p_user_id: userId,
        p_temperature: reset ? null : body.temperature,
        p_score: reset ? null : body.score,
        p_reason: reset ? '' : body.reason.trim(),
        p_expected_at: body.analyzed_at,
        p_reset: reset,
      }
    );
    if (saveError) throw saveError;
    if (!saved)
      return NextResponse.json(
        {
          error:
            'A avaliação foi atualizada. Reabra o painel antes de corrigir.',
        },
        { status: 409 }
      );
    const { data: analysis, error: readError } = await db
      .from('ai_conversation_analyses')
      .select(ANALYSIS_COLUMNS)
      .eq('conversation_id', conversationId)
      .eq('account_id', accountId)
      .single();
    if (readError) throw readError;
    return NextResponse.json({ analysis });
  } catch (error) {
    return toErrorResponse(error);
  }
}
