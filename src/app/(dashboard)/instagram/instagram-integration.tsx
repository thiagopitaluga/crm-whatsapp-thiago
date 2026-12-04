'use client';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/hooks/use-auth';
type Channel = {
  id: string;
  username: string;
  instagram_id: string;
  token_expires_at: string | null;
  lead_pipeline_id: string | null;
  lead_stage_id: string | null;
  is_connected: boolean;
};
export function InstagramIntegration({
  returnTo = 'instagram',
}: { returnTo?: 'instagram' | 'connections' } = {}) {
  const { accountId } = useAuth();
  const dirty = useRef(new Set<string>());
  const updates = useRef<BroadcastChannel | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [pipelines, setPipelines] = useState<
    {
      id: string;
      name: string;
      pipeline_stages: { id: string; name: string; position: number }[];
    }[]
  >([]);
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [configured, setConfigured] = useState(false);
  const [webhookConfigured, setWebhookConfigured] = useState(true);
  const [canManage, setCanManage] = useState(false);
  const [automationEnabled, setAutomationEnabled] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('connection');
    if (!accountId) return;
    dirty.current.clear();
    const controller = new AbortController();
    let inFlight = false;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      return fetch('/api/instagram/channels', {
        signal: controller.signal,
        cache: 'no-store',
      })
        .then(async (r) => {
          if (!r.ok) throw new Error('Não foi possível carregar os perfis.');
          return r.json();
        })
        .then((data) => {
          if (controller.signal.aborted) return;
          setChannels((previous) =>
            (data.channels as Channel[]).map((channel) =>
              dirty.current.has(channel.id)
                ? (previous.find((c) => c.id === channel.id) ?? channel)
                : channel
            )
          );
          setPipelines(data.pipelines ?? []);
          setConfigured(data.configured);
          setWebhookConfigured(data.webhookConfigured !== false);
          setCanManage(data.canManage);
          setAutomationEnabled(data.automationEnabled);
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        })
        .finally(() => {
          inFlight = false;
        });
    };
    void load().then(() => {
      if (controller.signal.aborted) return;
      if (result === 'connected') {
        setStatus('Perfil conectado.');
        updates.current?.postMessage('changed');
      }
      if (result === 'cancelled') setStatus('Autorização cancelada.');
      if (result === 'already-linked')
        setError(
          'Este perfil do Instagram já está conectado a outra conta organizacional do Organizap. Entre na conta original ou conecte outro perfil. A conexão existente foi preservada.'
        );
      if (result === 'error')
        setError(
          'A conexão não foi concluída. Verifique a configuração e tente novamente.'
        );
      if (result === 'not-configured')
        setError(
          'O aplicativo do Instagram ainda precisa ser configurado no servidor.'
        );
    });
    const onFocus = () => void load();
    const visibility = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', visibility);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 30000);
    if (typeof BroadcastChannel !== 'undefined') {
      updates.current = new BroadcastChannel(
        'organizap-instagram-' + accountId
      );
      updates.current.onmessage = onFocus;
    }
    return () => {
      controller.abort();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', visibility);
      clearInterval(timer);
      updates.current?.close();
      updates.current = null;
    };
  }, [accountId]);
  async function save(channel: Channel) {
    setSaving(channel.id);
    setError('');
    setStatus('');
    try {
      const r = await fetch('/api/instagram/channels', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: channel.id,
          pipelineId: channel.lead_pipeline_id,
          stageId: channel.lead_stage_id,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw Error(data.error);
      dirty.current.delete(channel.id);
      updates.current?.postMessage('changed');
      setStatus('Destino dos novos leads salvo.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Falha ao salvar.');
    } finally {
      setSaving('');
    }
  }
  async function disconnect(channel: Channel) {
    if (
      !window.confirm(
        `Desconectar @${channel.username} do Organizap? O acesso será revogado, mas as conversas e o histórico continuarão salvos.`
      )
    )
      return;
    setSaving(channel.id);
    setError('');
    setStatus('');
    try {
      const response = await fetch('/api/instagram/channels', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: channel.id }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || 'Não foi possível desconectar.');
      setChannels((items) =>
        items.map((item) =>
          item.id === channel.id ? { ...item, is_connected: false } : item
        )
      );
      dirty.current.delete(channel.id);
      updates.current?.postMessage('changed');
      setStatus(
        `@${channel.username} desconectado. O histórico foi preservado.`
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Falha ao desconectar o perfil.'
      );
    } finally {
      setSaving('');
    }
  }
  return (
    <section className="border-border bg-card space-y-4 rounded-xl border p-5">
      <div>
        <h2 className="font-semibold">Perfis do Instagram</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Conecte contas comerciais ou de criador para receber e responder
          mensagens nesta empresa. O Instagram pedirá um novo login para você
          escolher o perfil.
        </p>
      </div>
      {canManage && configured ? (
        <a
          className="bg-primary text-primary-foreground inline-block rounded-lg px-4 py-2 text-sm"
          href={'/api/instagram/connect?from=' + returnTo}
        >
          {channels.length ? 'Conectar outro perfil' : 'Conectar perfil'}
        </a>
      ) : (
        <p className="text-muted-foreground text-sm">
          {configured
            ? 'Um administrador pode conectar o perfil.'
            : 'Aguardando configuração do aplicativo do Instagram no servidor.'}
        </p>
      )}
      <p className="text-muted-foreground text-sm">
        Automações:{' '}
        {automationEnabled
          ? 'habilitadas no servidor'
          : 'aguardando configuração e validação da conexão'}
        .
      </p>
      {configured && !webhookConfigured && (
        <p role="status" className="text-muted-foreground text-sm">
          Você já pode conectar o perfil. O recebimento de novas mensagens ainda
          depende da configuração do webhook do Instagram no servidor e no Meta.
        </p>
      )}
      {channels.length ? (
        channels.map((channel) => (
          <div
            key={channel.id}
            className="border-border rounded-lg border p-3 text-sm"
          >
            <strong>@{channel.username}</strong>
            <span
              className={`ml-2 rounded-full px-2 py-0.5 text-xs ${channel.is_connected ? 'bg-emerald-500/10 text-emerald-500' : 'bg-muted text-muted-foreground'}`}
            >
              {channel.is_connected ? 'Conectado' : 'Desconectado'}
            </span>
            <p className="text-muted-foreground">ID {channel.instagram_id}</p>
            {channel.is_connected && channel.token_expires_at && (
              <p className="text-muted-foreground">
                Autorização válida até{' '}
                {new Date(channel.token_expires_at).toLocaleDateString('pt-BR')}
              </p>
            )}
            <div className="mt-4 space-y-3 border-t pt-4">
              <h3 className="font-medium">Entrada de leads no Kanban</h3>
              <p className="text-muted-foreground text-xs">
                Escolha onde os novos leads que enviarem um Direct entrarão.
                Negócios já existentes mantêm a etapa atual.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span>Funil</span>
                  <select
                    aria-label={'Funil de @' + channel.username}
                    disabled={!canManage || !channel.is_connected || !!saving}
                    value={channel.lead_pipeline_id ?? ''}
                    className="bg-background w-full rounded-lg border p-2"
                    onChange={(e) => {
                      dirty.current.add(channel.id);
                      setChannels((items) =>
                        items.map((c) =>
                          c.id === channel.id
                            ? {
                                ...c,
                                lead_pipeline_id: e.target.value || null,
                                lead_stage_id: null,
                              }
                            : c
                        )
                      );
                    }}
                  >
                    <option value="">Não criar negócio automaticamente</option>
                    {pipelines.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span>Etapa de entrada</span>
                  <select
                    aria-label={'Etapa de @' + channel.username}
                    disabled={
                      !canManage ||
                      !channel.is_connected ||
                      !channel.lead_pipeline_id ||
                      !!saving
                    }
                    value={channel.lead_stage_id ?? ''}
                    className="bg-background w-full rounded-lg border p-2"
                    onChange={(e) => {
                      dirty.current.add(channel.id);
                      setChannels((items) =>
                        items.map((c) =>
                          c.id === channel.id
                            ? { ...c, lead_stage_id: e.target.value || null }
                            : c
                        )
                      );
                    }}
                  >
                    <option value="">Selecione uma etapa</option>
                    {[
                      ...(pipelines.find(
                        (p) => p.id === channel.lead_pipeline_id
                      )?.pipeline_stages ?? []),
                    ]
                      .sort((a, b) => a.position - b.position)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </label>
              </div>
              {canManage && channel.is_connected && (
                <button
                  disabled={
                    !!saving ||
                    (!!channel.lead_pipeline_id && !channel.lead_stage_id)
                  }
                  onClick={() => void save(channel)}
                  className="bg-primary text-primary-foreground rounded-lg px-4 py-2 disabled:opacity-50"
                >
                  {saving === channel.id
                    ? 'Salvando…'
                    : 'Salvar destino dos leads'}
                </button>
              )}
              {canManage && (
                <div className="flex flex-wrap gap-2">
                  {channel.is_connected ? (
                    <button
                      type="button"
                      disabled={!!saving}
                      onClick={() => void disconnect(channel)}
                      className="border-destructive/40 text-destructive rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
                    >
                      {saving === channel.id
                        ? 'Desconectando…'
                        : 'Desconectar perfil'}
                    </button>
                  ) : (
                    <a
                      className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm"
                      href={'/api/instagram/connect?from=' + returnTo}
                    >
                      Reconectar perfil
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        ))
      ) : (
        <p className="text-muted-foreground text-sm">
          Nenhum perfil conectado.
        </p>
      )}
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
