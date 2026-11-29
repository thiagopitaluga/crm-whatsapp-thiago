'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Settings2,
  Smartphone,
  Sparkles,
  UsersRound,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan } from '@/hooks/use-can';
import { GroupSelection } from '@/components/groups/group-selection';
import { GroupOverview } from '@/components/groups/group-overview';
import { GroupBroadcastWizard } from '@/components/groups/group-broadcast-wizard';
import { GroupBroadcastHistory } from '@/components/groups/group-broadcast-history';
import type {
  WorkspaceGroup as Group,
  GroupAudience as Audience,
  GroupChannel as Channel,
  WorkspaceBroadcast as Broadcast,
  GroupAutomation,
} from '@/lib/whatsapp/group-workspace';
import { GroupMonitorPanel } from './group-monitor-panel';
import { GroupActionsPanel } from './group-actions-panel';
type Template = { id: string; name: string; message_text: string };
type Settings = {
  daily_group_cap: number;
  min_interval_ms: number;
  pause_on_error: boolean;
};
export default function GroupsPage() {
  const canSchedule = useCan('edit-settings');
  const [groups, setGroups] = useState<Group[]>([]),
    [channels, setChannels] = useState<Channel[]>([]);
  const [senderChannelId, setSenderChannelId] = useState('');
  const [activeTab, setActiveTab] = useState<
    'overview' | 'groups' | 'broadcasts' | 'automations' | 'insights'
  >('overview');
  const [composing, setComposing] = useState(false),
    [broadcasts, setBroadcasts] = useState<Broadcast[]>([]),
    [automations, setAutomations] = useState<GroupAutomation[]>([]);
  const [schedulerEnabled, setSchedulerEnabled] = useState(false),
    [audiences, setAudiences] = useState<Audience[]>([]),
    [templates, setTemplates] = useState<Template[]>([]);
  const [settings, setSettings] = useState<Settings>({
    daily_group_cap: 100,
    min_interval_ms: 1500,
    pause_on_error: true,
  });
  const [memberToolsAvailable, setMemberToolsAvailable] = useState(false),
    [loading, setLoading] = useState(true),
    [refreshing, setRefreshing] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set()),
    [exportingGroup, setExportingGroup] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null),
    [deletingId, setDeletingId] = useState<string | null>(null),
    [expandedId, setExpandedId] = useState<string | null>(null);
  const [draftSource, setDraftSource] = useState<Broadcast | undefined>(),
    [draftGroups, setDraftGroups] = useState<string[]>([]),
    [draftKey, setDraftKey] = useState('new');
  const loadSequence = useRef(0);
  function changeChannel(id: string) {
    setSenderChannelId(id);
    setGroups([]);
    setSelected(new Set());
  }
  const load = useCallback(
    async (withDirectory = false) => {
      const sequence = ++loadSequence.current;
      setRefreshing(true);
      try {
        const [
          groupResponse,
          broadcastResponse,
          centerResponse,
          channelResponse,
          actionResponse,
        ] = await Promise.all([
          fetch(
            `/api/whatsapp/groups?${new URLSearchParams({ ...(senderChannelId ? { channel_id: senderChannelId } : {}), ...(withDirectory ? { refresh: '1' } : {}) })}`,
            { cache: 'no-store' }
          ),
          fetch('/api/whatsapp/group-broadcasts', { cache: 'no-store' }),
          fetch('/api/whatsapp/group-center', { cache: 'no-store' }),
          fetch('/api/whatsapp/evolution-campaigns/channels', {
            cache: 'no-store',
          }),
          fetch('/api/whatsapp/groups/actions', { cache: 'no-store' }),
        ]);
        const groupData = (await groupResponse.json()) as {
          groups?: Group[];
          admin_filter_available?: boolean;
          member_tools_available?: boolean;
          error?: string;
          warning?: string;
        };
        const broadcastData = (await broadcastResponse.json()) as {
          broadcasts?: Broadcast[];
          scheduler_enabled?: boolean;
          error?: string;
        };
        const centerData = (await centerResponse.json()) as {
          audiences?: Audience[];
          templates?: Template[];
          settings?: Settings;
          error?: string;
        };
        const channelData = (await channelResponse.json()) as {
          channels?: Channel[];
        };
        const actionData = (await actionResponse.json()) as {
          actions?: GroupAutomation[];
          error?: string;
        };
        if (sequence !== loadSequence.current) return;
        if (!actionResponse.ok)
          throw new Error(
            actionData.error || 'Não foi possível carregar as automações.'
          );
        setAutomations(actionData.actions || []);
        if (!broadcastResponse.ok)
          throw new Error(
            broadcastData.error ?? 'Não foi possível carregar os agendamentos.'
          );
        if (!centerResponse.ok)
          throw new Error(
            centerData.error ?? 'Não foi possível carregar as preferências.'
          );
        if (groupResponse.ok) setGroups(groupData.groups ?? []);
        if (channelResponse.ok) setChannels(channelData.channels ?? []);
        setMemberToolsAvailable(
          groupResponse.ok && groupData.member_tools_available === true
        );
        setBroadcasts(broadcastData.broadcasts ?? []);
        setSchedulerEnabled(broadcastData.scheduler_enabled === true);
        setAudiences(centerData.audiences ?? []);
        setTemplates(centerData.templates ?? []);
        if (centerData.settings) setSettings(centerData.settings);
        setError(
          groupResponse.ok
            ? (groupData.warning ?? null)
            : (groupData.error ??
                'Conecte o WhatsApp por QR para atualizar a lista de grupos.')
        );
        if (withDirectory) {
          if (groupResponse.ok && !groupData.warning)
            toast.success('Lista de grupos atualizada pelo WhatsApp.');
          else
            toast.info(
              groupData.warning ??
                groupData.error ??
                'Não foi possível atualizar a lista agora.'
            );
        }
      } catch (loadError) {
        if (sequence !== loadSequence.current) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : 'Não foi possível carregar os grupos.'
        );
      } finally {
        if (sequence === loadSequence.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [senderChannelId]
  );

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    let cancelled = false;
    const refreshActivity = async () => {
      try {
        const [b, a] = await Promise.all([
          fetch('/api/whatsapp/group-broadcasts', { cache: 'no-store' }),
          fetch('/api/whatsapp/groups/actions', { cache: 'no-store' }),
        ]);
        if (!b.ok || !a.ok) return;
        const [broadcastData, actionData] = await Promise.all([
          b.json(),
          a.json(),
        ]);
        if (!cancelled) {
          setBroadcasts(broadcastData.broadcasts || []);
          setAutomations(actionData.actions || []);
        }
      } catch {
        /* Keep the latest successfully loaded schedule on transient failures. */
      }
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshActivity();
    }, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  async function saveCenter(body: Record<string, unknown>, success: string) {
    try {
      const response = await fetch('/api/whatsapp/group-center', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(data.error ?? 'Não foi possível salvar.');
      toast.success(success);
      await load();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível salvar.'
      );
    }
  }
  function editGroup(group: Group) {
    const folder = window.prompt(
      'Categoria deste grupo (opcional):',
      group.folder ?? ''
    );
    if (folder === null) return;
    const labels = window.prompt(
      'Etiquetas separadas por vírgula:',
      (group.labels ?? []).join(', ')
    );
    if (labels === null) return;
    void saveCenter(
      {
        action: 'group',
        group_jid: group.group_jid,
        folder,
        labels: labels
          .split(',')
          .map((label) => label.trim())
          .filter(Boolean),
      },
      'Grupo organizado.'
    );
  }
  async function exportParticipants(group: Group) {
    if (!canSchedule || !memberToolsAvailable || !group.is_admin) return;
    setExportingGroup(group.group_jid);
    try {
      const response = await fetch('/api/whatsapp/groups/participants', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          group_jid: group.group_jid,
          channel_id: senderChannelId || null,
        }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error ?? 'Não foi possível exportar o grupo.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      const slug =
        group.subject
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 50) || 'grupo';
      link.href = url;
      link.download = `participantes-${slug}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      const unavailable = Number(
        response.headers.get('x-unavailable-phones') ?? 0
      );
      toast.success(
        unavailable > 0
          ? `Lista exportada. ${unavailable} participante(s) sem número disponível no WhatsApp.`
          : 'Lista de participantes exportada.'
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível exportar o grupo.'
      );
    } finally {
      setExportingGroup(null);
    }
  }

  function resetForm() {
    setEditingId(null);
    setDraftSource(undefined);
    setDraftGroups([]);
    setDraftKey(crypto.randomUUID());
  }
  function startEdit(broadcast: Broadcast) {
    setDraftSource(broadcast);
    setDraftGroups([]);
    setDraftKey(crypto.randomUUID());
    setEditingId(broadcast.id);
    if ((broadcast.sender_channel_id || '') !== senderChannelId)
      changeChannel(broadcast.sender_channel_id || '');
    setActiveTab('broadcasts');
    setComposing(true);
  }
  function duplicateBroadcast(broadcast: Broadcast) {
    startEdit(broadcast);
    setEditingId(null);
  }

  async function deleteBroadcast(broadcast: Broadcast) {
    if (
      !canSchedule ||
      !window.confirm(
        `Excluir o disparo “${broadcast.name}”? O histórico deste disparo será removido. Esta ação não pode ser desfeita.`
      )
    )
      return;
    setDeletingId(broadcast.id);
    try {
      const response = await fetch(
        `/api/whatsapp/group-broadcasts/${broadcast.id}`,
        { method: 'DELETE' }
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(data.error ?? 'Não foi possível excluir o disparo.');
      if (editingId === broadcast.id) resetForm();
      toast.success('Disparo excluído.');
      await load();
    } catch (deleteError) {
      toast.error(
        deleteError instanceof Error
          ? deleteError.message
          : 'Não foi possível excluir o disparo.'
      );
    } finally {
      setDeletingId(null);
    }
  }

  async function retryFailed(broadcast: Broadcast) {
    if (
      !canSchedule ||
      !window.confirm(
        `Reenviar somente aos grupos com falha confirmada em “${broadcast.name}”?`
      )
    )
      return;
    try {
      const response = await fetch(
        `/api/whatsapp/group-broadcasts/${broadcast.id}/retry`,
        { method: 'POST' }
      );
      const data = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(data.error ?? 'Não foi possível reenviar.');
      toast.success('Reenvio dos grupos com falha colocado na fila.');
      await load();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível reenviar.'
      );
    }
  }

  if (loading)
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="text-primary size-6 animate-spin" />
      </div>
    );
  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="bg-primary/10 text-primary flex size-11 items-center justify-center rounded-2xl">
            <UsersRound className="size-5" />
          </span>
          <div>
            <h1 className="text-xl font-semibold">Grupos do WhatsApp</h1>
            <p className="text-muted-foreground mt-1 text-xs">
              Grupos, mensagens e automações em um só lugar.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label="Atualizar grupos e programação"
            disabled={refreshing}
            onClick={() => void load(true)}
          >
            <RefreshCw
              className={refreshing ? 'size-4 animate-spin' : 'size-4'}
            />
          </Button>
          {canSchedule && !composing && activeTab === 'overview' && (
            <Button
              onClick={() => {
                resetForm();
                setActiveTab('broadcasts');
                setComposing(true);
              }}
            >
              <Plus className="size-4" />
              Adicionar disparo
            </Button>
          )}
        </div>
      </header>
      <nav
        aria-label="Seções de grupos"
        className="bg-card grid grid-cols-2 gap-2 rounded-2xl border p-2 sm:grid-cols-3 lg:grid-cols-5"
      >
        {(
          [
            ['overview', 'Visão geral', LayoutDashboard],
            ['groups', 'Grupos', UsersRound],
            ['broadcasts', 'Disparos', Send],
            ['automations', 'Automações', Settings2],
            ['insights', 'Análise com IA', Sparkles],
          ] as const
        ).map(([id, title, Icon]) => (
          <button
            type="button"
            key={id}
            disabled={composing && id !== 'broadcasts'}
            title={
              composing && id !== 'broadcasts'
                ? 'Conclua ou cancele o disparo em edição.'
                : undefined
            }
            aria-current={activeTab === id ? 'page' : undefined}
            onClick={() => setActiveTab(id)}
            className={
              'flex min-h-14 min-w-0 items-center gap-2.5 rounded-xl border px-3 text-left text-xs font-semibold transition-colors disabled:opacity-40 sm:text-sm ' +
              (activeTab === id
                ? 'border-primary/25 bg-primary/10 text-primary'
                : 'text-muted-foreground hover:bg-muted/50 border-transparent')
            }
          >
            <Icon className="size-5 shrink-0" />
            {title}
          </button>
        ))}
      </nav>
      {['groups', 'automations', 'insights'].includes(activeTab) && (
        <div className="bg-card flex items-center gap-3 rounded-xl border p-3">
          <Smartphone className="text-primary size-5 shrink-0" />
          <label className="min-w-0 flex-1 space-y-1 text-xs font-medium">
            <span className="text-muted-foreground">Número de WhatsApp</span>
            <select
              aria-label="Número de WhatsApp para grupos"
              value={senderChannelId}
              onChange={(event) => changeChannel(event.target.value)}
              className="bg-background block h-10 w-full rounded-lg border px-3 text-sm"
            >
              <option value="">Conexão padrão da conta</option>
              {channels.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                  {item.phone ? ' · ' + item.phone : ''}
                  {item.status !== 'connected' ? ' · desconectado' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {error && (
        <p
          role="status"
          className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300"
        >
          {error}
        </p>
      )}
      {!schedulerEnabled && (
        <p className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-amber-700 dark:text-amber-300">
          O agendador está indisponível. Aguarde a ativação para confirmar novos
          disparos.
        </p>
      )}
      {activeTab === 'overview' && (
        <GroupOverview
          broadcasts={broadcasts}
          automations={automations}
          channels={channels}
          onOpen={(type, id, channelId) => {
            if (type === 'broadcast') {
              setExpandedId(id);
              setActiveTab('broadcasts');
            } else {
              changeChannel(channelId || '');
              setActiveTab('automations');
            }
          }}
        />
      )}
      {activeTab === 'groups' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Seus grupos</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                Filtre por administrador e salve seleções para reutilizar.
              </p>
            </div>
            {canSchedule && (
              <Button
                disabled={!selected.size}
                onClick={() => {
                  setDraftGroups([...selected]);
                  setDraftSource(undefined);
                  setEditingId(null);
                  setDraftKey(crypto.randomUUID());
                  setComposing(true);
                  setActiveTab('broadcasts');
                }}
              >
                <Send className="size-4" />
                Criar disparo ({selected.size})
              </Button>
            )}
          </div>
          <GroupSelection
            key={senderChannelId}
            groups={groups}
            selected={selected}
            onSelectionChange={setSelected}
            audiences={audiences}
            channelId={senderChannelId}
            canManage={canSchedule}
            loading={refreshing}
            onPresetSaved={() => void load()}
            onOrganize={editGroup}
            onExport={(group) => void exportParticipants(group)}
            exportingGroup={exportingGroup}
            canExport={memberToolsAvailable}
          />
        </div>
      )}
      {activeTab === 'broadcasts' &&
        (composing ? (
          <GroupBroadcastWizard
            key={draftKey}
            source={draftSource}
            editing={!!editingId}
            initialGroups={draftGroups}
            groups={groups}
            loadingGroups={refreshing}
            channels={channels}
            channelId={senderChannelId}
            onChannelChange={changeChannel}
            audiences={audiences}
            templates={templates}
            settings={settings}
            enabled={schedulerEnabled}
            onRefresh={() => void load()}
            onClose={() => {
              resetForm();
              setComposing(false);
            }}
            onSaved={() => {
              resetForm();
              setComposing(false);
              void load();
            }}
          />
        ) : (
          <>
            <GroupBroadcastHistory
              rows={broadcasts}
              channels={channels}
              canManage={canSchedule}
              expandedId={expandedId}
              onExpand={setExpandedId}
              onNew={() => {
                resetForm();
                setComposing(true);
              }}
              onEdit={startEdit}
              onDuplicate={duplicateBroadcast}
              onDelete={(row) => void deleteBroadcast(row)}
              onRetry={(row) => void retryFailed(row)}
              deletingId={deletingId}
            />
            {canSchedule && (
              <details className="bg-card rounded-2xl border">
                <summary className="text-muted-foreground cursor-pointer px-5 py-4 text-sm font-medium">
                  Limites de envio da conta
                </summary>
                <div className="flex flex-wrap items-end gap-4 border-t p-5">
                  <label className="space-y-2 text-xs">
                    <span>Máximo de grupos/dia</span>
                    <Input
                      type="number"
                      min={1}
                      max={300}
                      value={settings.daily_group_cap}
                      onChange={(event) =>
                        setSettings((current) => ({
                          ...current,
                          daily_group_cap: Number(event.target.value),
                        }))
                      }
                      className="w-32"
                    />
                  </label>
                  <label className="space-y-2 text-xs">
                    <span>Intervalo entre envios (ms)</span>
                    <Input
                      type="number"
                      min={1250}
                      max={10000}
                      step={250}
                      value={settings.min_interval_ms}
                      onChange={(event) =>
                        setSettings((current) => ({
                          ...current,
                          min_interval_ms: Number(event.target.value),
                        }))
                      }
                      className="w-36"
                    />
                  </label>
                  <label className="flex h-9 items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={settings.pause_on_error}
                      onChange={(event) =>
                        setSettings((current) => ({
                          ...current,
                          pause_on_error: event.target.checked,
                        }))
                      }
                    />
                    Pausar após erro
                  </label>
                  <Button
                    variant="outline"
                    onClick={() =>
                      void saveCenter(
                        { action: 'settings', ...settings },
                        'Limites atualizados.'
                      )
                    }
                  >
                    Salvar limites
                  </Button>
                </div>
              </details>
            )}
          </>
        ))}
      {activeTab === 'automations' && (
        <GroupActionsPanel
          key={senderChannelId}
          groups={groups}
          channels={channels}
          senderChannelId={senderChannelId}
          canSchedule={canSchedule && schedulerEnabled}
          onActionsChange={setAutomations}
        />
      )}
      {activeTab === 'insights' && (
        <GroupMonitorPanel key={senderChannelId} groups={groups} />
      )}
    </div>
  );
}
