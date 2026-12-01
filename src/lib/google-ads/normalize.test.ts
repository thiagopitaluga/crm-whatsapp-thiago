import { describe, expect, it } from 'vitest';
import { normalizeGoogleAdsInsight } from './normalize';

const metrics = {
  costMicros: '12345678',
  impressions: '1000',
  clicks: '25',
  conversions: 2.5,
  conversionsValue: 300,
};

describe('Google Ads daily metrics', () => {
  it('converts micros to the account currency and keeps fractional conversions', () => {
    const result = normalizeGoogleAdsInsight(
      {
        campaign: { id: '123', name: 'Pesquisa' },
        segments: { date: '2026-11-29' },
        metrics,
      },
      'campaign',
      'account',
      'integration',
      'BRL'
    );
    expect(result).toMatchObject({
      external_entity_id: '123',
      parent_entity_id: '',
      spend: 12.345678,
      impressions: 1000,
      clicks: 25,
      ctr: 0.025,
      conversions: { count: 2.5, value: 300 },
    });
    expect(result?.cpc).toBeCloseTo(12.345678 / 25);
  });

  it('links ad metrics to the ad group and rejects missing dates', () => {
    const row = {
      campaign: { id: '123', name: 'Pesquisa' },
      adGroup: { id: '456', name: 'Grupo A' },
      adGroupAd: { ad: { id: '789' } },
      segments: { date: '2026-11-29' },
      metrics,
    };
    expect(normalizeGoogleAdsInsight(row, 'ad', 'a', 'i', 'BRL')).toMatchObject(
      {
        external_entity_id: '789',
        parent_entity_id: '456',
        parent_entity_name: 'Grupo A',
      }
    );
    expect(
      normalizeGoogleAdsInsight({ ...row, segments: {} }, 'ad', 'a', 'i', 'BRL')
    ).toBeNull();
  });
});
