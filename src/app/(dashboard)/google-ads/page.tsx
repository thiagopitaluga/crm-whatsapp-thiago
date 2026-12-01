'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChartNoAxesCombined, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GoogleAdsConnectionPanel } from '@/components/google-ads/connection-panel';

type Metric = {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
  ctr: number;
  cpc: number;
  costPerConversion: number;
};
type Row = Metric & { id: string; name: string; parent: string };
type Overview = {
  integrations: {
    id: string;
    external_account_id: string;
    display_name: string | null;
  }[];
  selected: {
    external_account_id: string;
    display_name: string | null;
    last_sync_at: string | null;
  } | null;
  currency?: string;
  totals: Metric | null;
  rows: Row[];
};
type SortKey =
  | 'name'
  | 'spend'
  | 'impressions'
  | 'clicks'
  | 'ctr'
  | 'cpc'
  | 'conversions'
  | 'costPerConversion';

const integer = new Intl.NumberFormat('pt-BR');
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });

export default function GoogleAdsPage() {
  const [days, setDays] = useState(30);
  const [level, setLevel] = useState<'campaign' | 'ad_group' | 'ad'>(
    'campaign'
  );
  const [customerId, setCustomerId] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sort, setSort] = useState<SortKey>('spend');
  const [ascending, setAscending] = useState(false);

  const reload = useCallback(() => setRefresh((value) => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      try {
        const query = new URLSearchParams({ days: String(days), level });
        if (customerId) query.set('customer_id', customerId);
        const response = await fetch(`/api/google-ads/overview?${query}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const body = (await response.json()) as Overview & { error?: string };
        if (!response.ok)
          throw new Error(
            body.error || 'Não foi possível carregar as métricas.'
          );
        setOverview(body);
        setError('');
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Falha ao carregar métricas.'
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [days, level, customerId, refresh]);

  const money = (value: number) =>
    new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: overview?.currency || 'BRL',
    }).format(value);
  const rows = useMemo(
    () =>
      [...(overview?.rows ?? [])].sort((a, b) => {
        const comparison =
          sort === 'name'
            ? a.name.localeCompare(b.name, 'pt-BR')
            : a[sort] - b[sort];
        return ascending ? comparison : -comparison;
      }),
    [overview?.rows, sort, ascending]
  );
  const sortBy = (key: SortKey) => {
    if (key === sort) setAscending((current) => !current);
    else {
      setSort(key);
      setAscending(key === 'name');
    }
  };
  const cards = overview?.totals
    ? [
        ['Investimento', money(overview.totals.spend)],
        ['Impressões', integer.format(overview.totals.impressions)],
        ['Cliques', integer.format(overview.totals.clicks)],
        ['CTR', `${decimal.format(overview.totals.ctr * 100)}%`],
        ['CPC médio', money(overview.totals.cpc)],
        ['Conversões', decimal.format(overview.totals.conversions)],
        ['Custo por conversão', money(overview.totals.costPerConversion)],
      ]
    : [];
  return (
    <main className="min-h-full space-y-6 p-4 pb-12 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-primary flex items-center gap-2 text-xs font-semibold tracking-widest uppercase">
            <ChartNoAxesCombined className="size-4" /> Inteligência de aquisição
          </div>
          <h1 className="mt-2 text-2xl font-bold">Google Ads</h1>
          <p className="text-muted-foreground text-sm">
            Desempenho oficial das contas de anúncios conectadas a este CRM.
          </p>
        </div>
        <Button variant="outline" disabled={loading} onClick={reload}>
          <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />{' '}
          Atualizar painel
        </Button>
      </div>
      <nav className="flex gap-2" aria-label="Plataformas de anúncios">
        <Link href="/meta-ads" className="rounded-lg border px-4 py-2 text-sm">
          Meta Ads
        </Link>
        <span className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm">
          Google Ads
        </span>
      </nav>
      <GoogleAdsConnectionPanel onChanged={reload} />
      {error && (
        <p
          role="alert"
          className="text-destructive rounded-lg border p-3 text-sm"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">
          Período{' '}
          <select
            className="bg-background ml-2 rounded-lg border p-2"
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            <option value={7}>7 dias</option>
            <option value={30}>30 dias</option>
            <option value={90}>90 dias</option>
          </select>
        </label>
        {overview?.integrations.length ? (
          <label className="text-sm">
            Conta{' '}
            <select
              className="bg-background ml-2 max-w-64 rounded-lg border p-2"
              value={customerId || overview.selected?.external_account_id || ''}
              onChange={(event) => setCustomerId(event.target.value)}
            >
              {overview.integrations.map((item) => (
                <option key={item.id} value={item.external_account_id}>
                  {item.display_name || item.external_account_id}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {overview?.selected && (
        <p className="text-muted-foreground text-xs">
          Conta {overview.selected.external_account_id} · Dados atualizados em{' '}
          {overview.selected.last_sync_at
            ? new Date(overview.selected.last_sync_at).toLocaleString('pt-BR')
            : 'nenhuma sincronização'}
        </p>
      )}
      {overview?.selected && cards.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {cards.map(([label, value]) => (
            <article key={label} className="bg-card rounded-xl border p-4">
              <p className="text-muted-foreground text-sm">{label}</p>
              <p className="mt-2 text-2xl font-semibold">{value}</p>
            </article>
          ))}
        </div>
      )}
      {overview?.selected && (
        <section className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['campaign', 'Campanhas'],
                ['ad_group', 'Grupos de anúncios'],
                ['ad', 'Anúncios'],
              ] as const
            ).map(([id, label]) => (
              <Button
                key={id}
                variant={level === id ? 'default' : 'outline'}
                onClick={() => setLevel(id)}
              >
                {label}
              </Button>
            ))}
          </div>
          <div className="bg-card overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[750px] text-sm">
              <thead>
                <tr className="border-b text-left">
                  {(
                    [
                      ['name', 'Nome'],
                      ['spend', 'Investimento'],
                      ['impressions', 'Impressões'],
                      ['clicks', 'Cliques'],
                      ['ctr', 'CTR'],
                      ['cpc', 'CPC'],
                      ['conversions', 'Conversões'],
                      ['costPerConversion', 'Custo/conversão'],
                    ] as const
                  ).map(([key, label]) => (
                    <th key={key} className="p-3">
                      <button
                        type="button"
                        className="hover:text-primary"
                        onClick={() => sortBy(key)}
                      >
                        {label}
                        {sort === key ? (ascending ? ' ↑' : ' ↓') : ''}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b last:border-0">
                    <td className="max-w-64 p-3 font-medium">
                      <span className="break-words">{row.name}</span>
                      {row.parent && (
                        <span className="text-muted-foreground block text-xs">
                          {row.parent}
                        </span>
                      )}
                    </td>
                    <td className="p-3">{money(row.spend)}</td>
                    <td className="p-3">{integer.format(row.impressions)}</td>
                    <td className="p-3">{integer.format(row.clicks)}</td>
                    <td className="p-3">{decimal.format(row.ctr * 100)}%</td>
                    <td className="p-3">{money(row.cpc)}</td>
                    <td className="p-3">{decimal.format(row.conversions)}</td>
                    <td className="p-3">{money(row.costPerConversion)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && (
              <p className="text-muted-foreground p-5 text-sm">
                {loading
                  ? 'Carregando…'
                  : 'Sem métricas neste período. Conecte e sincronize uma conta para começar.'}
              </p>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
