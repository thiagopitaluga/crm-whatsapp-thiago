'use client';
import { useEffect, useState } from 'react';
import { FileAudio, Loader2, ChevronUp } from 'lucide-react';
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
    if (message.audio_transcription) setText(message.audio_transcription);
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
        throw Error(data.error || 'Não foi possível transcrever este áudio.');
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
        className="border-border/70 bg-background/40 text-muted-foreground hover:bg-muted hover:text-foreground inline-flex items-center gap-1.5 rounded-md border px-2 py-1 transition-colors disabled:opacity-50"
      >
        {busy ? (
          <Loader2 className="size-3 animate-spin" />
        ) : text && expanded ? (
          <ChevronUp className="size-3" />
        ) : (
          <FileAudio className="size-3" />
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
