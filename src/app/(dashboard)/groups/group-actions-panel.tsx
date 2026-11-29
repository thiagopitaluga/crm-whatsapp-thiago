'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  ClipboardCopy,
  ImagePlus,
  Loader2,
  RefreshCw,
  X,
  Plus,
  Pencil,
  FileText,
  LockKeyhole,
  MessageCircle,
  Link2,
  RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { uploadAccountMedia } from '@/lib/storage/upload-media';
import { WorkflowSteps } from '@/components/groups/workflow-steps';
import {
  groupStatusClasses,
  type GroupAutomation,
} from '@/lib/whatsapp/group-workspace';
import type { GroupAction } from '@/lib/whatsapp/group-actions';

type Group = { group_jid: string; subject: string; is_admin: boolean };
type Channel = {
  id: string;
  label: string;
  phone: string | null;
  status: string;
};
type ActionRow = {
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

const actions: Array<{ id: GroupAction; label: string; detail: string }> = [
  {
    id: 'subject',
    label: 'Alterar nome',
    detail: 'Atualiza o nome exibido no WhatsApp.',
  },
  {
    id: 'description',
    label: 'Alterar descrição',
    detail: 'Atualiza as informações do grupo.',
  },
  {
    id: 'picture',
    label: 'Alterar foto',
    detail: 'Envia uma nova imagem para a capa.',
  },
  {
    id: 'announcement',
    label: 'Somente admins enviam',
    detail: 'Fecha o envio de mensagens para participantes.',
  },
  {
    id: 'not_announcement',
    label: 'Liberar participantes',
    detail: 'Permite que todos enviem mensagens.',
  },
  {
    id: 'invite',
    label: 'Gerar link de convite',
    detail: 'Consulta e registra o link atual.',
  },
  {
    id: 'revoke_invite',
    label: 'Renovar link de convite',
    detail: 'Invalida o link anterior do grupo.',
  },
];
const actionLabel = Object.fromEntries(
  actions.map((action) => [action.id, action.label])
) as Record<GroupAction, string>;
const statusLabel: Record<string, string> = {
  scheduled: 'Agendada',
  running: 'Executando',
  done: 'Concluída',
  failed: 'Falhou',
  cancelled: 'Cancelada',
};

export function GroupActionsPanel({
  groups,
  channels,
  senderChannelId,
  canSchedule,
  onActionsChange,
}: {
  groups: Group[];
  channels: Channel[];
  senderChannelId: string;
  canSchedule: boolean;
  onActionsChange?: (rows: GroupAutomation[]) => void;
}) {
  const [rows, setRows] = useState<ActionRow[]>([]);
  const [step, setStep] = useState(1);
  const [composing, setComposing] = useState(false);
  const [filter, setFilter] = useState('all');
  const [groupJid, setGroupJid] = useState('');
  const [action, setAction] = useState<GroupAction>('subject');
  const [value, setValue] = useState('');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [scheduledAt, setScheduledAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [link, setLink] = useState('');
  const [uploading, setUploading] = useState(false);
  const chosenGroup = useMemo(
    () => groups.find((group) => group.group_jid === groupJid),
    [groups, groupJid]
  );
  const selectedChannel = channels.find(
    (channel) => channel.id === senderChannelId
  );
  const availableGroups = groups.filter((group) => group.is_admin);

  const refresh = useCallback(async () => {
    const response = await fetch('/api/whatsapp/groups/actions', {
      cache: 'no-store',
    });
    const data = (await response.json()) as {
      actions?: ActionRow[];
      error?: string;
    };
    if (response.ok) {
      setRows(data.actions ?? []);
      onActionsChange?.((data.actions ?? []) as GroupAutomation[]);
    } else
      toast.error(data.error ?? 'Não foi possível carregar as automações.');
  }, [onActionsChange]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function uploadPicture(file: File) {
    if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) {
      toast.error('Escolha uma imagem de até 5 MB.');
      return;
    }
    setUploading(true);
    try {
      const result = await uploadAccountMedia(
        'chat-media',
        file,
        'group-broadcast'
      );
      setValue(result.publicUrl);
      toast.success('Imagem pronta.');
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível enviar a imagem.'
      );
    } finally {
      setUploading(false);
    }
  }

  async function fetchInvite() {
    if (!senderChannelId || !groupJid) return;
    setInviteBusy(true);
    try {
      const params = new URLSearchParams({
        invite: '1',
        group_jid: groupJid,
        sender_channel_id: senderChannelId,
      });
      const response = await fetch(`/api/whatsapp/groups/actions?${params}`, {
        cache: 'no-store',
      });
      const data = (await response.json()) as {
        invite_url?: string;
        error?: string;
      };
      if (!response.ok || !data.invite_url)
        throw new Error(
          data.error ?? 'O link não foi retornado pelo WhatsApp.'
        );
      setLink(data.invite_url);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível obter o convite.'
      );
    } finally {
      setInviteBusy(false);
    }
  }

  async function submit() {
    if (!senderChannelId || !chosenGroup || !canSchedule) return;
    if (
      action === 'revoke_invite' &&
      !window.confirm(
        'Renovar o convite invalida imediatamente o link anterior. Continuar?'
      )
    )
      return;
    setBusy(true);
    try {
      const response = await fetch('/api/whatsapp/groups/actions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sender_channel_id: senderChannelId,
          group_jid: groupJid,
          action,
          value,
          scheduled_at:
            when === 'now'
              ? new Date().toISOString()
              : new Date(scheduledAt).toISOString(),
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(data.error ?? 'Não foi possível programar a ação.');
      toast.success(
        when === 'now'
          ? 'Ação colocada na fila para executar agora.'
          : 'Ação agendada.'
      );
      setStep(1);
      setValue('');
      setAction('subject');
      setWhen('now');
      setLink('');
      setComposing(false);
      await refresh();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível programar a ação.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    const response = await fetch(
      `/api/whatsapp/groups/actions?id=${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
    const data = (await response.json()) as { error?: string };
    if (!response.ok) toast.error(data.error ?? 'Não foi possível cancelar.');
    else {
      toast.success('Ação cancelada.');
      await refresh();
    }
  }

  const channelRows = rows.filter(
    (row) => !senderChannelId || row.sender_channel_id === senderChannelId
  );
  const visibleRows = channelRows.filter(
    (row) =>
      filter === 'all' ||
      (filter === 'active'
        ? ['scheduled', 'running'].includes(row.status)
        : !['scheduled', 'running'].includes(row.status))
  );
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Automações de grupos</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Programe alterações de nome, foto, acesso e convites.
          </p>
        </div>
        {canSchedule && !composing && (
          <Button
            onClick={() => {
              setStep(1);
              setComposing(true);
            }}
          >
            <Plus className="size-4" />
            Nova automação
          </Button>
        )}
      </header>
      <div className="grid grid-cols-3 gap-3">
        {[
          [
            'Na fila',
            channelRows.filter((row) => row.status === 'scheduled').length,
          ],
          [
            'Em execução',
            channelRows.filter((row) => row.status === 'running').length,
          ],
          [
            'Concluídas',
            channelRows.filter((row) => row.status === 'done').length,
          ],
        ].map(([label, count]) => (
          <div key={label} className="bg-card rounded-xl border p-4">
            <p className="text-muted-foreground text-xs">{label}</p>
            <p className="mt-2 text-2xl font-semibold">{count}</p>
          </div>
        ))}
      </div>
      {composing && (
        <section className="border-border bg-card rounded-xl border p-4 sm:p-5">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h3 className="font-semibold">Configurar automação</h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setComposing(false)}
            >
              Cancelar
            </Button>
          </div>
          <WorkflowSteps
            labels={['Escolher grupo', 'Definir ação', 'Revisar e agendar']}
            step={step}
            onBack={setStep}
            disabled={busy}
          />
          {step === 1 ? (
            <div className="mt-5 space-y-4">
              {!senderChannelId ? (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                  Selecione um número de WhatsApp conectado acima para começar.
                </p>
              ) : null}
              {selectedChannel && selectedChannel.status !== 'connected' ? (
                <p className="text-sm text-amber-500">
                  Este número não aparece como conectado. Confira a conexão
                  antes de programar.
                </p>
              ) : null}
              <label className="block text-sm font-medium">
                Grupo administrado
                <select
                  value={groupJid}
                  onChange={(event) => {
                    setGroupJid(event.target.value);
                    setLink('');
                  }}
                  disabled={!senderChannelId}
                  className="border-input bg-background mt-1.5 h-10 w-full rounded-md border px-3 text-sm"
                >
                  <option value="">Selecione o grupo</option>
                  {availableGroups.map((group) => (
                    <option key={group.group_jid} value={group.group_jid}>
                      {group.subject}
                    </option>
                  ))}
                </select>
              </label>
              {senderChannelId && availableGroups.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  Nenhum grupo administrado por este número foi encontrado.
                  Atualize a lista de grupos.
                </p>
              ) : null}
              {groupJid ? (
                <div className="border-border flex flex-wrap items-center gap-2 rounded-lg border p-3">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={inviteBusy}
                    onClick={() => void fetchInvite()}
                  >
                    {inviteBusy ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <ClipboardCopy className="size-4" />
                    )}
                    Ver link de convite
                  </Button>
                  {link ? (
                    <>
                      <span className="text-muted-foreground min-w-0 flex-1 text-xs break-all">
                        {link}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(link)
                            .then(() => toast.success('Link copiado.'))
                        }
                      >
                        Copiar
                      </Button>
                    </>
                  ) : null}
                </div>
              ) : null}
              <div className="flex justify-end">
                <Button
                  disabled={!senderChannelId || !groupJid}
                  onClick={() => setStep(2)}
                >
                  Próximo
                </Button>
              </div>
            </div>
          ) : null}
          {step === 2 ? (
            <div className="mt-5 space-y-4">
              <div className="grid gap-2 sm:grid-cols-2">
                {actions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setAction(item.id);
                      setValue('');
                    }}
                    className={`rounded-xl border p-4 text-left ${action === item.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'}`}
                  >
                    <span className="bg-primary/10 text-primary mb-3 flex size-9 items-center justify-center rounded-xl">
                      <ActionIcon action={item.id} />
                    </span>
                    <span className="block text-sm font-semibold">
                      {item.label}
                    </span>
                    <span className="text-muted-foreground mt-1 block text-xs">
                      {item.detail}
                    </span>
                  </button>
                ))}
              </div>
              {action === 'subject' ? (
                <label className="block text-sm">
                  Novo nome
                  <Input
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                    maxLength={100}
                    className="mt-1"
                  />
                </label>
              ) : null}
              {action === 'description' ? (
                <label className="block text-sm">
                  Nova descrição
                  <textarea
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                    maxLength={2048}
                    className="border-input bg-background mt-1 min-h-28 w-full rounded-md border p-3"
                  />
                </label>
              ) : null}
              {action === 'picture' ? (
                <label className="block text-sm">
                  <span className="flex items-center gap-2">
                    <ImagePlus className="size-4" />
                    Imagem do grupo
                  </span>
                  <Input
                    type="file"
                    accept="image/*"
                    className="mt-1"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void uploadPicture(file);
                    }}
                  />
                  {value ? (
                    <span className="text-primary mt-1 block text-xs">
                      Imagem pronta para uso.
                    </span>
                  ) : null}
                </label>
              ) : null}
              {action === 'revoke_invite' ? (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                  O link atual deixará de funcionar assim que esta ação for
                  executada.
                </p>
              ) : null}
              <div className="flex justify-between">
                <Button variant="outline" onClick={() => setStep(1)}>
                  Voltar
                </Button>
                <Button
                  disabled={
                    uploading ||
                    (action === 'subject' && value.trim().length < 2) ||
                    (action === 'picture' && !value)
                  }
                  onClick={() => setStep(3)}
                >
                  Próximo
                </Button>
              </div>
            </div>
          ) : null}
          {step === 3 ? (
            <div className="mt-5 space-y-4">
              <div className="overflow-hidden rounded-2xl border">
                <div className="bg-primary/5 flex items-center gap-3 border-b p-4">
                  <span className="bg-primary/10 text-primary flex size-10 items-center justify-center rounded-xl">
                    <ActionIcon action={action} />
                  </span>
                  <div>
                    <p className="text-muted-foreground text-xs">
                      Confira antes de confirmar
                    </p>
                    <h3 className="mt-1 font-semibold">
                      {actionLabel[action]}
                    </h3>
                  </div>
                </div>
                <dl className="space-y-4 p-4 text-sm">
                  <div>
                    <dt className="text-muted-foreground text-xs">
                      Número de WhatsApp
                    </dt>
                    <dd className="mt-1 font-medium">
                      {selectedChannel?.label}
                      {selectedChannel?.phone
                        ? ` · ${selectedChannel.phone}`
                        : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">Grupo</dt>
                    <dd className="mt-1 font-medium break-words">
                      {chosenGroup?.subject}
                    </dd>
                  </div>
                  {value && action !== 'picture' && (
                    <div>
                      <dt className="text-muted-foreground text-xs">
                        Novo conteúdo
                      </dt>
                      <dd className="bg-muted/20 mt-2 rounded-xl border p-3 break-words whitespace-pre-wrap">
                        {value}
                      </dd>
                    </div>
                  )}
                  {action === 'picture' && value && (
                    <div>
                      <dt className="text-muted-foreground text-xs">
                        Nova foto
                      </dt>
                      <dd className="mt-2">
                        <img
                          src={value}
                          alt="Nova foto do grupo"
                          className="size-24 rounded-2xl border object-cover"
                        />
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ['now', 'Executar assim que possível'],
                    ['later', 'Agendar data e hora'],
                  ] as const
                ).map(([id, label]) => (
                  <label
                    key={id}
                    className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${when === id ? 'border-primary' : 'border-border'}`}
                  >
                    <input
                      type="radio"
                      checked={when === id}
                      onChange={() => setWhen(id)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              {when === 'later' ? (
                <label className="block text-sm">
                  <CalendarClock className="mr-1 inline size-4" />
                  Data e hora
                  <Input
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={(event) => setScheduledAt(event.target.value)}
                    className="mt-1"
                  />
                </label>
              ) : null}
              <div className="flex justify-between">
                <Button variant="outline" onClick={() => setStep(2)}>
                  Voltar
                </Button>
                <Button
                  disabled={
                    busy ||
                    (when === 'later' &&
                      (!scheduledAt || Date.parse(scheduledAt) <= Date.now()))
                  }
                  onClick={() => void submit()}
                >
                  {busy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  {when === 'now' ? 'Executar' : 'Agendar ação'}
                </Button>
              </div>
            </div>
          ) : null}
          {!canSchedule ? (
            <p className="text-muted-foreground mt-4 text-sm">
              Somente administradores podem programar alterações.
            </p>
          ) : null}
        </section>
      )}
      <section className="border-border bg-card rounded-xl border">
        <div className="border-border flex items-center justify-between border-b p-4">
          <h2 className="font-semibold">Programação e resultados</h2>
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            <RefreshCw className="size-4" />
            Atualizar
          </Button>
        </div>
        <div className="flex flex-wrap gap-2 border-b p-4">
          {[
            ['all', 'Todas'],
            ['active', 'Programadas e ativas'],
            ['history', 'Histórico'],
          ].map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={
                'rounded-full border px-3 py-1.5 text-xs font-medium ' +
                (filter === id
                  ? 'border-primary/30 bg-primary/10 text-primary'
                  : 'text-muted-foreground hover:bg-muted')
              }
            >
              {label}
            </button>
          ))}
        </div>
        {visibleRows.length === 0 ? (
          <p className="text-muted-foreground p-5 text-sm">
            Nenhuma automação de grupo programada.
          </p>
        ) : (
          <div className="divide-border divide-y">
            {visibleRows.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-start gap-3 p-4 text-sm sm:p-5"
              >
                <span className="bg-primary/10 text-primary flex size-10 items-center justify-center rounded-xl">
                  <ActionIcon action={row.action} />
                </span>
                <div className="min-w-0 flex-1">
                  <strong className="block break-words">
                    {actionLabel[row.action]} · {row.group_subject}
                  </strong>
                  <span className="text-muted-foreground text-xs">
                    {new Date(row.scheduled_at).toLocaleString('pt-BR')} ·{' '}
                    {channels.find((item) => item.id === row.sender_channel_id)
                      ?.label ?? 'Número conectado'}
                  </span>
                  {row.error_message ? (
                    <p className="text-destructive mt-1 text-xs">
                      {row.error_message}
                    </p>
                  ) : null}
                  {row.result ? (
                    <p className="text-primary mt-1 text-xs break-all">
                      {row.result}
                    </p>
                  ) : null}
                </div>
                <span
                  className={
                    'rounded-full px-2.5 py-1 text-xs font-medium ' +
                    (groupStatusClasses[row.status] || 'bg-muted')
                  }
                >
                  {statusLabel[row.status] ?? row.status}
                </span>
                {row.status === 'scheduled' && canSchedule ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Cancelar ação"
                    onClick={() => void cancel(row.id)}
                  >
                    <X className="size-4" />
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

const actionIcons = {
  subject: Pencil,
  description: FileText,
  picture: ImagePlus,
  announcement: LockKeyhole,
  not_announcement: MessageCircle,
  invite: Link2,
  revoke_invite: RotateCcw,
};
function ActionIcon({ action }: { action: GroupAction }) {
  const Icon = actionIcons[action];
  return <Icon className="size-4" />;
}
