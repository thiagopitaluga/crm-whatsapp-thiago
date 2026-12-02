'use client';
import { useEffect, useState } from 'react';
import {
  Flame,
  Snowflake,
  Thermometer,
  Sparkles,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import {
  temperatureFromScore,
  type LeadTemperaturePreview,
  type StoredConversationAnalysis,
} from '@/lib/ai/conversation-analysis-result';

const labels = { cold: 'Frio', warm: 'Morno', hot: 'Quente' };
const styles = {
  cold: 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400',
  warm: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  hot: 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400',
};
const icons = { cold: Snowflake, warm: Thermometer, hot: Flame };

export function LeadTemperature({
  preview,
  contactName,
}: {
  preview: LeadTemperaturePreview;
  contactName: string;
}) {
  const { canSendMessages } = useAuth();
  const [open, setOpen] = useState(false);
  const [analysis, setAnalysis] = useState<StoredConversationAnalysis | null>(
    null
  );
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draftScore, setDraftScore] = useState(50);
  const [reason, setReason] = useState('');
  const temperature =
    open && analysis
      ? (analysis.corrected_temperature ?? analysis.temperature)
      : preview.temperature;
  const score =
    open && analysis
      ? (analysis.corrected_score ?? analysis.score)
      : preview.score;
  const Icon = temperature ? icons[temperature] : Sparkles;
  const endpoint = `/api/ai/conversations/${encodeURIComponent(preview.conversation_id)}/analysis`;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    void fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok)
          throw Error(
            payload.error || 'Não foi possível carregar a avaliação.'
          );
        if (!controller.signal.aborted) {
          setAnalysis(payload.analysis ?? null);
          setDraftScore(
            payload.analysis?.corrected_score ?? payload.analysis?.score ?? 50
          );
          setReason('');
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, endpoint]);

  async function update(action: 'analyze' | 'correct' | 'reset') {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(endpoint, {
        method: action === 'analyze' ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        ...(action === 'analyze'
          ? {}
          : {
              body: JSON.stringify({
                analyzed_at: analysis?.analyzed_at,
                reset: action === 'reset',
                temperature: temperatureFromScore(draftScore),
                score: draftScore,
                reason,
              }),
            }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw Error(payload.error || 'Não foi possível atualizar a avaliação.');
      setAnalysis(payload.analysis);
      setDraftScore(
        payload.analysis.corrected_score ?? payload.analysis.score ?? 50
      );
      setReason('');
      window.dispatchEvent(new Event('crm-ai-analysis-updated'));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Falha na avaliação.');
    } finally {
      setBusy(false);
    }
  }
  if (!preview.enabled) return null;
  return (
    <div
      className="mt-2"
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Ver análise de ${contactName}: ${temperature ? labels[temperature] : 'ainda não avaliado'}${score !== null ? `, ${score} de 100` : ''}`}
        className={`focus-visible:outline-primary inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 ${temperature ? styles[temperature] : 'border-primary/25 bg-primary/5 text-primary'}`}
      >
        <Icon className="size-3 shrink-0" />
        {temperature ? labels[temperature] : 'Avaliar lead'}
        {score !== null && (
          <>
            <span aria-hidden>·</span>
            {score}
          </>
        )}
      </button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Icon
                className={`size-5 ${temperature === 'hot' ? 'text-red-500' : temperature === 'warm' ? 'text-amber-500' : 'text-sky-500'}`}
              />
              Interesse comercial{temperature ? `: ${labels[temperature]}` : ''}
            </DialogTitle>
            <DialogDescription>{contactName}</DialogDescription>
          </DialogHeader>
          {loading ? (
            <p
              role="status"
              className="text-muted-foreground flex items-center gap-2 py-6 text-sm"
            >
              <Loader2 className="size-4 animate-spin" />
              Carregando análise…
            </p>
          ) : (
            <div className="space-y-4">
              {analysis ? (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className={`rounded-full border px-3 py-1 text-sm font-semibold ${temperature ? styles[temperature] : 'text-muted-foreground'}`}
                    >
                      {score !== null
                        ? `${score} / 100`
                        : 'Dados insuficientes'}
                    </span>
                    <span className="text-muted-foreground text-[11px]">
                      {analysis.corrected_temperature
                        ? 'Corrigido pela equipe'
                        : 'Avaliado pela IA'}
                    </span>
                  </div>
                  {score !== null && (
                    <div>
                      <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                        <div
                          className={`h-full rounded-full ${temperature === 'hot' ? 'bg-red-500' : temperature === 'warm' ? 'bg-amber-500' : 'bg-sky-500'}`}
                          style={{ width: `${score}%` }}
                        />
                      </div>
                      <p className="text-muted-foreground mt-1.5 text-[10px]">
                        0–34 Frio · 35–69 Morno · 70–100 Quente
                      </p>
                    </div>
                  )}
                  <p className="text-muted-foreground text-sm leading-relaxed">
                    {analysis.correction_reason || analysis.reasoning}
                  </p>
                  <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                    {analysis.summary}
                  </p>
                  {analysis.signals?.length > 0 && (
                    <div className="space-y-2 border-t pt-3">
                      <h4 className="text-xs font-semibold">
                        Sinais na conversa
                      </h4>
                      {analysis.signals.map((signal, index) => (
                        <blockquote
                          key={index}
                          className="border-primary/30 text-muted-foreground border-l-2 pl-3 text-xs leading-relaxed italic"
                        >
                          “{signal}”
                        </blockquote>
                      ))}
                    </div>
                  )}
                  {analysis.next_step && (
                    <div className="border-t pt-3 text-xs leading-relaxed">
                      <span className="font-semibold">Próximo passo: </span>
                      {analysis.next_step}
                    </div>
                  )}
                  <p className="text-muted-foreground text-[10px]">
                    Análise de{' '}
                    {new Date(analysis.analyzed_at).toLocaleString('pt-BR')} ·
                    Estimativa de interesse comercial, sem garantia de compra.
                  </p>
                  {canSendMessages && (
                    <div className="space-y-3 border-t pt-4">
                      <h4 className="text-xs font-semibold">
                        Corrigir avaliação
                      </h4>
                      <div className="flex gap-2">
                        {(['cold', 'warm', 'hot'] as const).map((value) => (
                          <button
                            key={value}
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setDraftScore(
                                value === 'cold'
                                  ? Math.min(draftScore, 34)
                                  : value === 'warm'
                                    ? Math.min(69, Math.max(35, draftScore))
                                    : Math.max(70, draftScore)
                              )
                            }
                            className={`rounded-full border px-3 py-1 text-xs ${temperatureFromScore(draftScore) === value ? styles[value] : 'text-muted-foreground hover:bg-muted'}`}
                          >
                            {labels[value]}
                          </button>
                        ))}
                      </div>
                      <label className="flex items-center justify-between gap-3 text-xs">
                        Pontuação (0 a 100)
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step={1}
                          value={draftScore}
                          disabled={busy}
                          onChange={(event) =>
                            setDraftScore(Number(event.target.value))
                          }
                          className="bg-background h-9 w-20 rounded-lg border px-2 text-sm"
                        />
                      </label>
                      <textarea
                        aria-label="Motivo da correção"
                        placeholder="Por que esta temperatura está mais correta?"
                        value={reason}
                        maxLength={2000}
                        disabled={busy}
                        onChange={(event) => setReason(event.target.value)}
                        className="bg-background min-h-20 w-full rounded-lg border p-3 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          disabled={
                            busy ||
                            !reason.trim() ||
                            !Number.isInteger(draftScore) ||
                            draftScore < 0 ||
                            draftScore > 100
                          }
                          onClick={() => void update('correct')}
                        >
                          Salvar correção
                        </Button>
                        {analysis.corrected_temperature && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void update('reset')}
                          >
                            Usar avaliação da IA
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground py-2 text-sm leading-relaxed">
                  Este lead ainda não tem uma avaliação completa. Analise o
                  histórico para calcular a pontuação e mostrar os motivos.
                </p>
              )}
              {error && (
                <p role="alert" className="text-destructive text-xs">
                  {error}
                </p>
              )}
              {canSendMessages && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void update('analyze')}
                >
                  {busy ? (
                    <Loader2 className="mr-2 size-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="mr-2 size-3.5" />
                  )}
                  {analysis ? 'Reavaliar conversa' : 'Analisar agora'}
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
