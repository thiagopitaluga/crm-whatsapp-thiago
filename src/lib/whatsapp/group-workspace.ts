import type { GroupAction } from './group-actions';
import type {
  GroupContentKind,
  GroupRecurrence,
} from './group-broadcast-input';

export type WorkspaceGroup = {
  group_jid: string;
  subject: string;
  participant_count: number;
  is_admin: boolean;
  folder?: string;
  labels?: string[];
  last_message_at?: string | null;
};
export type GroupAudience = {
  id: string;
  name: string;
  group_jids: string[];
  sender_channel_id: string | null;
};
export type GroupChannel = {
  id: string;
  label: string;
  phone: string | null;
  status: string;
};
export type GroupAutomation = {
  id: string;
  group_subject: string;
  sender_channel_id: string;
  action: GroupAction;
  value: string | null;
  scheduled_at: string;
  status: string;
  result: string | null;
  error_message: string | null;
  executed_at: string | null;
};
export type WorkspaceBroadcast = {
  id: string;
  name: string;
  message_text: string;
  status: string;
  scheduled_at: string;
  sent_at: string | null;
  created_at: string;
  total_groups: number;
  sent_count: number;
  failed_count: number;
  last_error: string | null;
  content_kind: GroupContentKind;
  media_url: string | null;
  media_name: string | null;
  poll_options: string[];
  recurrence: GroupRecurrence;
  retry_of: string | null;
  sender_channel_id: string | null;
  group_broadcast_targets: Array<{
    group_jid: string;
    group_subject: string;
    status: string;
    sent_at: string | null;
    error_message: string | null;
  }>;
};
export const groupActionLabels: Record<GroupAction, string> = {
  subject: 'Alterar nome',
  description: 'Alterar descrição',
  picture: 'Alterar foto',
  announcement: 'Somente admins enviam',
  not_announcement: 'Liberar participantes',
  invite: 'Gerar link de convite',
  revoke_invite: 'Renovar link de convite',
};
export const groupStatusLabels: Record<string, string> = {
  scheduled: 'Agendado',
  sending: 'Enviando',
  running: 'Executando',
  sent: 'Enviado',
  done: 'Concluído',
  partial: 'Parcial',
  failed: 'Falhou',
  cancelled: 'Cancelado',
};
export const groupStatusClasses: Record<string, string> = {
  scheduled: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
  sending: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  running: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  sent: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  done: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  partial: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  failed: 'bg-destructive/10 text-destructive',
  cancelled: 'bg-muted text-muted-foreground',
};
export function selectedPresetGroups(
  preset: GroupAudience,
  groups: WorkspaceGroup[],
  channelId: string,
  adminOnly: boolean
) {
  if (preset.sender_channel_id && preset.sender_channel_id !== channelId)
    return [];
  const available = new Set(
    groups
      .filter((group) => !adminOnly || group.is_admin)
      .map((group) => group.group_jid)
  );
  return [...new Set(preset.group_jids)].filter((jid) => available.has(jid));
}
export function activeGroupActivity(
  broadcasts: WorkspaceBroadcast[],
  automations: GroupAutomation[]
) {
  return [
    ...broadcasts
      .filter((row) => ['scheduled', 'sending'].includes(row.status))
      .map((row) => ({
        id: row.id,
        type: 'broadcast' as const,
        title: row.name,
        detail: `${row.total_groups} grupo${row.total_groups === 1 ? '' : 's'}`,
        status: row.status,
        scheduled_at: row.scheduled_at,
        sender_channel_id: row.sender_channel_id,
      })),
    ...automations
      .filter((row) => ['scheduled', 'running'].includes(row.status))
      .map((row) => ({
        id: row.id,
        type: 'automation' as const,
        title: groupActionLabels[row.action],
        detail: row.group_subject,
        status: row.status,
        scheduled_at: row.scheduled_at,
        sender_channel_id: row.sender_channel_id,
      })),
  ].sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at));
}
