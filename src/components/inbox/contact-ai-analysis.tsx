'use client';
import { useCallback, useEffect, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import type { StoredConversationAnalysis } from '@/lib/ai/conversation-analysis-result';

type Analysis = StoredConversationAnalysis;
const temperatures = { cold: 'Frio', warm: 'Morno', hot: 'Quente' };
const qualities = {
  low: 'Baixa',
  medium: 'Moderada',
  high: 'Alta',
  insufficient: 'Dados insuficientes',
};

export function ContactAiAnalysis({
  conversationId,
  externalRefresh,
  onUpdated,
}: {
  conversationId: string;
  externalRefresh: number;
  onUpdated: () => void;
}) {
  const { canSendMessages } = useAuth();
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const endpoint = `/api/ai/conversations/${encodeURIComponent(conversationId)}/analysis`;
  const effectiveTemperature = analysis?.corrected_temperature ?? analysis?.temperature;
  const effectiveScore = analysis?.corrected_score ?? analysis?.score;
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal });
        const payload = await response.json();
        if (signal.aborted) return;
        if (!response.ok)
          throw Error(payload.error || 'Não foi possível carregar a análise.');
        setAnalysis(payload.analysis ?? null);
        setEnabled(payload.enabled === true);
        setError('');
      } catch (error) {
        if (!signal.aborted)
          setError(
            error instanceof Error
              ? error.message
              : 'Falha ao carregar análise.'
          );
      }
    },
    [endpoint]
  );
  useEffect(() => {
    setAnalysis(null);
    setEnabled(false);
    setError('');
    setBusy(false);
    const controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => {
      if (!document.hidden) void load(controller.signal);
    }, 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [load, externalRefresh]);
  async function analyze() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(endpoint, { method: 'POST' });
      const payload = await response.json();
      if (!response.ok)
        throw Error(payload.error || 'Não foi possível analisar.');
      setAnalysis(payload.analysis);
      onUpdated();
      toast.success('Conversa analisada. Temperatura e resumo atualizados.');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Falha na análise.');
    } finally {
      setBusy(false);
    }
  }
  if (!enabled && !analysis && !error) return null;
  return (
    <section
      className="border-primary/20 bg-primary/5 space-y-3 rounded-xl border p-3"
      aria-label="Análise da conversa por IA"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-xs font-semibold">
          <Sparkles className="text-primary h-3.5 w-3.5" />
          Análise da conversa
        </h4>
        {enabled && canSendMessages && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            onClick={() => void analyze()}
            disabled={busy}
          >
            {busy ? (
              <Loader2 className="mr-1 h-3 w-3 animate-spin" />
            ) : (
              <Sparkles className="mr-1 h-3 w-3" />
            )}
            {busy ? 'Analisando…' : 'Analisar agora'}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      {analysis ? (
        <>
          <div className="flex flex-wrap gap-2 text-[11px]">
            <span className="bg-background rounded-full border px-2 py-1">
              Temperatura:{' '}
              {effectiveTemperature
                ? temperatures[effectiveTemperature]
                : 'Não avaliada'}
              {effectiveScore != null && ` · ${effectiveScore}`}
            </span>
            <span className="bg-background rounded-full border px-2 py-1">
              Qualidade: {qualities[analysis.quality]}
            </span>
          </div>
          <p className="text-xs leading-relaxed break-words whitespace-pre-wrap">
            {analysis.summary}
          </p>
          <div className="border-primary/10 space-y-1 border-t pt-2 text-xs">
            <p className="text-muted-foreground">{analysis.reasoning}</p>
            {analysis.next_step && (
              <p className="pt-1">
                <span className="font-medium">Próximo passo: </span>
                {analysis.next_step}
              </p>
            )}
          </div>
          <p className="text-muted-foreground text-[10px]">
            Analisado em {new Date(analysis.analyzed_at).toLocaleString()} ·
            Histórico recente e resumo anterior
          </p>
        </>
      ) : (
        <p className="text-muted-foreground text-xs leading-relaxed">
          A IA avalia as novas mensagens automaticamente. Use “Analisar agora”
          para avaliar o histórico existente.
        </p>
      )}
    </section>
  );
}
