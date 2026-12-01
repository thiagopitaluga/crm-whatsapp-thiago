import { describe, expect, it } from 'vitest';
import { aggregateBusinessMetrics } from './metrics';

describe('Google Business Profile daily metrics', () => {
  it('sums each metric across daily series and grouped responses', () => {
    const totals = aggregateBusinessMetrics({
      multiDailyMetricTimeSeries: [
        {
          dailyMetricTimeSeries: [
            {
              dailyMetric: 'CALL_CLICKS',
              timeSeries: { datedValues: [{ value: '3' }, { value: '2' }] },
            },
            {
              dailyMetric: 'WEBSITE_CLICKS',
              timeSeries: { datedValues: [{ value: '11' }] },
            },
          ],
        },
        {
          dailyMetricTimeSeries: [
            {
              dailyMetric: 'CALL_CLICKS',
              timeSeries: { datedValues: [{ value: '4' }] },
            },
          ],
        },
      ],
    });
    expect(totals.get('CALL_CLICKS')).toBe(9);
    expect(totals.get('WEBSITE_CLICKS')).toBe(11);
  });
});
