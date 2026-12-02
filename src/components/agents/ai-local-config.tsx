'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Monitor,
  Cloud,
  Download,
  RefreshCw,
  Loader2,
  CheckCircle2,
  Unplug,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardHeader,
  CardContent,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
type Connection = {
  id: string;
  label: string;
  models: { name: string }[];
  last_seen_at: string | null;
};
type State = {
  connections: Connection[];
  enabled: boolean;
  connection_id: string;
  model: string;
  fallback_enabled: boolean;
  crm_enabled: boolean;
  has_cloud_key: boolean;
  cloud_provider?: string;
  cloud_model?: string;
};
const field =
  'border-input bg-background mt-2 h-10 w-full rounded-lg border px-3 text-sm disabled:opacity-50';
export function AiLocalConfig({
  disabled,
  onSaved,
}: {
  disabled: boolean;
  onSaved: () => void;
}) {
  const [state, setState] = useState<State | null>(null),
    [error, setError] = useState('');
  const [connection, setConnection] = useState(''),
    [model, setModel] = useState(''),
    [fallback, setFallback] = useState(false);
  const [label, setLabel] = useState('Meu computador'),
    [busy, setBusy] = useState('');
  const [crmEnabled, setCrmEnabled] = useState(false);
  const refresh = useCallback(async (hydrate = false, signal?: AbortSignal) => {
    const response = await fetch('/api/ai/local', {
      cache: 'no-store',
      signal,
    });
    const data = await response.json();
    if (!response.ok)
      throw new Error(
        data.error ?? 'Não foi possível carregar a conexão local.'
      );
    setState(data);
    setError('');
    if (hydrate) {
      setConnection(data.connection_id || data.connections[0]?.id || '');
      setModel(data.model || '');
      setFallback(data.fallback_enabled);
      setCrmEnabled(data.crm_enabled);
    }
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    void refresh(true, abort.signal).catch((error) => {
      if (!abort.signal.aborted) setError(error.message);
    });
    const timer = setInterval(() => {
      if (!document.hidden) void refresh(false, abort.signal).catch(() => {});
    }, 15000);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [refresh]);
  const current = state?.connections.find((c) => c.id === connection);
  const online =
    !!current?.last_seen_at &&
    Date.now() - Date.parse(current.last_seen_at) < 75000;
  const pickedModel = model || current?.models[0]?.name || '';
  async function create() {
    setBusy('create');
    try {
      const response = await fetch('/api/ai/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const url = URL.createObjectURL(
        new Blob(['\ufeff' + data.installer], {
          type: 'text/plain;charset=utf-8',
        })
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Instalar-Organizap-Ollama.ps1';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      await refresh();
      setConnection(data.connection.id);
      setModel('');
      toast.success(
        'Instalador baixado. Execute-o no computador em que o Ollama está instalado.'
      );
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha ao criar conector.'
      );
    } finally {
      setBusy('');
    }
  }
  async function action(action: 'test' | 'enable' | 'disable' | 'revoke') {
    if (
      action === 'revoke' &&
      !window.confirm(
        'Desconectar este computador? O acesso do conector será revogado.'
      )
    )
      return;
    setBusy(action);
    try {
      const response = await fetch('/api/ai/local', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          connection_id: connection,
          model: pickedModel,
          fallback_enabled: fallback,
          crm_enabled: crmEnabled,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      await refresh(action === 'revoke');
      if (action === 'enable' || action === 'disable' || action === 'revoke') {
        onSaved();
        window.dispatchEvent(new CustomEvent('crm-ai-control-updated'));
      }
      toast.success(
        action === 'test'
          ? `Ollama respondeu em ${(data.elapsed_ms / 1000).toFixed(1)}s.`
          : action === 'enable'
            ? 'Ollama definido como motor principal. Os controles de ativação foram preservados.'
            : action === 'disable'
              ? 'IA configurada para usar o provedor na nuvem.'
              : 'Computador desconectado.'
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível alterar a conexão.'
      );
    } finally {
      setBusy('');
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Monitor className="text-primary size-4" />
          Ollama no seu computador
        </CardTitle>
        <CardDescription>
          O CRM continua no servidor. Seu computador executa o modelo local por
          uma conexão privada de saída.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : !state ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Carregando conexão…
          </p>
        ) : (
          <>
            <div className="bg-muted/30 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                {state.enabled ? (
                  <Monitor className="text-primary size-4" />
                ) : (
                  <Cloud className="size-4" />
                )}
                {state.enabled
                  ? state.crm_enabled
                    ? 'Motor principal: Ollama local'
                    : 'Ollama no chat · nuvem no CRM'
                  : 'Motor principal: nuvem'}
              </div>
              {state.enabled && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled || !!busy}
                  onClick={() => void action('disable')}
                >
                  Usar somente nuvem
                </Button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
              <label className="text-sm font-medium">
                Nome do computador
                <input
                  className={field}
                  value={label}
                  maxLength={80}
                  onChange={(e) => setLabel(e.target.value)}
                  disabled={disabled || !!busy}
                />
              </label>
              <Button
                className="self-end"
                variant="outline"
                disabled={disabled || !!busy || !label.trim()}
                onClick={() => void create()}
              >
                {busy === 'create' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Download className="size-4" />
                )}
                Conectar computador
              </Button>
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">
              O instalador precisa de Ollama e Node.js no PC. Execute o arquivo
              baixado com o PowerShell. O conector iniciará no seu próximo login
              do Windows. O arquivo conecta o computador à sua conta; não
              compartilhe.
            </p>
            {!!state.connections.length && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm font-medium">
                    Computador
                    <select
                      className={field}
                      value={connection}
                      disabled={disabled || !!busy}
                      onChange={(e) => {
                        setConnection(e.target.value);
                        setModel('');
                      }}
                    >
                      <option value="">Selecione</option>
                      {state.connections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-sm font-medium">
                    Modelo instalado
                    <select
                      className={field}
                      value={pickedModel}
                      disabled={disabled || !!busy}
                      onChange={(e) => setModel(e.target.value)}
                    >
                      {!current?.models.length && (
                        <option value="">Aguardando o Ollama</option>
                      )}
                      {current?.models.map((m) => (
                        <option key={m.name} value={m.name}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p
                  className={`flex items-center gap-2 text-xs ${online ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'}`}
                >
                  <span
                    className={`size-2 rounded-full ${online ? 'bg-emerald-500' : 'bg-muted-foreground/50'}`}
                  />
                  {online
                    ? 'Computador online'
                    : 'Computador offline ou aguardando instalação'}
                  <button
                    aria-label="Atualizar conexão do Ollama"
                    title="Atualizar conexão"
                    className="hover:bg-muted ml-auto rounded p-1"
                    onClick={() =>
                      void refresh().catch(() =>
                        toast.error('Não foi possível atualizar.')
                      )
                    }
                  >
                    <RefreshCw className="size-3.5" />
                  </button>
                </p>
                <label className="flex items-start gap-3 rounded-xl border p-3 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary mt-0.5"
                    checked={fallback}
                    onChange={(e) => setFallback(e.target.checked)}
                    disabled={disabled || !!busy || !state.has_cloud_key}
                  />
                  <span>
                    <span className="font-medium">
                      Usar a nuvem quando o computador não concluir
                    </span>
                    <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                      {state.has_cloud_key
                        ? `Usa ${state.cloud_provider === 'anthropic' ? 'Anthropic' : 'OpenAI'} (${state.cloud_model}) se o PC estiver offline, ocupado, demorar ou o histórico ultrapassar o limite local. Essas chamadas geram consumo na sua chave.`
                        : 'Cadastre uma chave no painel de provedor e chave para habilitar esta alternativa.'}
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-3 rounded-xl border p-3 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary mt-0.5"
                    checked={crmEnabled}
                    onChange={(e) => setCrmEnabled(e.target.checked)}
                    disabled={disabled || !!busy}
                  />
                  <span>
                    <span className="font-medium">
                      Usar Ollama também nas análises e automações
                    </span>
                    <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                      Avançado. Habilite depois de validar a qualidade do modelo
                      para temperatura, classificação e decisões do CRM.
                      Desligado, essas funções continuam usando o provedor na
                      nuvem.
                    </span>
                  </span>
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={disabled || !!busy || !online || !pickedModel}
                    onClick={() => void action('test')}
                  >
                    {busy === 'test' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="size-4" />
                    )}
                    Testar Ollama
                  </Button>
                  <Button
                    disabled={disabled || !!busy || !online || !pickedModel}
                    onClick={() => void action('enable')}
                  >
                    {busy === 'enable' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Monitor className="size-4" />
                    )}
                    {state.enabled
                      ? 'Salvar conexão local'
                      : 'Usar Ollama como principal'}
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label="Desconectar computador"
                    title="Desconectar computador"
                    disabled={disabled || !!busy || !current}
                    onClick={() => void action('revoke')}
                  >
                    <Unplug className="size-4" />
                  </Button>
                </div>
              </>
            )}
            <p className="text-muted-foreground text-xs leading-relaxed">
              Mantenha o PC ligado, conectado e sem suspender. Velocidade e
              qualidade dependem do modelo e do computador. Teste os resultados
              antes de ativar respostas ou ações automáticas. Áudios e busca
              semântica continuam usando as integrações específicas já
              configuradas.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
