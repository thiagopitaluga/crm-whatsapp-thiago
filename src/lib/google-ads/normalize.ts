export type GoogleAdsLevel = 'campaign' | 'ad_group' | 'ad';

function get(row: Record<string, unknown>, section: string, key: string) {
  const object = row[section];
  return object && typeof object === 'object'
    ? (object as Record<string, unknown>)[key]
    : undefined;
}

function finite(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeGoogleAdsInsight(
  row: Record<string, unknown>,
  level: GoogleAdsLevel,
  accountId: string,
  integrationId: string,
  currency: string
) {
  const ad = get(row, 'adGroupAd', 'ad') as Record<string, unknown> | undefined;
  const entityId =
    level === 'ad'
      ? String(ad?.id ?? '')
      : String(
          get(row, level === 'ad_group' ? 'adGroup' : 'campaign', 'id') ?? ''
        );
  const date = String(get(row, 'segments', 'date') ?? '');
  if (!/^\d+$/.test(entityId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const campaignId = String(get(row, 'campaign', 'id') ?? '');
  const adGroupId = String(get(row, 'adGroup', 'id') ?? '');
  const impressions = finite(get(row, 'metrics', 'impressions'));
  const clicks = finite(get(row, 'metrics', 'clicks'));
  const spend = finite(get(row, 'metrics', 'costMicros')) / 1_000_000;
  return {
    account_id: accountId,
    integration_id: integrationId,
    provider: 'google_ads',
    insight_date: date,
    level,
    external_entity_id: entityId,
    external_entity_name:
      level === 'ad'
        ? `Anúncio ${entityId}`
        : String(
            get(row, level === 'campaign' ? 'campaign' : 'adGroup', 'name') ||
              `ID ${entityId}`
          ),
    parent_entity_id:
      level === 'campaign' ? '' : level === 'ad_group' ? campaignId : adGroupId,
    parent_entity_name:
      level === 'campaign'
        ? ''
        : level === 'ad_group'
          ? String(get(row, 'campaign', 'name') || '')
          : String(get(row, 'adGroup', 'name') || ''),
    currency,
    spend,
    impressions,
    clicks,
    ctr: impressions ? clicks / impressions : 0,
    cpc: clicks ? spend / clicks : 0,
    cpm: impressions ? (spend * 1000) / impressions : 0,
    conversions: {
      count: finite(get(row, 'metrics', 'conversions')),
      value: finite(get(row, 'metrics', 'conversionsValue')),
    },
    raw_metrics: row.metrics ?? {},
    fetched_at: new Date().toISOString(),
  };
}
