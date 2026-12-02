import { getMediaUrl, downloadMedia } from '@/lib/whatsapp/meta-api';
import { decrypt } from '@/lib/whatsapp/encryption';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logAiUsage } from './usage';

const MAX_AUDIO_BYTES = 24 * 1024 * 1024;
export async function loadTranscriptionAudio(
  db: SupabaseClient,
  accountId: string,
  mediaUrl: string,
  channel: string
): Promise<{ bytes: Uint8Array; mime: string }> {
  const proxy = mediaUrl.match(/^\/api\/whatsapp\/media\/([a-zA-Z0-9_-]+)$/);
  if (proxy) {
    let query = db
      .from('whatsapp_config')
      .select('access_token')
      .eq('account_id', accountId);
    if (channel.startsWith('whatsapp_cloud:'))
      query = query.eq(
        'phone_number_id',
        channel.slice('whatsapp_cloud:'.length)
      );
    const { data, error } = await query
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data)
      throw Error(
        'A conexão oficial do WhatsApp não está disponível para recuperar este áudio.'
      );
    const token = decrypt(data.access_token);
    const info = await getMediaUrl({ mediaId: proxy[1], accessToken: token });
    const audio = await downloadMedia({
      downloadUrl: info.url,
      accessToken: token,
    });
    if (audio.buffer.byteLength > MAX_AUDIO_BYTES)
      throw Error('O áudio deve ter no máximo 24 MB.');
    return {
      bytes: new Uint8Array(audio.buffer),
      mime: audio.contentType || info.mimeType || 'audio/ogg',
    };
  }
  const url = new URL(mediaUrl);
  const storage = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!);
  if (
    url.origin !== storage.origin ||
    !url.pathname.startsWith(
      `/storage/v1/object/public/chat-media/account-${accountId}/`
    )
  )
    throw Error(
      'O arquivo de áudio não está disponível no armazenamento desta conta.'
    );
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok || !response.body)
    throw Error(
      'Não foi possível recuperar este áudio. Ele pode ter expirado.'
    );
  if (Number(response.headers.get('content-length')) > MAX_AUDIO_BYTES)
    throw Error('O áudio deve ter no máximo 24 MB.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > MAX_AUDIO_BYTES) {
      await reader.cancel();
      throw Error('O áudio deve ter no máximo 24 MB.');
    }
    chunks.push(value);
  }
  if (!length) throw Error('O arquivo de áudio está vazio.');
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return {
    bytes,
    mime: response.headers.get('content-type')?.split(';')[0] || 'audio/ogg',
  };
}

export async function transcribeAudio(
  db: SupabaseClient,
  args: {
    accountId: string;
    conversationId: string;
    apiKey: string;
    audio: { bytes: Uint8Array; mime: string };
  }
) {
  const form = new FormData();
  const model = process.env.AI_TRANSCRIPTION_MODEL || 'gpt-transcribe';
  const extension = args.audio.mime.includes('mpeg')
    ? 'mp3'
    : args.audio.mime.includes('webm')
      ? 'webm'
      : args.audio.mime.includes('wav')
        ? 'wav'
        : args.audio.mime.includes('mp4')
          ? 'm4a'
          : 'ogg';
  form.append(
    'file',
    new Blob([new Uint8Array(args.audio.bytes)], { type: args.audio.mime }),
    `audio.${extension}`
  );
  form.append('model', model);
  form.append('response_format', 'json');
  const response = await fetch(
    'https://api.openai.com/v1/audio/transcriptions',
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${args.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(90_000),
    }
  );
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw Error(
      response.status === 429
        ? 'A OpenAI limitou a transcrição. Verifique o saldo e os limites da sua API.'
        : response.status === 401 || response.status === 403
          ? 'A chave OpenAI desta conta não tem autorização para transcrever áudio.'
          : 'Não foi possível transcrever o áudio agora. Tente novamente.'
    );
  const text =
    typeof data?.text === 'string' ? data.text.trim().slice(0, 60000) : '';
  if (!text) throw Error('Não foi possível identificar fala neste áudio.');
  if (data?.usage)
    await logAiUsage(db, {
      accountId: args.accountId,
      conversationId: args.conversationId,
      mode: 'draft',
      provider: 'openai',
      model,
      usage: {
        promptTokens: Number(data.usage.input_tokens) || 0,
        completionTokens: Number(data.usage.output_tokens) || 0,
        totalTokens: Number(data.usage.total_tokens) || 0,
      },
    });
  return { text, model };
}
