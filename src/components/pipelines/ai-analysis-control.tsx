'use client';
import { useEffect, useRef, useState } from 'react';
import {
  BrainCircuit,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  pipelineAnalysisPercentage,
  type PipelineAnalysisProgress,
} from '@/lib/ai/pipeline-analysis-progress';

export function PipelineAiAnalysisControl({
  pipelineId,
  canEdit,
  onUpdated,
}: {
  pipelineId: string;
  canEdit: boolean;
  onUpdated: () => void | Promise<void>;
}) {
  const [data, setData] = useState<PipelineAnalysisProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const callback = useRef(onUpdated),
    previousAnalyzed = useRef<number | null>(null);
  useEffect(() => {
    callback.current = onUpdated;
  }, [onUpdated]);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      if (document.hidden) return;
      try {
        const response = await fetch(
          `/api/pipelines/${pipelineId}/ai-analysis`,
          { cache: 'no-store', signal: controller.signal }
        );
        const payload = await response.json();
        if (!response.ok)
          throw Error(
            payload.error || 'Não foi possível carregar a análise dos cards.'
          );
        if (controller.signal.aborted) return;
        setData(payload);
        setError('');
        if (
          previousAnalyzed.current !== null &&
          payload.analyzed !== previousAnalyzed.current
        )
          void callback.current();
        previousAnalyzed.current = payload.analyzed;
      } catch (error) {
        if (!controller.signal.aborted)
          setError(
            error instanceof Error
              ? error.message
              : 'Falha ao carregar progresso.'
          );
      }
    }
    void read();
    const timer = window.setInterval(() => void read(), 5000);
    window.addEventListener('crm-ai-control-updated', read);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('crm-ai-control-updated', read);
    };
  }, [pipelineId, refresh]);
  async function change(enabled: boolean) {
    if (busy || !canEdit) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/pipelines/${pipelineId}/ai-analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw Error(payload.error || 'Não foi possível alterar a análise.');
      setRefresh((v) => v + 1);
      toast.success(
        enabled
          ? 'Análise automática ativada para todos os cards deste funil.'
          : 'Análise pausada. A avaliação que já começou poderá ser concluída.'
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao alterar a análise.'
      );
    } finally {
      setBusy(false);
    }
  }
  const percent = data ? pipelineAnalysisPercentage(data) : 0;
  const active = Boolean(data?.enabled && !data.global_paused);
  const remaining = (data?.pending ?? 0) + (data?.processing ?? 0);
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="Análise de IA dos cards"
            className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border px-2.5 text-sm transition-colors ${active ? 'border-primary/30 bg-primary/10 text-primary' : 'border-border bg-card text-foreground hover:bg-muted'}`}
          />
        }
      >
        {active && remaining > 0 ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          <BrainCircuit className="size-4" />
        )}
        <span>Análise IA{data && data.total > 0 ? ` · ${percent}%` : ''}</span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-[min(360px,calc(100vw-24px))] space-y-4 p-4"
      >
        <div>
          <h3 className="font-semibold">Análise de todos os cards</h3>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
            Temperatura, pontuação e resumo das conversas de todo o funil,
            incluindo cards fora dos filtros. A análise usa a chave de IA da
            conta.
          </p>
        </div>
        {error ? (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        ) : !data ? (
          <p className="text-muted-foreground text-sm">Carregando progresso…</p>
        ) : (
          <>
            <div className="flex items-center justify-between text-sm">
              <strong>
                {data.global_paused
                  ? 'IA pausada na conta'
                  : !data.enabled
                    ? 'Análise pausada'
                    : remaining > 0
                      ? 'Analisando em segundo plano'
                      : data.total
                        ? 'Verificação concluída'
                        : 'Aguardando cards'}
              </strong>
              <span className="tabular-nums">{percent}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Progresso da análise dos cards"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="bg-muted h-2 overflow-hidden rounded-full"
            >
              <div
                className="bg-primary h-full rounded-full transition-all duration-500"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="text-muted-foreground text-xs">
              {data.total - remaining} de {data.total} cards verificados
              {data.total ? ` · faltam ${100 - percent}%` : ''}
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              {[
                ['Analisados', data.analyzed],
                ['Na fila', data.pending],
                ['Sem análise disponível', data.skipped],
                ['Falhas', data.failed],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border p-2">
                  <p className="text-muted-foreground">{label}</p>
                  <strong className="mt-1 block text-base tabular-nums">
                    {value}
                  </strong>
                </div>
              ))}
            </div>
            {data.skipped > 0 ? (
              <p className="text-muted-foreground text-xs">
                Cards sem histórico de texto ou canal conectado ficam
                sinalizados separadamente.
              </p>
            ) : null}
            {data.global_paused ? (
              <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-2 text-xs">
                Ligue a IA da conta no botão ao lado do tema para continuar.
              </p>
            ) : null}
            {data.enabled && remaining === 0 && data.total > 0 ? (
              <p className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="size-4 shrink-0" /> Novos cards e
                mensagens serão verificados automaticamente.
              </p>
            ) : null}
          </>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy || !canEdit || !data}
            onClick={() => void change(!data?.enabled)}
            className="bg-primary text-primary-foreground inline-flex min-h-9 flex-1 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" />
            ) : data?.enabled ? (
              <Pause className="size-4" />
            ) : (
              <Play className="size-4" />
            )}
            {data?.enabled
              ? 'Pausar análise'
              : data?.total
                ? 'Retomar análise'
                : 'Ativar análise'}
          </button>
          {data && data.failed + data.skipped > 0 ? (
            <button
              type="button"
              title="Tentar novamente os cards pendentes de análise"
              aria-label="Tentar novamente os cards pendentes de análise"
              disabled={busy || !canEdit}
              onClick={() => void change(true)}
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border disabled:opacity-50"
            >
              <RefreshCw className="size-4" />
            </button>
          ) : null}
        </div>
        {!canEdit ? (
          <p className="text-muted-foreground text-xs">
            Somente administradores podem ativar ou pausar.
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
