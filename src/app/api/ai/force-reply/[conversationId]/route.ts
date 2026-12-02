import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadAiConfig } from '@/lib/ai/config';
import { buildConversationContext } from '@/lib/ai/context';
import { buildSystemPrompt } from '@/lib/ai/defaults';
import { retrieveKnowledge } from '@/lib/ai/knowledge';
import { generateReply } from '@/lib/ai/generate';
import { logAiUsage } from '@/lib/ai/usage';
import { engineSendText } from '@/lib/flows/meta-send';
import { claimPendingAiReply, finishAiReply } from '@/lib/ai/reply-claim';
import { analysisChannelAllowed } from '@/lib/ai/conversation-analysis';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  let source: string | null = null;
  let target: string | null = null;
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const { conversationId } = await params;
    target = conversationId;
    const limit = checkRateLimit(`ai-force:${userId}`, {
      limit: 3,
      windowMs: 60_000,
    });
    if (!limit.success) return rateLimitResponse(limit);
    if (
      !checkRateLimit(
        `ai-autoreply:${accountId}`,
        RATE_LIMITS.aiAutoReplyAccount
      ).success
    )
      return NextResponse.json(
        { error: 'Limite de respostas da conta atingido. Tente em um minuto.' },
        { status: 429 }
      );
    const { data: conversation, error } = await supabase
      .from('conversations')
      .select(
        'id,contact_id,channel,whatsapp_channel_key,status,ai_control_updated_at,assigned_agent_id,ai_autoreply_disabled'
      )
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!conversation?.contact_id)
      return NextResponse.json(
        { error: 'Conversa não encontrada.' },
        { status: 404 }
      );
    const channel =
      conversation.whatsapp_channel_key ||
      conversation.channel ||
      'whatsapp_cloud';
    if (!channel.startsWith('whatsapp_') || conversation.status === 'closed')
      return NextResponse.json(
        {
          error:
            'Abra uma conversa de WhatsApp para solicitar a resposta da IA.',
        },
        { status: 400 }
      );
    const config = await loadAiConfig(supabase, accountId, {
      channel,
      requireActive: false,
    });
    if (!config || !analysisChannelAllowed(config, channel))
      return NextResponse.json(
        { error: 'Conecte este canal a um agente com uma chave de IA válida.' },
        { status: 400 }
      );
    const db = supabaseAdmin();
    source = await claimPendingAiReply(db, accountId, conversationId, {
      retryHandoff: true,
    });
    if (!source)
      return NextResponse.json(
        {
          error:
            'Não há mensagem pendente do lead, ou uma resposta de IA já foi solicitada para esta mensagem.',
        },
        { status: 409 }
      );
    const messages = await buildConversationContext(db, conversationId);
    if (!messages.length) {
      await finishAiReply(db, conversationId, source, 'cancelled');
      return NextResponse.json(
        { error: 'Não há texto disponível no histórico para a IA responder.' },
        { status: 422 }
      );
    }
    const lastInbound =
      [...messages].reverse().find((message) => message.role === 'user')
        ?.content ?? '';
    const knowledge = await retrieveKnowledge(
      db,
      accountId,
      config,
      lastInbound
    );
    const result = await generateReply({
      config,
      messages,
      systemPrompt:
        buildSystemPrompt({
          userPrompt: config.systemPrompt,
          mode: 'draft',
          knowledge,
          agentSettings: config.agentSettings,
        }) +
        '\nO atendente pediu uma resposta para enviar agora. Se faltar contexto sobre o produto, serviço ou preço, faça uma pergunta breve de esclarecimento ou diga que confirmará a informação, sem inventar valores ou condições. Solicite intervenção humana apenas quando realmente necessário, como pedido explícito do cliente para falar com uma pessoa.',
    });
    await logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage: result.usage,
    });
    const [current, latest] = await Promise.all([
      db
        .from('conversations')
        .select(
          'ai_control_updated_at,assigned_agent_id,ai_autoreply_disabled,status'
        )
        .eq('id', conversationId)
        .eq('account_id', accountId)
        .maybeSingle(),
      db
        .from('messages')
        .select('id')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (current.error) throw current.error;
    if (latest.error) throw latest.error;
    if (
      !current.data ||
      current.data.status === 'closed' ||
      current.data.ai_control_updated_at !==
        conversation.ai_control_updated_at ||
      current.data.assigned_agent_id !== conversation.assigned_agent_id ||
      current.data.ai_autoreply_disabled !==
        conversation.ai_autoreply_disabled ||
      latest.data?.id !== source
    ) {
      await finishAiReply(db, conversationId, source, 'cancelled');
      return NextResponse.json(
        {
          error:
            'A conversa mudou durante a geração. Nenhuma resposta foi enviada.',
        },
        { status: 409 }
      );
    }
    if (result.handoff || !result.text) {
      await db
        .from('conversations')
        .update({
          ai_autoreply_disabled: true,
          ai_handoff_summary:
            'A IA precisa de uma pessoa para continuar este atendimento.',
        })
        .eq('id', conversationId)
        .eq('account_id', accountId);
      await finishAiReply(db, conversationId, source, 'handoff');
      return NextResponse.json({
        sent: false,
        handoff: true,
        patch: {
          ai_autoreply_disabled: true,
          ai_handoff_summary:
            'A IA precisa de uma pessoa para continuar este atendimento.',
        },
        message: 'A IA solicitou intervenção humana e não enviou uma resposta.',
      });
    }
    await engineSendText({
      accountId,
      userId,
      conversationId,
      contactId: conversation.contact_id,
      text: result.text,
      aiGenerated: true,
    });
    await finishAiReply(db, conversationId, source, 'sent');
    return NextResponse.json({
      sent: true,
      message:
        'Resposta enviada. O modo de atendimento da conversa foi mantido.',
    });
  } catch (error) {
    if (source && target)
      await finishAiReply(supabaseAdmin(), target, source, 'failed');
    return toErrorResponse(error);
  }
}
