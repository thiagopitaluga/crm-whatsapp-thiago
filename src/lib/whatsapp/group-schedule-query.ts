import type { SupabaseClient } from '@supabase/supabase-js';

// Historical limits must never hide older campaigns/actions that are still queued.
export async function groupScheduleRows(
  db: SupabaseClient,
  accountId: string,
  table: 'group_broadcasts' | 'whatsapp_group_actions',
  fields: string,
  activeStatuses: string[]
) {
  const historyPromise = db
    .from(table)
    .select(fields)
    .eq('account_id', accountId)
    .not('status', 'in', `(${activeStatuses.join(',')})`)
    .order('created_at', { ascending: false })
    .limit(100);
  const active: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db
      .from(table)
      .select(fields)
      .eq('account_id', accountId)
      .in('status', activeStatuses)
      .order('scheduled_at')
      .order('id')
      .range(offset, offset + 999);
    if (error) throw error;
    active.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if ((data?.length ?? 0) < 1000) break;
  }
  const { data: history, error } = await historyPromise;
  if (error) throw error;
  return [
    ...new Map(
      [
        ...active,
        ...((history ?? []) as unknown as Record<string, unknown>[]),
      ].map((row) => [row.id, row])
    ).values(),
  ];
}
