import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadAiConfig } from '@/lib/ai/config';
import {
  loadTranscriptionAudio,
  transcribeAudio,
} from '@/lib/ai/transcribe-audio';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';

export const maxDuration = 120;
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ messageId: string }> }
) {
  let claimedId: string | null = null;
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const { messageId } = await params;
    const { data: message, error } = await supabase
      .from('messages')
      .select(
        'id,conversation_id,sender_type,content_type,media_url,audio_transcription,audio_transcription_status,audio_transcription_at,conversations!messages_conversation_id_fkey!inner(account_id,channel,whatsapp_channel_key)'
      )
      .eq('id', messageId)
      .eq('conversations.account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (
      !message ||
      message.content_type !== 'audio' ||
      message.sender_type !== 'customer'
    )
      return NextResponse.json(
        { error: 'Áudio recebido não encontrado nesta conta.' },
        { status: 404 }
      );
    if (message.audio_transcription)
      return NextResponse.json({
        text: message.audio_transcription,
        cached: true,
      });
    if (!message.media_url)
      return NextResponse.json(
        {
          error: 'O arquivo deste áudio não está disponível para transcrição.',
        },
        { status: 422 }
      );
    const limit = checkRateLimit(`audio-transcribe:${userId}`, {
      limit: 10,
      windowMs: 60_000,
    });
    if (!limit.success) return rateLimitResponse(limit);
    const conversation = message.conversations as unknown as {
      channel?: string;
      whatsapp_channel_key?: string;
    };
    const channel =
      conversation.whatsapp_channel_key ||
      conversation.channel ||
      'whatsapp_cloud';
    const config = await loadAiConfig(supabase, accountId, {
      channel,
      requireActive: false,
    });
    const apiKey =
      config?.provider === 'openai' ? config.apiKey : config?.embeddingsApiKey;
    if (!apiKey)
      return NextResponse.json(
        {
          error:
            'Cadastre uma chave OpenAI em Agentes de IA para transcrever áudios.',
        },
        { status: 400 }
      );
    const db = supabaseAdmin();
    const now = new Date().toISOString();
    let claim = db
      .from('messages')
      .update({
        audio_transcription_status: 'processing',
        audio_transcription_at: now,
      })
      .eq('id', messageId);
    if (message.audio_transcription_status === 'processing') {
      if (
        !message.audio_transcription_at ||
        Date.now() - Date.parse(message.audio_transcription_at) < 180_000
      )
        return NextResponse.json(
          {
            error: 'Este áudio já está sendo transcrito. Aguarde um instante.',
          },
          { status: 409 }
        );
      claim = claim.eq(
        'audio_transcription_at',
        message.audio_transcription_at
      );
    } else
      claim = claim.or(
        'audio_transcription_status.is.null,audio_transcription_status.eq.failed'
      );
    const { data: lock, error: claimError } = await claim
      .select('id')
      .maybeSingle();
    if (claimError) throw claimError;
    if (!lock)
      return NextResponse.json(
        {
          error:
            'Este áudio já está sendo transcrito ou a transcrição ficou pronta. Atualize a conversa.',
        },
        { status: 409 }
      );
    claimedId = messageId;
    try {
      const audio = await loadTranscriptionAudio(
        db,
        accountId,
        message.media_url,
        channel
      );
      const result = await transcribeAudio(db, {
        accountId,
        conversationId: message.conversation_id,
        apiKey,
        audio,
      });
      const { error: saveError } = await db
        .from('messages')
        .update({
          audio_transcription: result.text,
          audio_transcription_model: result.model,
          audio_transcription_status: 'done',
          audio_transcription_at: new Date().toISOString(),
        })
        .eq('id', messageId);
      if (saveError) throw saveError;
      return NextResponse.json({ text: result.text, cached: false });
    } catch (error) {
      await db
        .from('messages')
        .update({ audio_transcription_status: 'failed' })
        .eq('id', messageId);
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Não foi possível transcrever o áudio.',
        },
        { status: 422 }
      );
    }
  } catch (error) {
    if (claimedId)
      await supabaseAdmin()
        .from('messages')
        .update({ audio_transcription_status: 'failed' })
        .eq('id', claimedId);
    return toErrorResponse(error);
  }
}
