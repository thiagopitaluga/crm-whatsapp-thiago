'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  BarChart3,
  Bot,
  Wallet,
  RefreshCw,
  ExternalLink,
  Info,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/dashboard/skeleton';
import { BarChart } from '@/components/tremor/bar-chart';
import { formatCompactNumber } from '@/lib/currency';
import { format, parseISO } from 'date-fns';

interface UsageResponse {
  cost_estimate: {
    amount: number | null;
    priced_calls: number;
    unpriced_calls: number;
    pricing_checked_at: string;
    sources: { name: string; url: string }[];
  };
  window_days: number;
  truncated: boolean;
  totals: {
    calls: number;
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  by_mode: {
    auto_reply: { calls: number; tokens: number };
    draft: { calls: number; tokens: number };
  };
  by_model: {
    model: string;
    provider: string;
    calls: number;
    tokens: number;
    estimated_cost_usd: number | null;
    unpriced_calls: number;
  }[];
  daily: { date: string; tokens: number; calls: number }[];
}

const WINDOWS = [1, 7, 30, 90] as const;
function money(value: number | null) {
  if (value === null) return 'Não calculado';
  if (value > 0 && value < 0.0001) return '< US$ 0,0001';
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(value);
}

/**
 * Token-spend dashboard for the account's BYO key. Admin-only (spend is
 * billing-class), mirroring the `ai_usage_log` SELECT policy and the
 * `GET /api/ai/usage` route. Renders nothing for non-admins.
 */
export function AiUsageCard() {
  const { accountId, accountRole, profileLoading } = useAuth();
  const canView = accountRole ? canEditSettings(accountRole) : false;

  const [days, setDays] = useState<number>(30);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<UsageResponse | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!canView || !accountId) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setData(null);
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    void (async () => {
      try {
        const res = await fetch(
          `/api/ai/usage?days=${days}&time_zone=${encodeURIComponent(timeZone)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        const json = await res.json().catch(() => null);
        if (!res.ok) throw Error('Não foi possível carregar o consumo de IA.');
        if (!controller.signal.aborted) setData(json as UsageResponse);
      } catch (error) {
        if (!controller.signal.aborted) {
          const message =
            error instanceof Error
              ? error.message
              : 'Falha ao carregar o consumo';
          setError(message);
          toast.error(message);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [canView, accountId, days, refresh]);

  if (profileLoading || !canView) return null;

  const chartData =
    data?.daily.map((d) => ({
      day: format(parseISO(d.date), 'dd/MM'),
      Tokens: d.tokens,
    })) ?? [];
  const hasSpend = (data?.totals.calls ?? 0) > 0;

  return (
    <div className="space-y-4">
      <Card className="border-primary/15 bg-primary/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Wallet className="text-primary size-4" /> Créditos na plataforma de
            IA
          </CardTitle>
          <CardDescription>
            O saldo real fica no provedor. A chave de atendimento cadastrada no
            CRM não sincroniza créditos neste painel.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          <span className="mr-auto text-sm font-medium">
            Saldo disponível: consultar no provedor
          </span>
          <a
            href="https://platform.openai.com/settings/organization/billing/overview"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:bg-muted bg-background inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium"
          >
            OpenAI <ExternalLink className="size-3.5" />
          </a>
          <a
            href="https://platform.claude.com/settings/billing"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:bg-muted bg-background inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium"
          >
            Claude <ExternalLink className="size-3.5" />
          </a>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 basis-56">
              <CardTitle className="flex items-center gap-2 text-base">
                <BarChart3 className="text-primary h-4 w-4" /> Consumo no
                Organizap
              </CardTitle>
              <CardDescription>
                Estimativa em dólares do uso registrado pelo CRM. O período
                considera o fuso horário do seu aparelho.
              </CardDescription>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                title="Atualizar consumo"
                aria-label="Atualizar consumo"
                disabled={loading}
                onClick={() => setRefresh((v) => v + 1)}
                className="hover:bg-muted inline-flex size-9 items-center justify-center rounded-lg border disabled:opacity-50"
              >
                <RefreshCw
                  className={`size-4 ${loading ? 'animate-spin' : ''}`}
                />
              </button>
              <Select
                value={String(days)}
                onValueChange={(v) => setDays(Number(v))}
              >
                <SelectTrigger className="w-32 flex-shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WINDOWS.map((w) => (
                    <SelectItem key={w} value={String(w)}>
                      {w === 1 ? 'Hoje' : `Últimos ${w} dias`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {error ? (
            <p role="alert" className="text-destructive text-sm">
              {error} Use o botão de atualizar para tentar novamente.
            </p>
          ) : loading || !data ? (
            <Skeleton className="h-[220px] w-full" />
          ) : !hasSpend ? (
            <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 py-10 text-center text-sm">
              <BarChart3 className="h-8 w-8 opacity-40" />
              <p>Nenhum uso de IA {data.window_days === 1 ? 'hoje' : `nos últimos ${data.window_days} dias`}.</p>
              <p className="text-xs">
                Os dados aparecerão conforme a IA for utilizada no CRM.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat
                  label="Gasto estimado (USD)"
                  value={money(data.cost_estimate.amount)}
                />
                <Stat
                  label="Chamadas de IA"
                  value={String(data.totals.calls)}
                />
                <Stat
                  label="Tokens de entrada"
                  value={formatCompactNumber(data.totals.prompt_tokens)}
                />
                <Stat
                  label="Tokens de saída"
                  value={formatCompactNumber(data.totals.completion_tokens)}
                />
              </div>
              {data.cost_estimate.unpriced_calls > 0 ? (
                <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-amber-700 dark:text-amber-300">
                  Estimativa parcial: {data.cost_estimate.unpriced_calls}{' '}
                  chamada(s) sem cálculo de preço. Áudio e modelos sem tarifa
                  cadastrada não são somados como custo zero.
                </p>
              ) : null}

              <div>
                <p className="text-muted-foreground mb-2 text-xs font-medium">
                  Tokens por dia
                </p>
                <BarChart
                  data={chartData}
                  index="day"
                  categories={['Tokens']}
                  colors={['violet']}
                  valueFormatter={(v) => formatCompactNumber(v)}
                  showLegend={false}
                  yAxisWidth={48}
                  className="h-[200px]"
                />
              </div>

              {data.by_model.length > 0 && (
                <div>
                  <p className="text-muted-foreground mb-2 text-xs font-medium">
                    Por modelo
                  </p>
                  <ul className="divide-border border-border divide-y rounded-md border">
                    {data.by_model.map((m) => (
                      <li
                        key={`${m.provider}:${m.model}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-sm"
                      >
                        <span className="min-w-0 truncate">
                          <span className="text-foreground">{m.model}</span>{' '}
                          <span className="text-muted-foreground text-xs">
                            ({m.provider})
                          </span>
                        </span>
                        <span className="text-muted-foreground text-right tabular-nums">
                          <strong className="text-foreground mb-1 block">
                            {money(m.estimated_cost_usd)}
                            {m.unpriced_calls > 0 &&
                            m.estimated_cost_usd !== null
                              ? ' · parcial'
                              : ''}
                          </strong>
                          {formatCompactNumber(m.tokens)} tok · {m.calls}{' '}
                          {m.calls === 1 ? 'chamada' : 'chamadas'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {data.truncated && (
                <p className="text-muted-foreground text-xs">
                  Exibindo um período parcial: devido ao volume de uso, apenas
                  os registros mais recentes são resumidos aqui.
                </p>
              )}
            </>
          )}
          {data ? (
            <details className="text-muted-foreground rounded-lg border p-3 text-xs">
              <summary className="flex cursor-pointer items-center gap-2 font-medium">
                <Info className="size-3.5" /> Como o gasto é estimado
              </summary>
              <p className="mt-2 leading-relaxed">
                Tarifas públicas de texto conferidas em{' '}
                {format(
                  parseISO(data.cost_estimate.pricing_checked_at),
                  'dd/MM/yyyy'
                )}
                . Descontos de cache, impostos, ferramentas, áudio e contratos
                especiais podem alterar a cobrança. Este painel considera
                somente o uso registrado no Organizap, não o total da conta do
                provedor.
              </p>
              <div className="mt-2 flex flex-wrap gap-3">
                {data.cost_estimate.sources.map((source) => (
                  <a
                    className="underline underline-offset-2"
                    href={source.url}
                    key={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {source.name}
                  </a>
                ))}
              </div>
            </details>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon?: typeof Bot;
}) {
  return (
    <div className="border-border rounded-md border p-3">
      <p className="text-muted-foreground flex items-center gap-1 text-xs">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
      </p>
      <p className="text-foreground mt-1 text-lg font-semibold tabular-nums">
        {value}
      </p>
    </div>
  );
}
