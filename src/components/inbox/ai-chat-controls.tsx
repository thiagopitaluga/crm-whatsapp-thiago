'use client';
import { useEffect, useState } from 'react';
import { Bot, Hand, Play, Zap, AlertCircle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { resolveAiChatStatus, AI_CHAT_LABELS } from '@/lib/ai/chat-status';

type State = {
  configured: boolean;
  active: boolean;
  maxReplies: number;
  conversation: {
    ai_autoreply_disabled: boolean;
    ai_handoff_summary: string | null;
    ai_reply_count: number;
    assigned_agent_id: string | null;
    whatsapp_channel_key?: string | null;
    channel?: string;
    status?: string;
  };
};
export function AiChatControls({
  conversationId,
  onChange,
}: {
  conversationId: string;
  onChange: (patch: {
    ai_autoreply_disabled: boolean;
    assigned_agent_id?: string | null;
  }) => void;
}) {
  const { canSendMessages } = useAuth();
  const [data, setData] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    const load = async () => {
      try {
        const response = await fetch(`/api/ai/autoreply/${conversationId}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.ok) {
          const payload = await response.json();
          if (!controller.signal.aborted) setData(payload);
        }
      } catch {
        /* A network error must not display a false active state. */
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (!document.hidden) void load();
    }, 30_000);
    window.addEventListener('crm-ai-control-updated', load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('crm-ai-control-updated', load);
    };
  }, [conversationId]);
  if (!data?.configured) return null;
  const channel =
    data.conversation.whatsapp_channel_key ||
    data.conversation.channel ||
    'whatsapp_cloud';
  const status = resolveAiChatStatus(data.conversation, [
    {
      channel_keys: [channel],
      configured: true,
      active: data.active,
      maxReplies: data.maxReplies,
    },
  ]);
  const takenOver = Boolean(
    data.conversation.ai_autoreply_disabled ||
    data.conversation.assigned_agent_id ||
    status === 'needs_human'
  );
  async function act(force = false) {
    if (!data) return;
    setBusy(true);
    try {
      const response = await fetch(
        force
          ? `/api/ai/force-reply/${conversationId}`
          : `/api/ai/autoreply/${conversationId}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            paused: !takenOver,
            assign_to_me: !takenOver,
          }),
        }
      );
      const payload = await response.json();
      if (!response.ok)
        throw Error(
          payload.error || 'Não foi possível atualizar o atendimento.'
        );
      if (payload.patch) {
        setData((current) =>
          current
            ? {
                ...current,
                conversation: { ...current.conversation, ...payload.patch },
              }
            : current
        );
        onChange(payload.patch);
      }
      window.dispatchEvent(
        new CustomEvent('crm-ai-control-updated', {
          detail: { conversationId, patch: payload.patch },
        })
      );
      toast[force && payload.handoff ? 'warning' : 'success'](
        payload.message ||
          (takenOver
            ? 'Conversa devolvida para a IA. Ela responderá às próximas mensagens.'
            : 'Você assumiu a conversa. A IA está pausada.')
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao controlar a IA.'
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className={`flex shrink-0 flex-wrap items-center gap-2 border-y px-3 py-2 text-xs sm:px-4 ${status === 'needs_human' ? 'border-red-500/20 bg-red-500/5' : 'border-border bg-muted/30'}`}
    >
      <div className="mr-auto flex min-w-0 items-center gap-2">
        {status === 'needs_human' ? (
          <AlertCircle className="size-4 shrink-0 text-red-500" />
        ) : (
          <Bot
            className={`size-4 shrink-0 ${status === 'active' ? 'text-emerald-500' : 'text-amber-500'}`}
          />
        )}
        <div className="min-w-0">
          <p className="font-medium">{AI_CHAT_LABELS[status]}</p>
          {data.conversation.ai_handoff_summary && (
            <p
              className="text-muted-foreground max-w-72 truncate text-[10px]"
              title={data.conversation.ai_handoff_summary}
            >
              {data.conversation.ai_handoff_summary}
            </p>
          )}
        </div>
      </div>
      {canSendMessages && (
        <>
          <button
            type="button"
            disabled={busy || (takenOver && !data.active)}
            onClick={() => void act()}
            title={
              takenOver
                ? 'Libera o atendimento automático para as próximas mensagens'
                : 'Pausa a IA e atribui esta conversa a você'
            }
            className="bg-card hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="size-3 animate-spin" />
            ) : takenOver ? (
              <Play className="size-3" />
            ) : (
              <Hand className="size-3" />
            )}
            {takenOver ? 'Devolver para IA' : 'Assumir conversa'}
          </button>
          <button
            type="button"
            disabled={busy || data.conversation.status === 'closed'}
            onClick={() => void act(true)}
            title="Gera e envia uma resposta à mensagem pendente agora, mantendo o modo atual de atendimento"
            className="border-primary/20 bg-primary/5 text-primary hover:bg-primary/10 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium disabled:opacity-50"
          >
            <Zap className="size-3" />
            Forçar IA
          </button>
        </>
      )}
    </div>
  );
}
