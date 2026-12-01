import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';

type Insight = {
  insight_date: string;
  level: string;
  external_entity_id: string;
  external_entity_name: string | null;
  parent_entity_name: string | null;
  currency: string | null;
  spend: number | string;
  impressions: number | string;
  clicks: number | string;
  conversions: { count?: number; value?: number } | null;
};

function aggregate(rows: Insight[]) {
  const entities = new Map<
    string,
    {
      id: string;
      name: string;
      parent: string;
      spend: number;
      impressions: number;
      clicks: number;
      conversions: number;
      conversionValue: number;
    }
  >();
  for (const row of rows) {
    const item = entities.get(row.external_entity_id) ?? {
      id: row.external_entity_id,
      name: row.external_entity_name || row.external_entity_id,
      parent: row.parent_entity_name || '',
      spend: 0,
      impressions: 0,
      clicks: 0,
      conversions: 0,
      conversionValue: 0,
    };
    item.spend += Number(row.spend) || 0;
    item.impressions += Number(row.impressions) || 0;
    item.clicks += Number(row.clicks) || 0;
    item.conversions += Number(row.conversions?.count) || 0;
    item.conversionValue += Number(row.conversions?.value) || 0;
    entities.set(item.id, item);
  }
  return [...entities.values()]
    .map((item) => ({
      ...item,
      ctr: item.impressions ? item.clicks / item.impressions : 0,
      cpc: item.clicks ? item.spend / item.clicks : 0,
      costPerConversion: item.conversions ? item.spend / item.conversions : 0,
    }))
    .sort((a, b) => b.spend - a.spend);
}

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('viewer');
    const params = new URL(request.url).searchParams;
    const days = Number(params.get('days') || 30);
    const level = params.get('level') || 'campaign';
    if (
      ![7, 30, 90].includes(days) ||
      !['campaign', 'ad_group', 'ad'].includes(level)
    )
      return NextResponse.json(
        { error: 'Período ou nível inválido.' },
        { status: 400 }
      );
    const { data: integrations, error: integrationError } = await ctx.supabase
      .from('advertising_integrations')
      .select(
        'id,external_account_id,display_name,metadata,last_sync_at,last_error,is_active'
      )
      .eq('account_id', ctx.accountId)
      .eq('provider', 'google_ads');
    if (integrationError) throw integrationError;
    const selected =
      integrations?.find(
        (item) => item.external_account_id === params.get('customer_id')
      ) ??
      integrations?.find((item) => item.is_active) ??
      integrations?.[0];
    if (
      params.get('customer_id') &&
      selected?.external_account_id !== params.get('customer_id')
    )
      return NextResponse.json(
        { error: 'Conta de anúncios não encontrada neste CRM.' },
        { status: 404 }
      );
    if (!selected)
      return NextResponse.json({
        integrations: [],
        selected: null,
        totals: null,
        rows: [],
      });
    const from = new Date(Date.now() - (days - 1) * 86400000)
      .toISOString()
      .slice(0, 10);
    const fetchRows = async (selectedLevel: string) => {
      const result: Insight[] = [];
      for (let offset = 0; offset < 30000; offset += 1000) {
        const { data, error } = await ctx.supabase
          .from('advertising_insight_daily')
          .select(
            'insight_date,level,external_entity_id,external_entity_name,parent_entity_name,currency,spend,impressions,clicks,conversions'
          )
          .eq('account_id', ctx.accountId)
          .eq('integration_id', selected.id)
          .eq('level', selectedLevel)
          .gte('insight_date', from)
          .order('insight_date', { ascending: false })
          .range(offset, offset + 999);
        if (error) throw error;
        result.push(...((data ?? []) as Insight[]));
        if (!data || data.length < 1000) return result;
      }
      throw new Error('Relatório grande demais. Selecione um período menor.');
    };
    const [campaignRows, displayedRows] = await Promise.all([
      fetchRows('campaign'),
      level === 'campaign' ? Promise.resolve(null) : fetchRows(level),
    ]);
    const campaigns = aggregate(campaignRows);
    const totals = campaigns.reduce(
      (sum, row) => ({
        spend: sum.spend + row.spend,
        impressions: sum.impressions + row.impressions,
        clicks: sum.clicks + row.clicks,
        conversions: sum.conversions + row.conversions,
        conversionValue: sum.conversionValue + row.conversionValue,
      }),
      {
        spend: 0,
        impressions: 0,
        clicks: 0,
        conversions: 0,
        conversionValue: 0,
      }
    );
    return NextResponse.json(
      {
        integrations,
        selected,
        currency: String(
          (selected.metadata as Record<string, unknown> | null)?.currency ||
            'BRL'
        ),
        totals: {
          ...totals,
          ctr: totals.impressions ? totals.clicks / totals.impressions : 0,
          cpc: totals.clicks ? totals.spend / totals.clicks : 0,
          costPerConversion: totals.conversions
            ? totals.spend / totals.conversions
            : 0,
        },
        rows: level === 'campaign' ? campaigns : aggregate(displayedRows ?? []),
      },
      { headers: { 'cache-control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
