import 'server-only';

import {
  googleServiceRequest,
  GoogleServiceError,
  type GoogleServiceConnection,
} from './client';
import {
  aggregateBusinessMetrics,
  metricNumber,
  type BusinessMetricResponse,
} from './metrics';

export type SummaryMetric = { label: string; value: number; percent?: boolean };
export type SummaryRow = { name: string; values: number[] };
export type GoogleServiceReport = {
  metrics: SummaryMetric[];
  columns: string[];
  rows: SummaryRow[];
};

export async function googleAnalyticsReport(
  connection: GoogleServiceConnection,
  days: number
): Promise<GoogleServiceReport> {
  const resource = connection.selected_resource;
  if (!resource || !/^properties\/\d+$/.test(resource))
    throw new GoogleServiceError('Escolha uma propriedade GA4.');
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/${resource}:runReport`;
  const dateRanges = [{ startDate: `${days}daysAgo`, endDate: 'yesterday' }];
  const [totals, sources] = await Promise.all([
    googleServiceRequest<{
      rows?: { metricValues?: { value?: string }[] }[];
    }>(connection, endpoint, {
      dateRanges,
      metrics: [
        'sessions',
        'activeUsers',
        'newUsers',
        'engagedSessions',
        'keyEvents',
        'screenPageViews',
      ].map((name) => ({ name })),
    }),
    googleServiceRequest<{
      rows?: {
        dimensionValues?: { value?: string }[];
        metricValues?: { value?: string }[];
      }[];
    }>(connection, endpoint, {
      dateRanges,
      dimensions: [{ name: 'sessionSourceMedium' }],
      metrics: [{ name: 'sessions' }, { name: 'keyEvents' }],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: '20',
    }),
  ]);
  const values = totals.rows?.[0]?.metricValues ?? [];
  return {
    metrics: [
      'Sessões',
      'Usuários ativos',
      'Novos usuários',
      'Sessões engajadas',
      'Eventos principais',
      'Visualizações',
    ].map((label, index) => ({
      label,
      value: metricNumber(values[index]?.value),
    })),
    columns: ['Sessões', 'Eventos principais'],
    rows: (sources.rows ?? []).map((row) => ({
      name: row.dimensionValues?.[0]?.value || 'Sem origem',
      values: [
        metricNumber(row.metricValues?.[0]?.value),
        metricNumber(row.metricValues?.[1]?.value),
      ],
    })),
  };
}

const BUSINESS_METRICS = [
  'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
  'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
  'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
  'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
  'WEBSITE_CLICKS',
  'CALL_CLICKS',
  'BUSINESS_DIRECTION_REQUESTS',
  'MESSAGING_CLICKS',
] as const;

export async function googleBusinessReport(
  connection: GoogleServiceConnection,
  days: number
): Promise<GoogleServiceReport> {
  const resource = connection.selected_resource;
  if (!resource || !/^locations\/\d+$/.test(resource))
    throw new GoogleServiceError('Escolha uma unidade do Perfil da Empresa.');
  const end = new Date(Date.now() - 86_400_000);
  const start = new Date(end.getTime() - (days - 1) * 86_400_000);
  const url = new URL(
    `https://businessprofileperformance.googleapis.com/v1/${resource}:fetchMultiDailyMetricsTimeSeries`
  );
  for (const metric of BUSINESS_METRICS)
    url.searchParams.append('dailyMetrics', metric);
  for (const [name, date] of [
    ['start_date', start],
    ['end_date', end],
  ] as const) {
    url.searchParams.set(
      `dailyRange.${name}.year`,
      String(date.getUTCFullYear())
    );
    url.searchParams.set(
      `dailyRange.${name}.month`,
      String(date.getUTCMonth() + 1)
    );
    url.searchParams.set(`dailyRange.${name}.day`, String(date.getUTCDate()));
  }
  const data = await googleServiceRequest<BusinessMetricResponse>(
    connection,
    url.toString()
  );
  const totals = aggregateBusinessMetrics(data);
  const get = (name: string) => totals.get(name) ?? 0;
  return {
    metrics: [
      {
        label: 'Visualizações no Maps',
        value:
          get('BUSINESS_IMPRESSIONS_DESKTOP_MAPS') +
          get('BUSINESS_IMPRESSIONS_MOBILE_MAPS'),
      },
      {
        label: 'Visualizações na Pesquisa',
        value:
          get('BUSINESS_IMPRESSIONS_DESKTOP_SEARCH') +
          get('BUSINESS_IMPRESSIONS_MOBILE_SEARCH'),
      },
      { label: 'Cliques no site', value: get('WEBSITE_CLICKS') },
      { label: 'Cliques para ligar', value: get('CALL_CLICKS') },
      {
        label: 'Solicitações de rota',
        value: get('BUSINESS_DIRECTION_REQUESTS'),
      },
      { label: 'Cliques para mensagem', value: get('MESSAGING_CLICKS') },
    ],
    columns: [],
    rows: [],
  };
}
