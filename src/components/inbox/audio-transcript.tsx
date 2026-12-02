'use client';
import { useEffect, useState } from 'react';
import { AudioLines, Loader2, ChevronUp } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import type { Message } from '@/types';

export function AudioTranscript({ message }: { message: Message }) {
  const { canSendMessages } = useAuth();
  const [text, setText] = useState(message.audio_transcription || '');
  const [expanded, setExpanded] = useState(
    Boolean(message.audio_transcription)
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (message.audio_transcription) {
      setText(message.audio_transcription);
      setError('');
    }
  }, [message.audio_transcription]);
  if (message.sender_type !== 'customer') return null;
  async function transcribe() {
    if (text) {
      setExpanded((value) => !value);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(
        `/api/ai/messages/${encodeURIComponent(message.id)}/transcribe`,
        { method: 'POST' }
      );
      const data = await response.json();
      if (!response.ok)
        throw Error(response.status >= 500
          ? 'Não foi possível iniciar a transcrição. Tente novamente em instantes.'
          : data.error || 'Não foi possível transcrever este áudio.');
      setText(data.text);
      setExpanded(true);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Falha na transcrição.'
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className="mt-2 min-w-0 text-xs"
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        aria-label={
          text
            ? expanded
              ? 'Ocultar transcrição'
              : 'Ver transcrição'
            : 'Transcrever áudio'
        }
        aria-expanded={Boolean(text && expanded)}
        disabled={busy || (!text && !canSendMessages)}
        onClick={() => void transcribe()}
        className="border-primary/20 bg-primary/10 text-primary hover:bg-primary/20 inline-flex min-h-8 items-center gap-2 rounded-lg border px-2.5 py-1.5 font-medium transition-colors disabled:opacity-50"
      >
        {busy ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : text && expanded ? (
          <ChevronUp className="size-3.5" />
        ) : (
          <AudioLines className="size-3.5" />
        )}
        {busy
          ? 'Transcrevendo…'
          : text
            ? expanded
              ? 'Ocultar transcrição'
              : 'Ver transcrição'
            : 'Transcrever'}
      </button>
      {text && expanded && (
        <div className="border-border/50 bg-background/30 mt-2 rounded-lg border p-2.5">
          <p className="text-muted-foreground mb-1 text-[10px] font-semibold tracking-wide uppercase">
            Transcrição
          </p>
          <p className="leading-relaxed break-words whitespace-pre-wrap">
            {text}
          </p>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="text-destructive mt-1.5 max-w-72 text-[11px] leading-relaxed"
        >
          {error}
        </p>
      )}
    </div>
  );
}
