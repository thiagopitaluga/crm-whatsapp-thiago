export function metricNumber(value: string | undefined) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export type BusinessMetricResponse = {
  multiDailyMetricTimeSeries?: {
    dailyMetricTimeSeries?: {
      dailyMetric?: string;
      timeSeries?: { datedValues?: { value?: string }[] };
    }[];
  }[];
};

export function aggregateBusinessMetrics(data: BusinessMetricResponse) {
  const totals = new Map<string, number>();
  for (const group of data.multiDailyMetricTimeSeries ?? [])
    for (const series of group.dailyMetricTimeSeries ?? [])
      if (series.dailyMetric)
        totals.set(
          series.dailyMetric,
          (totals.get(series.dailyMetric) ?? 0) +
            (series.timeSeries?.datedValues ?? []).reduce(
              (sum, point) => sum + metricNumber(point.value),
              0
            )
        );
  return totals;
}
