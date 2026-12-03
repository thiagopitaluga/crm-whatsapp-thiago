'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  UserRound,
  Brain,
  Clock3,
  Shield,
  GraduationCap,
  Zap,
  Package,
  Radio,
  Lightbulb,
  BarChart3,
  Plus,
  Copy,
  Trash2,
  Loader2,
  MessageCircle,
  Settings2,
  KeyRound,
  Monitor,
  ArrowRight,
  ChevronRight,
} from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { AiPlayground } from '@/components/agents/ai-playground';
import { AgentTestLinks } from '@/components/agents/agent-test-links';
import { AiUsageCard } from '@/components/agents/ai-usage';
import { AiAutotraining } from '@/components/agents/ai-autotraining';
import { FunnelAssistant } from '@/components/agents/funnel-assistant';
import {
  AiConfig,
  type AiConfigSection,
} from '@/components/settings/ai-config';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';
import { cn } from '@/lib/utils';

type Agent = {
  id: string;
  name: string;
  is_default: boolean;
  is_active: boolean;
  auto_reply_enabled: boolean;
  channel_keys: string[];
  system_prompt?: string | null;
};
const groups: {
  label: string;
  items: {
    id: AiConfigSection;
    label: string;
    description: string;
    icon: typeof Bot;
    shared?: boolean;
  }[];
}[] = [
  {
    label: 'Conexão da conta',
    items: [
      {
        id: 'connection',
        label: 'Provedor e chave',
        description:
          'Conecte sua conta OpenAI ou Anthropic. Esta conexão é compartilhada por todos os agentes.',
        icon: KeyRound,
        shared: true,
      },
      {
        id: 'local',
        label: 'IA local · Ollama',
        description:
          'Conecte um computador, escolha o modelo local e acompanhe a conexão.',
        icon: Monitor,
        shared: true,
      },
    ],
  },
  {
    label: 'Perfil e atendimento',
    items: [
      {
        id: 'persona',
        label: 'Identidade e objetivo',
        description:
          'Defina quem é o agente, como se apresenta e o que precisa alcançar.',
        icon: UserRound,
      },
      {
        id: 'agents',
        label: 'Ativação e atendimento',
        description:
          'Escolha quando o agente responde e como encaminha o atendimento para uma pessoa.',
        icon: Bot,
      },
      {
        id: 'behavior',
        label: 'Comportamento',
        description:
          'Ajuste o contexto do negócio, o estilo e a forma de responder.',
        icon: Brain,
      },
      {
        id: 'channels',
        label: 'Canais de atendimento',
        description:
          'Selecione os números de WhatsApp atendidos por este agente.',
        icon: Radio,
      },
    ],
  },
  {
    label: 'Regras e inteligência',
    items: [
      {
        id: 'rules',
        label: 'Regras e limites',
        description:
          'Defina o que o agente pode fazer e quando deve pedir ajuda.',
        icon: Shield,
      },
      {
        id: 'crm',
        label: 'Qualificação e CRM',
        description:
          'Configure temperatura, resumo das conversas e ações automáticas no funil.',
        icon: Brain,
      },
      {
        id: 'followup',
        label: 'Follow-up',
        description:
          'Configure as retomadas de contato e os intervalos de acompanhamento.',
        icon: Clock3,
      },
      {
        id: 'triggers',
        label: 'Gatilhos e automações',
        description: 'Escolha as condições que disparam ações deste agente.',
        icon: Zap,
      },
    ],
  },
  {
    label: 'Conhecimento',
    items: [
      {
        id: 'training',
        label: 'Aprendizado e histórico',
        description:
          'Aprenda com conversas anteriores e revise os exemplos usados pelo agente.',
        icon: GraduationCap,
      },
      {
        id: 'products',
        label: 'Produtos e documentos',
        description:
          'Organize as informações e os documentos que a IA pode consultar.',
        icon: Package,
      },
    ],
  },
];
const sections = groups.flatMap((group) => group.items);

