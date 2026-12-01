import 'server-only';

import { supabaseAdmin } from '@/lib/automations/admin-client';
import {
  GoogleAdsError,
  getGoogleAdsConnection,
  searchGoogleAds,
} from './client';
import { normalizeGoogleAdsInsight, type GoogleAdsLevel } from './normalize';

const LEVELS: GoogleAdsLevel[] = ['campaign', 'ad_group', 'ad'];
const METRICS =
  'segments.date, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value';
const FIELDS: Record<GoogleAdsLevel, string> = {
  campaign: `campaign.id, campaign.name, ${METRICS}`,
  ad_group: `campaign.id, campaign.name, ad_group.id, ad_group.name, ${METRICS}`,
  ad: `campaign.id, campaign.name, ad_group.id, ad_group.name, ad_group_ad.ad.id, ${METRICS}`,
};
const RESOURCES: Record<GoogleAdsLevel, string> = {
  campaign: 'campaign',
  ad_group: 'ad_group',
  ad: 'ad_group_ad',
};

export async function syncGoogleAds(accountId: string, days: number) {
  if (![7, 30, 90].includes(days))
    throw new GoogleAdsError('Período inválido.');
  const connection = await getGoogleAdsConnection(accountId);
  const customerId = connection?.selected_customer_id;
  if (!connection || !customerId)
    throw new GoogleAdsError(
      'Escolha uma conta Google Ads antes de sincronizar.'
    );
  const db = supabaseAdmin();
  const { data: integration, error: integrationError } = await db
    .from('advertising_integrations')
    .select('id,external_account_id,metadata')
    .eq('account_id', accountId)
    .eq('provider', 'google_ads')
    .eq('external_account_id', customerId)
    .maybeSingle();
  if (integrationError || !integration)
    throw new GoogleAdsError(
      'A conta Google Ads não está vinculada a este CRM.'
    );
  const to = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - (days - 1) * 86400000)
    .toISOString()
    .slice(0, 10);
  const allRows: Array<Record<string, unknown>> = [];
  try {
    for (const level of LEVELS) {
      const query = `SELECT ${FIELDS[level]} FROM ${RESOURCES[level]} WHERE segments.date BETWEEN '${from}' AND '${to}'`;
      const rows = await searchGoogleAds(
        connection,
        customerId,
        query,
        connection.login_customer_id
      );
      if (rows.length > 30_000)
        throw new GoogleAdsError(
          'Muitos resultados. Sincronize um período menor.'
        );
      const currency = String(
        integration.metadata && typeof integration.metadata === 'object'
          ? (integration.metadata as Record<string, unknown>).currency || 'BRL'
          : 'BRL'
      );
      for (const row of rows) {
        const normalized = normalizeGoogleAdsInsight(
          row,
          level,
          accountId,
          integration.id,
          currency
        );
        if (normalized) allRows.push(normalized);
      }
    }
    for (let index = 0; index < allRows.length; index += 300) {
      const { error } = await db
        .from('advertising_insight_daily')
        .upsert(allRows.slice(index, index + 300), {
          onConflict:
            'integration_id,insight_date,level,external_entity_id,parent_entity_id',
        });
      if (error) throw error;
    }
    const { error } = await db
      .from('advertising_integrations')
      .update({
        connection_status: 'connected',
        is_active: true,
        last_sync_at: new Date().toISOString(),
        last_error: null,
      })
      .eq('id', integration.id)
      .eq('account_id', accountId);
    if (error) throw error;
    return { rows: allRows.length, from, to };
  } catch (error) {
    await db
      .from('advertising_integrations')
      .update({
        last_error:
          error instanceof Error
            ? error.message.slice(0, 500)
            : 'Falha na sincronização.',
      })
      .eq('id', integration.id)
      .eq('account_id', accountId);
    throw error;
  }
}
