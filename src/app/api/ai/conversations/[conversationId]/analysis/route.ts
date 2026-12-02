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