export default function AgentsPage() {
  const { accountId } = useAuth();
  return accountId ? (
    <AgentsWorkspace key={accountId} />
  ) : (
    <div className="flex h-64 items-center justify-center">
      <Loader2 className="size-5 animate-spin" aria-label="Carregando conta" />
    </div>
  );
}
function AgentsWorkspace() {
  const { accountRole } = useAuth();
  const canEdit = !!accountRole && canEditSettings(accountRole);
  const [tab, setTab] = useState('agents'),
    [section, setSection] = useState<AiConfigSection>('persona'),
    [visitedConfig, setVisitedConfig] = useState(false);
  const [agents, setAgents] = useState<Agent[]>([]),
    [selectedAgentId, setSelectedAgentId] = useState(''),
    [agentBusy, setAgentBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [loadError, setLoadError] = useState(''),
    [revision, setRevision] = useState(0);
  const selected = agents.find((agent) => agent.id === selectedAgentId);
  const activeSection = sections.find((item) => item.id === section)!;
  const refreshAgents = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/api/ai/agents', {
        cache: 'no-store',
        signal,
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error ?? 'Não foi possível carregar os agentes.');
      if (signal?.aborted) return;
      const next: Agent[] = Array.isArray(body.agents) ? body.agents : [];
      setAgents(next);
      setSelectedAgentId((current) =>
        next.some((agent) => agent.id === current)
          ? current
          : (next.find((agent) => agent.is_default)?.id ?? next[0]?.id ?? '')
      );
      setLoadError('');
    } catch (error) {
      if (!signal?.aborted)
        setLoadError(
          error instanceof Error
            ? error.message
            : 'Não foi possível carregar os agentes.'
        );
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void refreshAgents(controller.signal);
    return () => controller.abort();
  }, [refreshAgents]);
  const saved = () => {
    void refreshAgents();
  };
  function configure(id: AiConfigSection = 'persona', agentId?: string) {
    if (agentId) setSelectedAgentId(agentId);
    setSection(id);
    setVisitedConfig(true);
    setTab('configuration');
  }
  async function createAgent(sourceId?: string) {
    setAgentBusy(true);
    try {
      const source = agents.find((agent) => agent.id === sourceId);
      const response = await fetch('/api/ai/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: source
            ? `${source.name.slice(0, 58)} (cópia de teste)`
            : `Agente ${agents.length + 1}`,
          source_agent_id: source?.id,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      await refreshAgents();
      if (body.agent?.id) setSelectedAgentId(body.agent.id);
      if (source) setTab('test');
      else configure('persona');
      toast.success(
        source
          ? 'Cópia desativada criada. Teste antes de ativar.'
          : 'Agente criado. Comece pela identidade e objetivo.'
      );
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível criar o agente.'
      );
    } finally {
      setAgentBusy(false);
    }
  }
  async function deleteAgent() {
    if (
      !selected ||
      agents.length <= 1 ||
      !window.confirm(
        `Excluir o agente “${selected.name}”? Seus gatilhos também serão removidos.`
      )
    )
      return;
    setAgentBusy(true);
    try {
      const response = await fetch(`/api/ai/agents/${selected.id}`, {
        method: 'DELETE',
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      await refreshAgents();
      toast.success('Agente excluído.');
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível excluir o agente.'
      );
    } finally {
      setAgentBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="crm-page-title">Agentes de IA</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Crie seu agente, configure o atendimento e teste antes de ativar.
          </p>
        </div>
        <Link
          href="/assistant"
          className="text-primary inline-flex items-center gap-2 text-sm font-medium"
        >
          <MessageCircle className="size-4" />
          Conversar sobre o CRM
          <ArrowRight className="size-4" />
        </Link>
      </header>
      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value);
          if (value === 'configuration') setVisitedConfig(true);
        }}
      >
        <TabsList className="bg-muted/70 grid h-auto w-full grid-cols-3 gap-1 rounded-xl p-1 group-data-horizontal/tabs:h-auto sm:flex sm:flex-wrap sm:justify-start">
          {[
            { id: 'agents', label: 'Agentes', icon: Bot },
            { id: 'configuration', label: 'Configuração', icon: Settings2 },
            { id: 'test', label: 'Testar agente', icon: MessageCircle },
            {
              id: 'suggestions',
              label: 'Sugestões',
              icon: Lightbulb,
            },
            ...(canEdit
              ? [{ id: 'usage', label: 'Consumo', icon: BarChart3 }]
              : []),
          ].map(({ id, label, icon: Icon }) => (
            <TabsTrigger
              key={id}
              value={id}
              className="min-h-10 min-w-0 flex-none gap-1 px-1 text-[11px] sm:gap-1.5 sm:px-4 sm:text-sm"
            >
              <Icon className="size-4" />
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {loadError && (
          <div
            className="border-destructive/20 text-destructive mt-4 flex items-center justify-between gap-3 rounded-xl border p-3 text-sm"
            role="alert"
          >
            {loadError}
            <Button
              variant="outline"
              size="sm"
              onClick={() => void refreshAgents()}
            >
              Tentar novamente
            </Button>
          </div>
        )}
        {loading ? (
          <div className="text-muted-foreground flex items-center justify-center gap-2 py-20">
            <Loader2 className="size-4 animate-spin" />
            Carregando agentes…
          </div>
        ) : (
          <>
            <TabsContent value="agents" className="mt-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">
                    Seus agentes{' '}
                    <span className="text-muted-foreground text-sm font-normal">
                      ({agents.length})
                    </span>
                  </h2>
                  <p className="text-muted-foreground text-sm">
                    Escolha um perfil para configurar ou testar.
                  </p>
                </div>
                <Button
                  onClick={() => void createAgent()}
                  disabled={agentBusy || !canEdit}
                >
                  {agentBusy ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Plus className="size-4" />
                  )}
                  Novo agente
                </Button>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {agents.map((agent) => (
                  <article
                    key={agent.id}
                    className={cn(
                      'bg-card border-border flex flex-col gap-4 rounded-2xl border p-5',
                      selectedAgentId === agent.id && 'border-primary/40'
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <div className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-xl">
                        <Bot className="size-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate font-semibold">{agent.name}</h3>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          <span
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[11px]',
                              agent.is_active
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-muted text-muted-foreground'
                            )}
                          >
                            {agent.is_active
                              ? 'Perfil ativo'
                              : 'Perfil desativado'}
                          </span>
                          {agent.is_default && (
                            <span className="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-[11px]">
                              Padrão
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="text-muted-foreground space-y-2 text-xs">
                      <p className="flex items-center gap-2">
                        <Radio className="size-3.5" />
                        {agent.channel_keys.length
                          ? `${agent.channel_keys.length} canal(is) selecionado(s)`
                          : 'Nenhum canal selecionado'}
                      </p>
                      <p className="flex items-center gap-2">
                        <MessageCircle className="size-3.5" />
                        {agent.auto_reply_enabled
                          ? 'Respostas automáticas habilitadas no perfil'
                          : 'Respostas automáticas desabilitadas'}
                      </p>
                    </div>
                    <div className="mt-auto flex gap-2 border-t pt-4">
                      <Button
                        className="flex-1"
                        variant="outline"
                        onClick={() => configure('persona', agent.id)}
                      >
                        <Settings2 className="size-4" />
                        Configurar
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setSelectedAgentId(agent.id);
                          setTab('test');
                        }}
                      >
                        Testar
                        <ArrowRight className="size-4" />
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
              {!agents.length && !loadError && (
                <div className="bg-card rounded-2xl border p-8 text-center">
                  <Bot className="text-primary mx-auto mb-3 size-8" />
                  <h3 className="font-semibold">
                    Comece com seu primeiro agente
                  </h3>
                  <p className="text-muted-foreground mt-1 text-sm">
                    Crie um perfil para definir sua identidade, suas regras e os
                    canais de atendimento.
                  </p>
                  <Button
                    className="mt-4"
                    disabled={!canEdit || agentBusy}
                    onClick={() => void createAgent()}
                  >
                    Criar agente
                  </Button>
                </div>
              )}
              <section className="bg-card border-border rounded-2xl border p-4 sm:p-5">
                <h3 className="font-semibold">
                  Um caminho simples para começar
                </h3>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  {[
                    {
                      n: 1,
                      title: 'Conecte sua IA',
                      text: 'Escolha um provedor ou conecte o Ollama do seu computador.',
                      section: 'connection' as const,
                    },
                    {
                      n: 2,
                      title: 'Prepare o atendimento',
                      text: 'Defina a identidade, as regras e os números atendidos.',
                      section: 'persona' as const,
                    },
                    {
                      n: 3,
                      title: 'Teste e depois ative',
                      text: 'Converse com o agente e revise as respostas antes de ativá-lo.',
                      section: null,
                    },
                  ].map((step) => (
                    <button
                      key={step.n}
                      type="button"
                      className="hover:bg-muted/60 flex items-start gap-3 rounded-xl p-3 text-left transition-colors"
                      onClick={() =>
                        step.section ? configure(step.section) : setTab('test')
                      }
                    >
                      <span className="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                        {step.n}
                      </span>
                      <span>
                        <span className="block text-sm font-medium">
                          {step.title}
                        </span>
                        <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                          {step.text}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-muted-foreground mt-3 border-t pt-3 text-xs">
                  A pausa geral da IA e o controle de cada conversa também
                  precisam permitir o atendimento.
                </p>
              </section>
            </TabsContent>
            {tab !== 'agents' && tab !== 'usage' && (tab !== 'configuration' || !activeSection.shared) && (
              <div className="bg-card border-border mt-5 flex flex-wrap items-center gap-3 rounded-xl border p-3">
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor="current-ai-agent"
                    className="text-muted-foreground mb-1 block text-xs"
                  >
                    Agente selecionado
                  </label>
                  <select
                    id="current-ai-agent"
                    value={selectedAgentId}
                    disabled={agentBusy || !agents.length}
                    onChange={(event) => setSelectedAgentId(event.target.value)}
                    className="focus-visible:ring-ring h-8 w-full max-w-sm truncate bg-transparent text-sm font-semibold outline-none focus-visible:ring-2"
                  >
                    {agents.length ? (
                      agents.map((agent) => (
                        <option
                          key={agent.id}
                          value={agent.id}
                          className="bg-background"
                        >
                          {agent.name}
                          {agent.is_default ? ' · padrão' : ''}
                        </option>
                      ))
                    ) : (
                      <option value="">Nenhum agente</option>
                    )}
                  </select>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canEdit || agentBusy || !selected}
                  onClick={() => void createAgent(selectedAgentId)}
                >
                  <Copy className="size-3.5" />
                  Duplicar para teste
                </Button>
                {canEdit && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Excluir agente selecionado"
                    title="Excluir agente"
                    disabled={agentBusy || agents.length <= 1}
                    onClick={() => void deleteAgent()}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            )}
            <TabsContent value="configuration" keepMounted className="mt-4">
              {visitedConfig && (
                <div className="grid items-start gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
                  <aside className="bg-card border-border rounded-2xl border p-3 lg:sticky lg:top-0">
                    <label
                      htmlFor="ai-config-section"
                      className="text-muted-foreground mb-2 block text-xs font-medium lg:hidden"
                    >
                      O que você quer configurar?
                    </label>
                    <select
                      id="ai-config-section"
                      value={section}
                      onChange={(event) =>
                        setSection(event.target.value as AiConfigSection)
                      }
                      className="border-input bg-background h-11 w-full rounded-xl border px-3 text-sm lg:hidden"
                    >
                      {groups.map((group) => (
                        <optgroup key={group.label} label={group.label}>
                          {group.items.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  <nav
                    className="hidden space-y-4 lg:block lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto"
                      aria-label="Seções da configuração da IA"
                    >
                      {groups.map((group) => (
                        <div key={group.label}>
                          <p className="text-muted-foreground mb-1 px-2 text-[10px] font-semibold tracking-wider uppercase">
                            {group.label}
                          </p>
                          {group.items.map(({ id, label, icon: Icon }) => (
                            <button
                              key={id}
                              type="button"
                              aria-current={section === id ? 'page' : undefined}
                              onClick={() => setSection(id)}
                              className={cn(
                                'flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left text-xs transition-colors',
                                section === id
                                  ? 'bg-primary/10 text-primary font-semibold'
                                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                              )}
                            >
                              <Icon className="size-3.5 shrink-0" />
                              <span className="flex-1">{label}</span>
                              {section === id && (
                                <ChevronRight className="size-3" />
                              )}
                            </button>
                          ))}
                        </div>
                      ))}
                    </nav>
                  </aside>
                  <div className="min-w-0 space-y-4">
                    <div className="px-1">
                      <div className="text-muted-foreground mb-1 flex items-center gap-1 text-xs">
                        <span>Configuração</span>
                        <ChevronRight className="size-3" />
                        <span>
                          {activeSection.shared
                            ? 'Toda a conta'
                            : (selected?.name ?? 'Agente')}
                        </span>
                      </div>
                      <h2 className="text-xl font-semibold tracking-tight">
                        {activeSection.label}
                      </h2>
                      <p className="text-muted-foreground mt-1 text-sm">
                        {activeSection.description}
                      </p>
                    </div>
                    {section === 'training' && selected && (
                      <div className="bg-primary/5 border-primary/15 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
                        <div>
                          <p className="text-sm font-semibold">
                            Aprender com seu histórico
                          </p>
                          <p className="text-muted-foreground mt-1 text-xs">
                            Analise até 1.000 conversas e revise o perfil
                            sugerido antes de aplicar.
                          </p>
                        </div>
                        <AiAutotraining
                          agentId={selected.id}
                          agentName={selected.name}
                          disabled={!canEdit || agentBusy}
                          onApplied={() => {
                            setRevision((value) => value + 1);
                            saved();
                          }}
                        />
                      </div>
                    )}
                    {selected || activeSection.shared ? (
                      <AiConfig
                        key={`${selectedAgentId}:${revision}`}
                        section={section}
                        agentId={selectedAgentId || undefined}
                        onAgentSaved={saved}
                      />
                    ) : (
                      <p className="text-muted-foreground rounded-xl border p-5 text-sm">
                        Crie um agente na aba Agentes para começar.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </TabsContent>
            <TabsContent value="test" className="mt-4 space-y-4">
              <div>
                <h2 className="text-lg font-semibold">
                  Veja seu agente em ação
                </h2>
                <p className="text-muted-foreground mt-1 text-sm">
                  Converse como um cliente. O teste usa as configurações salvas
                  e não envia mensagens ao WhatsApp.
                </p>
              </div>
              <AiPlayground
                key={`${selectedAgentId}:${revision}`}
                agentId={selectedAgentId || undefined}
                onGoToSetup={() => configure('connection')}
              />
              {canEdit && selected && (
                <AgentTestLinks
                  key={selectedAgentId}
                  agentId={selectedAgentId}
                />
              )}
            </TabsContent>
            <TabsContent value="suggestions" className="mt-4">
              <FunnelAssistant
                key={selectedAgentId}
                agentId={selectedAgentId || undefined}
                onGoToSetup={() => configure('crm')}
              />
            </TabsContent>
            {canEdit && (
              <TabsContent value="usage" className="mt-5">
                <div className="mb-4">
                  <h2 className="text-lg font-semibold">Consumo da conta</h2>
                  <p className="text-muted-foreground text-sm">
                    Acompanhe o uso da IA de todos os agentes desta empresa.
                  </p>
                </div>
                <AiUsageCard />
              </TabsContent>
            )}
          </>
        )}
      </Tabs>
    </div>
  );
}
