'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  GraduationCap,
  Loader2,
  CheckCheck,
  Sparkles,
  MessageSquareText,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  TRAINING_FIELDS,
  trainingSettings,
  type TrainingSettings,
  type TrainingField,
} from '@/lib/ai/autotraining-settings';
import { toast } from 'sonner';

type Job = {
  id: string;
  status: string;
  total: number;
  processed: number;
  skipped: number;
  error: string | null;
  draft: { settings: TrainingSettings; warnings: string[] } | null;
};
type Channel = { key: string; label: string; connected: boolean };
const control =
  'bg-background border-border w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-primary/30';

export function AiAutotraining({
  agentId,
  agentName,
  disabled,
  onApplied,
}: {
  agentId: string;
  agentName: string;
  disabled: boolean;
  onApplied: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channel, setChannel] = useState('');
  const [limit, setLimit] = useState(1000);
  const [job, setJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState<TrainingSettings>({});
  const [selected, setSelected] = useState<TrainingField[]>([]);
  const active = job?.status === 'queued' || job?.status === 'running';
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const response = await fetch(
        `/api/ai/autotraining?agent_id=${encodeURIComponent(agentId)}`,
        { cache: 'no-store', signal }
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          data.error ?? 'Não foi possível carregar o treinamento.'
        );
      setJob(data.job);
      if (data.job?.status === 'ready') {
        const next = trainingSettings(data.job.draft?.settings);
        setDraft(next);
        setSelected(Object.keys(next) as TrainingField[]);
      }
    },
    [agentId]
  );
  useEffect(() => {
    if (!open || !agentId) return;
    const abort = new AbortController();
    setLoading(true);
    setLoadError('');
    setJob(null);
    setChannels([]);
    setChannel('');
    const load = async () => {
      try {
        await Promise.all([
          refresh(abort.signal),
          (async () => {
            const response = await fetch('/api/ai/agents/channels', {
              cache: 'no-store',
              signal: abort.signal,
            });
            const data = await response.json();
            if (!response.ok)
              throw new Error(
                data.error ?? 'Não foi possível carregar os WhatsApps.'
              );
            const next: Channel[] = data.channels ?? [];
            if (
              data.defaultQrConnected &&
              !next.some((c) => c.key === 'whatsapp_evolution')
            )
              next.push({
                key: 'whatsapp_evolution',
                label: 'WhatsApp principal',
                connected: true,
              });
            if (abort.signal.aborted) return;
            setChannels(next);
            setChannel(
              next.find((c) => c.connected)?.key ?? next[0]?.key ?? ''
            );
          })(),
        ]);
      } catch (error) {
        if (!abort.signal.aborted)
          setLoadError(
            error instanceof Error ? error.message : 'Falha ao carregar.'
          );
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => abort.abort();
  }, [open, agentId, refresh]);
  useEffect(() => {
    if (!open || !active) return;
    const abort = new AbortController();
    const timer = setInterval(
      () =>
        void refresh(abort.signal)
          .then(() => setLoadError(''))
          .catch(() => {
            if (!abort.signal.aborted)
              setLoadError(
                'Não foi possível atualizar o progresso. A análise continua no servidor.'
              );
          }),
      5000
    );
    return () => {
      clearInterval(timer);
      abort.abort();
    };
  }, [open, active, refresh]);

  async function run(action: 'start' | 'apply' | 'cancel') {
    setBusy(true);
    try {
      const response = await fetch('/api/ai/autotraining', {
        method: action === 'start' ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'start'
            ? { agent_id: agentId, channel_key: channel, limit }
            : {
                id: job?.id,
                action,
                settings: Object.fromEntries(
                  selected.map((key) => [key, draft[key]])
                ),
              }
        ),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error ?? 'Não foi possível concluir a ação.');
      await refresh();
      if (action === 'apply') {
        onApplied();
        toast.success('Configuração aplicada ao agente.');
      }
      if (action === 'start')
        toast.success(
          'Análise iniciada. Você pode fechar este painel e acompanhar depois.'
        );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível concluir.'
      );
    } finally {
      setBusy(false);
    }
  }
  const progress = job ? Math.floor((job.processed / job.total) * 100) : 0;
  return (
    <>
      <Button
        variant="outline"
        disabled={disabled || !agentId}
        onClick={() => setOpen(true)}
      >
        <GraduationCap className="size-4" />
        Autotraining
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
          <DialogHeader className="border-b px-5 py-5 pr-12">
            <DialogTitle className="flex items-center gap-2">
              <GraduationCap className="text-primary size-5" />
              Autotraining · {agentName}
            </DialogTitle>
            <DialogDescription>
              Transforme seu histórico de atendimento em uma configuração para a
              IA.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 space-y-5 overflow-y-auto p-5">
            <div className="bg-primary/5 border-primary/15 rounded-xl border p-4 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <MessageSquareText className="text-primary size-4" />
                Aprender com até 1.000 conversas
              </p>
              <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
                Usa as conversas mais recentes com textos do cliente e do
                atendente, já sincronizadas no CRM. Analisa até 24 mensagens
                recentes por conversa, dentro do limite de texto de cada lote.
                Gera persona, comportamento e regras para revisão antes de
                aplicar.
              </p>
            </div>
            {loadError && (
              <p role="alert" className="text-destructive text-sm">
                {loadError}
              </p>
            )}
            {loading ? (
              <p className="text-muted-foreground flex items-center gap-2 py-5 text-sm">
                <Loader2 className="size-4 animate-spin" />
                Carregando WhatsApps e treinamentos…
              </p>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
                  <label className="space-y-2 text-sm font-medium">
                    WhatsApp de origem
                    <select
                      className={control}
                      value={channel}
                      onChange={(e) => setChannel(e.target.value)}
                      disabled={active || busy}
                    >
                      {!channels.length && (
                        <option value="">Nenhum WhatsApp disponível</option>
                      )}
                      {channels.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                          {c.connected ? ' · conectado' : ' · histórico salvo'}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-2 text-sm font-medium">
                    Máximo de conversas
                    <input
                      className={control}
                      type="number"
                      min={1}
                      max={1000}
                      step={1}
                      value={limit}
                      onChange={(e) => setLimit(Number(e.target.value))}
                      disabled={active || busy}
                    />
                  </label>
                </div>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  Usa a chave e o modelo de IA cadastrados na conta, com consumo
                  cobrado pelo provedor. Não envia mensagens aos contatos. A
                  configuração atual só é alterada ao clicar em Aplicar.
                </p>
                {!active && (
                  <Button
                    onClick={() => void run('start')}
                    disabled={
                      busy ||
                      !channel ||
                      !Number.isInteger(limit) ||
                      limit < 1 ||
                      limit > 1000
                    }
                  >
                    {busy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Sparkles className="size-4" />
                    )}
                    {job ? 'Gerar nova análise' : 'Iniciar autotraining'}
                  </Button>
                )}
              </>
            )}
            {active && job && (
              <section
                className="space-y-3 rounded-xl border p-4"
                aria-live="polite"
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <Loader2 className="text-primary size-4 animate-spin" />
                    {progress === 100
                      ? 'Preparando a configuração…'
                      : 'Analisando o atendimento…'}
                  </p>
                  <span className="text-primary text-sm font-semibold">
                    {progress === 100 ? 99 : progress}%
                  </span>
                </div>
                <progress
                  aria-label="Progresso do autotraining"
                  className="accent-primary h-2 w-full"
                  value={progress === 100 ? 99 : progress}
                  max={100}
                />
                <p className="text-muted-foreground text-xs">
                  {job.processed} de {job.total} conversas processadas
                  {job.skipped ? ` · ${job.skipped} sem texto disponível` : ''}.
                  Você pode sair e voltar depois.
                </p>
                {job.error && (
                  <p className="text-muted-foreground text-xs">{job.error}</p>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void run('cancel')}
                  disabled={busy}
                >
                  Cancelar análise
                </Button>
              </section>
            )}
            {job?.status === 'failed' && (
              <p
                role="alert"
                className="text-destructive rounded-xl border p-4 text-sm"
              >
                {job.error}
              </p>
            )}
            {job?.status === 'applied' && (
              <p className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-4 text-sm text-emerald-600">
                <CheckCheck className="size-4" />
                Treinamento aplicado. Os campos estão disponíveis nas abas do
                agente.
              </p>
            )}
            {job?.status === 'ready' && (
              <section className="space-y-4 border-t pt-5">
                <div>
                  <h3 className="font-semibold">
                    Revise e escolha o que aplicar
                  </h3>
                  <p className="text-muted-foreground mt-1 text-xs">
                    {job.total - job.skipped} conversas analisadas. Os campos
                    marcados substituirão os valores atuais. Desmarque os que
                    deseja manter.
                  </p>
                </div>
                {!!job.draft?.warnings?.length && (
                  <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs">
                    <p className="mb-2 font-semibold">Pontos para confirmar</p>
                    <ul className="list-disc space-y-1 pl-4">
                      {job.draft.warnings.map((warning, i) => (
                        <li key={i}>{warning}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {TRAINING_FIELDS.filter(
                  ([key]) => draft[key] !== undefined
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="block space-y-2 rounded-xl border p-3"
                  >
                    <span className="flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        className="accent-primary"
                        checked={selected.includes(key)}
                        onChange={(e) =>
                          setSelected((current) =>
                            e.target.checked
                              ? [...current, key]
                              : current.filter((k) => k !== key)
                          )
                        }
                      />
                      {label}
                    </span>
                    {key === 'tone' ? (
                      <select
                        className={control}
                        value={draft[key]}
                        onChange={(e) =>
                          setDraft((current) => ({
                            ...current,
                            [key]: e.target.value,
                          }))
                        }
                      >
                        {['Formal', 'Consultivo', 'Casual', 'Direto'].map(
                          (tone) => (
                            <option key={tone}>{tone}</option>
                          )
                        )}
                      </select>
                    ) : (
                      <textarea
                        className={`${control} min-h-28 resize-y`}
                        aria-label={label}
                        maxLength={
                          key === 'persona'
                            ? 4000
                            : key === 'objective' || key === 'initialGreeting'
                              ? 2000
                              : 8000
                        }
                        value={draft[key]}
                        onChange={(e) =>
                          setDraft((current) => ({
                            ...current,
                            [key]: e.target.value,
                          }))
                        }
                      />
                    )}
                  </label>
                ))}
              </section>
            )}
          </div>
          <div className="bg-card flex flex-wrap justify-end gap-2 border-t px-5 py-4">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Fechar
            </Button>
            {job?.status === 'ready' && (
              <Button
                disabled={busy || !selected.length}
                onClick={() => void run('apply')}
              >
                {busy ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CheckCheck className="size-4" />
                )}
                Aplicar ao agente
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
