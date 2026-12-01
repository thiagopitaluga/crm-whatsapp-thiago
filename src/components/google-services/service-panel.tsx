'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';

type Service = 'analytics' | 'business_profile';
type Status = {
  configured: boolean;
  connected: boolean;
  selectedResource: string | null;
  selectedLabel: string | null;
  resources: { id: string; label: string }[];
  resourceError: string | null;
};
type Report = {
  selected: boolean;
  resource?: string;
  metrics: { label: string; value: number }[];
  columns: string[];
  rows: { name: string; values: number[] }[];
};

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export function GoogleServicePanel({ service }: { service: Service }) {
  const { accountId, canEditSettings } = useAuth();
  const analytics = service === 'analytics';
  const title = analytics
    ? 'Google Analytics 4'
    : 'Perfil da Empresa no Google';
  const label = analytics ? 'propriedade GA4' : 'unidade';
  const [status, setStatus] = useState<Status | null>(null);
  const [choice, setChoice] = useState('');
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reportError, setReportError] = useState('');

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/google-services/connection?service=${service}`,
        {
          cache: 'no-store',
        }
      );
      const body = (await response.json()) as Status & { error?: string };
      if (!response.ok)
        throw new Error(body.error || 'Falha ao carregar a conexão.');
      setStatus(body);
      setChoice(body.selectedResource || body.resources[0]?.id || '');
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Falha ao carregar a conexão.'
      );
    }
  }, [service]);

  const loadReport = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/google-services/overview?service=${service}&days=${days}`,
        { cache: 'no-store' }
      );
      const body = (await response.json()) as Report & { error?: string };
      if (!response.ok)
        throw new Error(body.error || 'Falha ao carregar métricas.');
      setReport(body);
      setReportError('');
    } catch (cause) {
      setReportError(
        cause instanceof Error ? cause.message : 'Falha ao carregar métricas.'
      );
    }
  }, [service, days]);

  useEffect(() => {
    if (accountId) void loadStatus();
  }, [accountId, loadStatus]);
  useEffect(() => {
    if (accountId) void loadReport();
  }, [accountId, loadReport]);
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get(
      'google_service'
    );
    if (result === 'error')
      setError('A autorização do Google não foi concluída. Tente novamente.');
    if (result === 'not_configured')
      setError('O cliente OAuth do Google não está configurado no servidor.');
    if (result === 'connected') setError('');
  }, []);

  async function act(action: 'select' | 'disconnect') {
    setBusy(true);
    try {
      const response = await fetch('/api/google-services/connection', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ service, action, resource: choice }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(body.error || 'Operação não concluída.');
      toast.success(
        action === 'select'
          ? `${title}: ${label} selecionada.`
          : `${title} desconectado.`
      );
      await loadStatus();
      await loadReport();
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : 'Falha na integração.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-5">
      <div className="bg-card space-y-4 rounded-xl border p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{title}</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              {analytics
                ? 'Escolha uma propriedade para acompanhar tráfego, engajamento e eventos principais.'
                : 'Escolha uma unidade para acompanhar visualizações, contatos e ações no perfil.'}
            </p>
          </div>
          {canEditSettings && (
            <a
              href={`/api/google-services/connect?service=${service}`}
              className="hover:bg-muted inline-flex min-h-10 items-center rounded-lg border px-4 text-sm font-medium"
            >
              {status?.connected ? 'Reconectar Google' : `Conectar ${title}`}
            </a>
          )}
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {status && !status.configured && (
          <p className="text-sm text-amber-600">
            OAuth do Google ainda não configurado.
          </p>
        )}
        {status?.resourceError && (
          <p role="alert" className="text-sm text-amber-600">
            {status.resourceError}
          </p>
        )}
        {status?.connected && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-60 flex-1 space-y-1 text-sm">
                <span className="font-medium">Escolher {label}</span>
                <select
                  className="bg-background w-full rounded-lg border p-2.5"
                  value={choice}
                  onChange={(event) => setChoice(event.target.value)}
                  disabled={!canEditSettings || busy}
                >
                  {!choice && <option value="">Selecione</option>}
                  {status.resources.map((resource) => (
                    <option key={resource.id} value={resource.id}>
                      {resource.label} · {resource.id}
                    </option>
                  ))}
                  {status.selectedResource &&
                    !status.resources.some(
                      (resource) => resource.id === status.selectedResource
                    ) && (
                      <option value={status.selectedResource}>
                        {status.selectedLabel || status.selectedResource}
                      </option>
                    )}
                </select>
              </label>
              {canEditSettings && (
                <Button
                  onClick={() => void act('select')}
                  disabled={
                    !choice || busy || choice === status.selectedResource
                  }
                >
                  Usar esta {label}
                </Button>
              )}
            </div>
            {!status.resources.length && !status.resourceError && (
              <p className="text-muted-foreground text-sm">
                Nenhuma {label} disponível para este login Google.
              </p>
            )}
            {canEditSettings && (
              <button
                type="button"
                className="text-muted-foreground hover:text-destructive text-xs underline"
                disabled={busy}
                onClick={() => void act('disconnect')}
              >
                Desconectar {title}
              </button>
            )}
          </div>
        )}
        {!analytics && (
          <p className="text-muted-foreground text-xs">
            O Google exige aprovação do projeto Cloud para as APIs do Perfil da
            Empresa. O acesso OAuth permite gerenciar perfis; o Organizap usa
            apenas leitura nesta integração.
          </p>
        )}
      </div>
      {status?.selectedResource && (
        <div className="bg-card space-y-4 rounded-xl border p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold">Desempenho</h3>
              <p className="text-muted-foreground text-sm">
                {status.selectedLabel}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                className="bg-background rounded-lg border p-2 text-sm"
                aria-label="Período"
                value={days}
                onChange={(event) => setDays(Number(event.target.value))}
              >
                <option value={7}>7 dias</option>
                <option value={30}>30 dias</option>
                <option value={90}>90 dias</option>
              </select>
              <Button
                variant="outline"
                size="icon"
                aria-label="Atualizar métricas"
                onClick={() => void loadReport()}
              >
                <RefreshCw className="size-4" />
              </Button>
            </div>
          </div>
          {reportError && (
            <p role="alert" className="text-destructive text-sm">
              {reportError}
            </p>
          )}
          {report?.selected && (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {report.metrics.map((metric) => (
                  <div
                    key={metric.label}
                    className="bg-muted/40 rounded-lg border p-3"
                  >
                    <p className="text-muted-foreground text-sm">
                      {metric.label}
                    </p>
                    <p className="mt-1 text-2xl font-semibold">
                      {number.format(metric.value)}
                    </p>
                  </div>
                ))}
              </div>
              {!!report.rows.length && (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full min-w-96 text-sm">
                    <thead className="bg-muted/40">
                      <tr>
                        <th className="p-3 text-left">Origem / mídia</th>
                        {report.columns.map((column) => (
                          <th key={column} className="p-3 text-right">
                            {column}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {report.rows.map((row) => (
                        <tr key={row.name} className="border-t">
                          <td className="p-3">{row.name}</td>
                          {row.values.map((value, index) => (
                            <td key={index} className="p-3 text-right">
                              {number.format(value)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
