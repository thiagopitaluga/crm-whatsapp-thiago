const dayFormatters = new Map<string, Intl.DateTimeFormat>();
export function usageDayKey(date: Date | string, timeZone: string) {
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    if (dayFormatters.size >= 16) dayFormatters.clear();
    dayFormatters.set(timeZone, formatter);
  }
  return formatter.format(new Date(date));
}
export function usageWindow(days: number, timeZone: string, now = new Date()) {
  const today = usageDayKey(now, timeZone);
  const first = new Date(`${today}T12:00:00Z`);
  first.setUTCDate(first.getUTCDate() - days + 1);
  const keys = Array.from({ length: days }, (_, index) => {
    const day = new Date(first);
    day.setUTCDate(day.getUTCDate() + index);
    return day.toISOString().slice(0, 10);
  });
  const midnight = new Date(`${keys[0]}T00:00:00Z`);
  // Resolve the zone's offset at the target midnight (including DST changes).
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  let since = midnight;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(
      formatter.formatToParts(since).map((p) => [p.type, p.value])
    );
    const localAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second)
    );
    since = new Date(since.getTime() + midnight.getTime() - localAsUtc);
  }
  return { since, until: now, keys };
}
