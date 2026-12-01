'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';

type Account = {
  id: string;
  name: string;
  currency: string;
  manager: boolean;
  loginCustomerId: string | null;
};
type ConnectionStatus = {
  configured: boolean;
  connected: boolean;
  selectedCustomerId: string | null;
  accounts: Account[];
  accountError: string | null;
  integrations: {
    id: string;
    external_account_id: string;
    last_sync_at: string | null;
    last_error: string | null;
  }[];
};

export function GoogleAdsConnectionPanel({
  onChanged,
}: {
  onChanged?: () => void;
}) {
  const { canEditSettings, accountId } = useAuth();
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [choice, setChoice] = useState('');
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/google-ads/connection', {
        cache: 'no-store',
      });
      const body = (await response.json()) as ConnectionStatus & {
        error?: string;
      };
      if (!response.ok)
        throw new Error(
          body.error || 'Não foi possível carregar o Google Ads.'
        );
      setStatus(body);
      setChoice(
        body.selectedCustomerId ||
          body.accounts.find((account) => !account.manager)?.id ||
          ''
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Falha ao verificar a conexão.'
      );
    }
  }, []);

  useEffect(() => {
    if (accountId) void load();
  }, [accountId, load]);
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get(
      'connection'
    );
    if (result === 'error')
      setError(
        'A autorização do Google Ads não foi concluída. Tente novamente.'
      );
    if (result === 'not_configured')
      setError(
        'Configure o cliente OAuth do Google no servidor antes de conectar.'
      );
  }, []);

  async function act(action: 'select' | 'sync' | 'disconnect') {
    setBusy(true);
    try {
      const response = await fetch('/api/google-ads/connection', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, customerId: choice, days }),
      });
      const body = (await response.json()) as { error?: string; rows?: number };
      if (!response.ok)
        throw new Error(body.error || 'Operação não concluída.');
      if (action === 'select') {
        const syncResponse = await fetch('/api/google-ads/connection', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'sync', days }),
        });
        const syncBody = (await syncResponse.json()) as {
          error?: string;
          rows?: number;
        };
        if (!syncResponse.ok) {
          await load();
          onChanged?.();
          throw new Error(
            `Conta selecionada, mas a primeira sincronização falhou: ${syncBody.error || 'tente sincronizar novamente.'}`
          );
        }
        toast.success(
          `Conta selecionada. ${syncBody.rows ?? 0} linhas de métricas sincronizadas.`
        );
        await load();
        onChanged?.();
        return;
      }
      toast.success(
        action === 'sync'
          ? `${body.rows ?? 0} linhas de métricas sincronizadas.`
          : 'Conta Google Ads desconectada.'
      );
      await load();
      onChanged?.();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Falha na conexão.');
    } finally {
      setBusy(false);
    }
  }

  const selected = status?.integrations.find(
    (item) => item.external_account_id === status.selectedCustomerId
  );
  return (
    <section
      className="bg-card space-y-4 rounded-xl border p-4 sm:p-5"
      aria-label="Conexão Google Ads"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Conexão Google Ads</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Autorize sua conta Google, escolha o cliente de anúncios e
            sincronize as métricas oficiais.
          </p>
        </div>
        {canEditSettings && (
          <a
            href="/api/google-ads/connect"
            className="hover:bg-muted inline-flex min-h-9 items-center rounded-lg border px-4 text-sm font-medium"
          >
            {status?.connected ? 'Reconectar Google' : 'Conectar Google Ads'}
          </a>
        )}
      </div>
      {!status && !error && (
        <p className="text-muted-foreground text-sm">Verificando conexão…</p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {status && !status.configured && (
        <p className="text-sm text-amber-600">
          O cliente OAuth do Google ainda não está configurado no servidor.
        </p>
      )}
      {status?.accountError && (
        <p role="alert" className="text-sm text-amber-600">
          {status.accountError}
        </p>
      )}
      {status?.connected && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="space-y-1 text-sm">
              <span className="font-medium">Conta de anúncios</span>
              <select
                className="bg-background w-full rounded-lg border p-2.5"
                value={choice}
                onChange={(event) => setChoice(event.target.value)}
                disabled={!canEditSettings || busy}
              >
                {!choice && <option value="">Selecione uma conta</option>}
                {status.accounts
                  .filter((item) => !item.manager)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {item.id} · {item.currency}
                    </option>
                  ))}
              </select>
            </label>
            {canEditSettings && (
              <Button
                disabled={
                  !choice || busy || choice === status.selectedCustomerId
                }
                onClick={() => void act('select')}
              >
                Usar esta conta
              </Button>
            )}
          </div>
          {!status.accounts.some((item) => !item.manager) &&
            !status.accountError && (
              <p className="text-muted-foreground text-sm">
                Nenhuma conta anunciante foi encontrada neste login Google.
              </p>
            )}
          {status.selectedCustomerId && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-sm">
                <span>Período para sincronizar</span>
                <select
                  className="bg-background block rounded-lg border p-2"
                  value={days}
                  onChange={(event) => setDays(Number(event.target.value))}
                >
                  <option value={7}>7 dias</option>
                  <option value={30}>30 dias</option>
                  <option value={90}>90 dias</option>
                </select>
              </label>
              {canEditSettings && (
                <Button onClick={() => void act('sync')} disabled={busy}>
                  {busy ? 'Sincronizando…' : 'Sincronizar métricas'}
                </Button>
              )}
              <span className="text-muted-foreground text-xs">
                Última sincronização:{' '}
                {selected?.last_sync_at
                  ? new Date(selected.last_sync_at).toLocaleString('pt-BR')
                  : 'ainda não realizada'}
              </span>
            </div>
          )}
          {selected?.last_error && (
            <p role="alert" className="text-sm text-amber-600">
              Última falha: {selected.last_error}
            </p>
          )}
          {canEditSettings && (
            <button
              type="button"
              className="text-muted-foreground hover:text-destructive text-xs underline"
              disabled={busy}
              onClick={() => void act('disconnect')}
            >
              Desconectar Google Ads
            </button>
          )}
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Para contas reais, o projeto Google Cloud precisa da API do Google Ads
        habilitada e acesso Explorer ou superior. A autorização não dá ao CRM
        funções de editar campanhas.
      </p>
      <Link
        href="/google-ads"
        className="text-primary inline-block text-sm underline"
      >
        Abrir painel de métricas
      </Link>
    </section>
  );
}
