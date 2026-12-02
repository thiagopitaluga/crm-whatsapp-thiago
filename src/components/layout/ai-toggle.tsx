'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Bot,
  BotOff,
  Loader2,
  MessageSquareText,
  Sparkles,
  AlertCircle,
  ArrowRight,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

type State = {
  configured: boolean;
  enabled: boolean;
  chat_enabled: boolean;
  crm_enabled: boolean;
};
export function AiToggle() {
  const { accountId, canEditSettings } = useAuth();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<'chat' | 'crm' | null>(null);
  const changing = useRef(false),
    revision = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      if (changing.current || document.hidden) return;
      const version = revision.current;
      try {
        const response = await fetch('/api/ai/status', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = await response.json();
        if (
          !controller.signal.aborted &&
          !changing.current &&
          revision.current === version
        )
          setState(data);
      } catch {
        /* Keep the last known state during a temporary network failure. */
      }
    }
    if (accountId) void read();
    const focus = () => {
      if (accountId) void read();
    };
    window.addEventListener('focus', focus);
    const timer = window.setInterval(focus, 30000);
    return () => {
      controller.abort();
      window.removeEventListener('focus', focus);
      window.clearInterval(timer);
    };
  }, [accountId]);
  async function toggle(scope: 'chat' | 'crm') {
    if (!state?.configured || changing.current || !canEditSettings) return;
    const enabled = !state[scope === 'chat' ? 'chat_enabled' : 'crm_enabled'];
    changing.current = true;
    revision.current++;
    setBusy(scope);
    try {
      const response = await fetch('/api/ai/status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, enabled }),
      });
      const data = await response.json();
      if (!response.ok)
        throw Error(data.error || 'Não foi possível alterar o controle da IA.');
      setState(data);
      window.dispatchEvent(new CustomEvent('crm-ai-control-updated'));
      toast.success(
        `IA ${scope === 'chat' ? 'no chat' : 'no CRM'} ${enabled ? 'ativada' : 'pausada'}.`
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao alterar a IA.'
      );
    } finally {
      changing.current = false;
      setBusy(null);
    }
  }
  const any = Boolean(state?.chat_enabled || state?.crm_enabled);
  const both = Boolean(state?.chat_enabled && state?.crm_enabled);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            title={
              state?.configured === false
                ? 'IA não configurada'
                : 'Controlar IA no chat e no CRM'
            }
            aria-label={
              state?.configured === false
                ? 'IA não configurada. Abrir opções de configuração'
                : 'Controlar IA no chat e no CRM'
            }
            className={cn(
              'focus-visible:outline-ring relative inline-flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-2',
              both
                ? 'bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400'
                : any
                  ? 'bg-amber-500/10 text-amber-600 hover:bg-amber-500/20 dark:text-amber-400'
                  : 'text-muted-foreground hover:bg-muted'
            )}
          />
        }
      >
        {busy ? (
          <Loader2 className="size-5 animate-spin" />
        ) : any ? (
          <Bot className="size-5" />
        ) : (
          <BotOff className="size-5" />
        )}
        {any && !busy ? (
          <span
            aria-hidden="true"
            className={cn(
              'absolute top-1.5 right-1.5 size-1.5 rounded-full',
              both ? 'bg-emerald-500' : 'bg-amber-500'
            )}
          />
        ) : null}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(340px,calc(100vw-24px))] space-y-4 p-4"
      >
        <div>
          <h3 className="font-semibold">Controles da IA</h3>
          <p className="text-muted-foreground mt-1 text-xs">
            Ative cada área de forma independente.
          </p>
        </div>
        {!state ? (
          <p className="text-muted-foreground text-sm">
            Carregando estado da IA…
          </p>
        ) : !state.configured ? (
          <div className="space-y-3">
            <div
              role="status"
              className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3"
            >
              <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                <p className="text-sm font-semibold">
                  A IA ainda não está configurada
                </p>
              </div>
              <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
                Configure o provedor, o modelo e a chave de API para usar a IA
                no chat e no CRM.
              </p>
            </div>
            <Link
              href="/agents"
              onClick={() => setOpen(false)}
              className="bg-primary text-primary-foreground focus-visible:outline-ring hover:bg-primary/90 flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2"
            >
              {canEditSettings ? 'Configurar IA' : 'Ver configuração da IA'}
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
            {!canEditSettings && (
              <p className="text-muted-foreground text-xs">
                Peça a um administrador da conta para concluir a configuração.
              </p>
            )}
          </div>
        ) : (
          <>
            {(
              [
                {
                  scope: 'chat',
                  title: 'IA no chat',
                  description: 'Respostas e acompanhamentos automáticos.',
                  icon: MessageSquareText,
                },
                {
                  scope: 'crm',
                  title: 'IA no CRM',
                  description: 'Análise dos leads e ações internas do CRM.',
                  icon: Sparkles,
                },
              ] as const
            ).map(({ scope, title, description, icon: Icon }) => {
              const enabled =
                state[scope === 'chat' ? 'chat_enabled' : 'crm_enabled'];
              return (
                <div
                  key={scope}
                  className="flex items-center gap-3 rounded-xl border p-3"
                >
                  <span
                    className={cn(
                      'inline-flex size-9 shrink-0 items-center justify-center rounded-lg',
                      enabled
                        ? 'bg-primary/10 text-primary'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{title}</p>
                    <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
                      {description}
                    </p>
                    <span
                      className={cn(
                        'mt-1 block text-[11px]',
                        enabled
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-muted-foreground'
                      )}
                    >
                      {enabled ? 'Ativada' : 'Pausada'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={`${enabled ? 'Desativar' : 'Ativar'} ${title}`}
                    disabled={
                      !state.configured || !canEditSettings || Boolean(busy)
                    }
                    onClick={() => void toggle(scope)}
                    className={cn(
                      'focus-visible:outline-ring relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50',
                      enabled
                        ? 'border-primary bg-primary'
                        : 'border-border bg-muted'
                    )}
                  >
                    {busy === scope ? (
                      <Loader2 className="text-primary-foreground mx-auto size-3.5 animate-spin" />
                    ) : (
                      <span
                        className={cn(
                          'inline-block size-4 rounded-full bg-white shadow-sm transition-transform',
                          enabled ? 'translate-x-6' : 'translate-x-1'
                        )}
                      />
                    )}
                  </button>
                </div>
              );
            })}
            {!canEditSettings ? (
              <p className="text-muted-foreground text-xs">
                Somente administradores podem alterar estes controles.
              </p>
            ) : null}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
