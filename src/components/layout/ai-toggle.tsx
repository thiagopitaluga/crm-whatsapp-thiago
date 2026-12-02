'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bot, BotOff, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';

export function AiToggle() {
  const { accountId, canEditSettings } = useAuth();
  const router = useRouter();
  const [state, setState] = useState<{
    configured: boolean;
    enabled: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    async function read() {
      try {
        const response = await fetch('/api/ai/status', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled) setState(data);
      } catch {
        /* Preserve the last known status on a temporary network failure. */
      }
    }
    if (accountId) void read();
    const focus = () => {
      if (accountId) void read();
    };
    window.addEventListener('focus', focus);
    const timer = window.setInterval(focus, 30000);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', focus);
      window.clearInterval(timer);
    };
  }, [accountId]);

  async function toggle() {
    if (!state || busy || !canEditSettings) return;
    if (!state.configured) {
      router.push('/agents');
      return;
    }
    setBusy(true);
    try {
      const response = await fetch('/api/ai/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !state.enabled }),
      });
      const data = await response.json();
      if (!response.ok)
        throw Error(data.error || 'Não foi possível alterar o estado da IA.');
      setState(data);
      window.dispatchEvent(new CustomEvent('crm-ai-control-updated'));
      toast.success(
        data.enabled
          ? 'IA liberada na conta, conforme a configuração de cada agente.'
          : 'IA pausada na conta. Respostas automáticas e ações de IA pausadas.'
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao alterar a IA.'
      );
    } finally {
      setBusy(false);
    }
  }
  const label = !state
    ? 'Carregando estado da IA'
    : !state.configured
      ? 'Configurar IA'
      : state.enabled
        ? 'Desligar IA da conta'
        : 'Ligar IA da conta';
  return (
    <button
      type="button"
      title={
        canEditSettings
          ? label
          : `${state?.enabled ? 'IA liberada' : 'IA pausada'} · somente administradores podem alterar`
      }
      aria-label={label}
      aria-pressed={Boolean(state?.enabled)}
      disabled={!state || busy || !canEditSettings}
      onClick={() => void toggle()}
      className={cn(
        'focus-visible:outline-ring relative inline-flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50',
        state?.enabled
          ? 'bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400'
          : 'text-muted-foreground hover:bg-muted'
      )}
    >
      {busy ? (
        <Loader2 className="size-5 animate-spin" />
      ) : state?.enabled ? (
        <Bot className="size-5" />
      ) : (
        <BotOff className="size-5" />
      )}
      {state?.enabled && !busy ? (
        <span
          aria-hidden="true"
          className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-emerald-500"
        />
      ) : null}
    </button>
  );
}
