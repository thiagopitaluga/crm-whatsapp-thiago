'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowUpRight,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  Clock3,
  History,
  Loader2,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  UserRound,
  X,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type {
  AssistantSource,
  AssistantSummary,
} from '@/lib/ai/crm-assistant-context';

type Contact = { id: string; name: string | null; phone: string | null };
type Message = {
  id: string;
  request_id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: AssistantSource[];
  metadata?: { provider?: string; model?: string; snapshot_at?: string };
  created_at: string;
};
type Thread = { id: string; title: string; busy_until: string | null };
type Overview = {
  configured: boolean;
  generated_at: string;
  summary: AssistantSummary;
  pipelines: { id: string; name: string }[];
};
type Turn = {
  question: string;
  thread_id: string;
  request_id: string;
  pipeline: string;
  days: number;
  contact_id: string | null;
  time_zone: string;
};
const starters = [
  {
    icon: Target,
    title: 'Melhores oportunidades',
    question:
      'Quais leads devo priorizar agora? Explique os sinais e sugira o próximo passo para cada um.',
  },
  {
    icon: MessageCircle,
    title: 'Quem precisa de resposta?',
    question:
      'Quais conversas estão aguardando nossa resposta e como devo priorizar o atendimento?',
  },
  {
    icon: Clock3,
    title: 'Negociações paradas',
    question:
      'Quais negócios estão parados e o que posso fazer para retomar essas negociações?',
  },
  {
    icon: TrendingUp,
    title: 'Panorama da conta',
    question:
      'O que está acontecendo no CRM? Resuma as oportunidades, os pontos de atenção e minhas prioridades.',
  },
];
const field =
  'border-input bg-background h-10 w-full min-w-0 rounded-xl border px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';
const date = (value: string) =>
  new Date(value).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
async function payload(response: Response) {
  const body = await response
    .json()
    .catch(() => ({
      error: 'Não foi possível acessar o assistente. Tente novamente.',
    }));
  if (!response.ok)
    throw Object.assign(
      new Error(body.error || 'Não foi possível acessar o assistente.'),
      { saved: !!body.saved_question, code: body.code }
    );
  return body;
}

export function CrmAssistant() {
  const { account } = useAuth();
  return account ? (
    <AssistantWorkspace key={account.id} accountName={account.name} />
  ) : (
    <div className="flex h-64 items-center justify-center">
      <Loader2 className="size-5 animate-spin" aria-label="Carregando conta" />
    </div>
  );
}

function AssistantWorkspace({ accountName }: { accountName: string }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [pipeline, setPipeline] = useState('');
  const [days, setDays] = useState(7);
  const [focus, setFocus] = useState<Contact | null>(null);
  const [search, setSearch] = useState('');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [searching, setSearching] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lockedUntil, setLockedUntil] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState<Turn | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const generation = useRef<AbortController | null>(null);
  const loadController = useRef<AbortController | null>(null);
  const refreshController = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const locked = !!lockedUntil && Date.parse(lockedUntil) > Date.now();
  const disabled = loading || busy || locked;

  async function load(id?: string, filters = { pipeline, days }) {
    loadController.current?.abort();
    const controller = new AbortController();
    loadController.current = controller;
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({
        pipeline: filters.pipeline,
        days: String(filters.days),
        ...(id ? { thread_id: id } : {}),
      });
      const body = await payload(
        await fetch(`/api/ai/assistant?${query}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
      );
      if (controller.signal.aborted) return;
      setOverview(body);
      setThreads(body.threads);
      setThreadId(body.thread?.id ?? crypto.randomUUID());
      setMessages(body.messages);
      setFocus(body.focus);
      setLockedUntil(body.thread?.busy_until ?? null);
      setRetry(null);
    } catch (err) {
      if (!controller.signal.aborted)
        setError(
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar a conversa.'
        );
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    void load(undefined, { pipeline: '', days: 7 });
    return () => {
      mounted.current = false;
      loadController.current?.abort();
      refreshController.current?.abort();
      generation.current?.abort();
    };
    // The account key remounts this workspace and cancels its in-flight requests.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({
      behavior: busy ? 'smooth' : 'instant',
      block: 'end',
    });
  }, [messages, busy]);
  useEffect(() => {
    if (!lockedUntil) return;
    const delay = Math.max(0, Date.parse(lockedUntil) - Date.now());
    const timer = setTimeout(
      () => setLockedUntil(null),
      Math.min(delay, 240000)
    );
    return () => clearTimeout(timer);
  }, [lockedUntil]);
  useEffect(() => {
    if (search.trim().length < 2) {
      setContacts([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      void fetch(`/api/ai/assistant?q=${encodeURIComponent(search.trim())}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(payload)
        .then((body) => {
          if (!controller.signal.aborted) setContacts(body.contacts);
        })
        .catch((err) => {
          if (!controller.signal.aborted) setError(err.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [search]);

  async function refresh(nextPipeline = pipeline, nextDays = days) {
    refreshController.current?.abort();
    const controller = new AbortController();
    refreshController.current = controller;
    setRefreshing(true);
    setError('');
    try {
      const query = new URLSearchParams({
        view: 'overview',
        pipeline: nextPipeline,
        days: String(nextDays),
      });
      const body = await payload(
        await fetch(`/api/ai/assistant?${query}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
      );
      if (!controller.signal.aborted) setOverview(body);
    } catch (err) {
      if (!controller.signal.aborted)
        setError(err instanceof Error ? err.message : 'Falha ao atualizar.');
    } finally {
      if (!controller.signal.aborted) setRefreshing(false);
    }
  }
  function newChat() {
    setThreadId(crypto.randomUUID());
    setMessages([]);
    setFocus(null);
    setInput('');
    setSearch('');
    setError('');
    setRetry(null);
    setLockedUntil(null);
    inputRef.current?.focus();
  }
  async function send(question = input, previous?: Turn) {
    if (disabled || !overview?.configured || (!question.trim() && !previous))
      return;
    const turn: Turn = previous ?? {
      question: question.trim(),
      thread_id: threadId,
      request_id: crypto.randomUUID(),
      pipeline,
      days,
      contact_id: focus?.id ?? null,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    if (turn.question.length > 3000) return;
    setBusy(true);
    setError('');
    setRetry(null);
    setInput('');
    setSearch('');
    if (!previous)
      setMessages((current) => [
        ...current,
        {
          id: turn.request_id,
          request_id: turn.request_id,
          role: 'user',
          content: turn.question,
          sources: [],
          created_at: new Date().toISOString(),
        },
      ]);
    const controller = new AbortController();
    generation.current = controller;
    try {
      const body = await payload(
        await fetch('/api/ai/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(turn),
          signal: controller.signal,
        })
      );
      if (!mounted.current || controller.signal.aborted) return;
      setMessages((current) => [
        ...current.filter((message) => message.id !== body.message.id),
        body.message,
      ]);
      setOverview((current) =>
        current ? { ...current, ...body.overview } : current
      );
      setThreads((current) =>
        [
          {
            id: turn.thread_id,
            title:
              current.find((thread) => thread.id === turn.thread_id)?.title ??
              turn.question.slice(0, 100),
            busy_until: null,
          },
          ...current.filter((thread) => thread.id !== turn.thread_id),
        ].slice(0, 30)
      );
      setLockedUntil(null);
    } catch (err) {
      if (!mounted.current || controller.signal.aborted) return;
      const failure = err as Error & { saved?: boolean; code?: string };
      setError(failure.message);
      // Retain the same request ID after uncertain network/provider failures: retry is idempotent.
      setRetry(turn);
      if (failure.code === 'ai_not_configured')
        setOverview((current) =>
          current ? { ...current, configured: false } : current
        );
    } finally {
      if (mounted.current && !controller.signal.aborted) {
        setBusy(false);
        inputRef.current?.focus();
      }
    }
  }

  const metrics = [
    {
      key: 'open_deals',
      label: 'Negócios abertos',
      icon: Target,
      color: 'text-primary',
    },
    {
      key: 'hot_leads',
      label: 'Leads com 70+ pontos',
      icon: TrendingUp,
      color: 'text-emerald-500',
    },
    {
      key: 'needs_reply',
      label: 'Aguardando resposta',
      icon: MessageCircle,
      color: 'text-amber-500',
    },
    {
      key: 'overdue_tasks',
      label: 'Tarefas atrasadas',
      icon: Clock3,
      color: 'text-rose-500',
    },
  ] as const;
  return (
    <div className="mx-auto flex h-[calc(100dvh-5.5rem)] min-h-[480px] max-w-7xl flex-col gap-4 lg:h-[calc(100dvh-6.5rem)]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-2xl">
            <Sparkles className="size-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight">
              Sua próxima oportunidade começa aqui.
            </h1>
            <p className="text-muted-foreground truncate text-xs sm:text-sm">
              Converse sobre os resultados e as prioridades de {accountName}.
            </p>
          </div>
        </div>
        <Link
          href="/agents"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
        >
          Configurar IA
          <ArrowUpRight className="size-3.5" />
        </Link>
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-2 xl:grid-cols-4">
        {metrics.map(({ key, label, icon: Icon, color }) => (
          <div
            key={key}
            className="bg-card border-border flex items-center gap-3 rounded-2xl border px-3 py-3 sm:px-4"
          >
            <div
              className={cn(
                'bg-muted/70 flex size-9 shrink-0 items-center justify-center rounded-xl',
                color
              )}
            >
              <Icon className="size-4" />
            </div>
            <div>
              <p className="text-muted-foreground text-[11px] sm:text-xs">
                {label}
              </p>
              <p className="text-xl font-semibold tabular-nums">
                {overview ? overview.summary[key].toLocaleString('pt-BR') : '—'}
              </p>
            </div>
          </div>
        ))}
      </div>
      <div className="bg-card border-border flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border shadow-sm">
        <div className="border-border flex shrink-0 flex-wrap items-center gap-2 border-b p-3">
          <div className="relative min-w-0 flex-1 sm:max-w-52">
            <History className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4" />
            <select
              aria-label="Histórico de conversas"
              value={
                threads.some((thread) => thread.id === threadId) ? threadId : ''
              }
              onChange={(e) => {
                setInput('');
                setSearch('');
                void load(e.target.value);
              }}
              disabled={disabled}
              className={cn(field, 'appearance-none pr-7 pl-9')}
            >
              <option value="" disabled>
                Nova conversa
              </option>
              {threads.map((thread) => (
                <option key={thread.id} value={thread.id}>
                  {thread.title}
                </option>
              ))}
            </select>
            <ChevronDown className="text-muted-foreground pointer-events-none absolute top-3 right-2 size-4" />
          </div>
          <Button
            variant="outline"
            size="icon"
            onClick={newChat}
            disabled={disabled || !overview}
            title="Nova conversa"
            aria-label="Nova conversa"
          >
            <Plus className="size-4" />
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <select
              aria-label="Funil de vendas"
              value={pipeline}
              disabled={disabled || refreshing}
              onChange={(e) => {
                setPipeline(e.target.value);
                void refresh(e.target.value, days);
              }}
              className={cn(field, 'w-36 sm:w-44')}
            >
              <option value="">Todos os funis</option>
              {overview?.pipelines.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Período das movimentações"
              value={days}
              disabled={disabled || refreshing}
              onChange={(e) => {
                setDays(Number(e.target.value));
                void refresh(pipeline, Number(e.target.value));
              }}
              className={cn(field, 'w-24')}
            >
              <option value={7}>7 dias</option>
              <option value={30}>30 dias</option>
              <option value={90}>90 dias</option>
            </select>
            <Button
              variant="ghost"
              size="icon"
              title="Atualizar dados"
              aria-label="Atualizar dados"
              disabled={disabled || refreshing}
              onClick={() => void refresh()}
            >
              <RefreshCw
                className={cn('size-4', refreshing && 'animate-spin')}
              />
            </Button>
          </div>
        </div>
        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-5 sm:px-6"
          aria-busy={loading || busy}
        >
          {loading ? (
            <div className="text-muted-foreground flex h-full items-center justify-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" />
              Preparando sua visão do CRM…
            </div>
          ) : !messages.length ? (
            <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center py-4">
              <div className="bg-primary/10 text-primary mb-4 flex size-12 items-center justify-center rounded-2xl">
                <Bot className="size-6" />
              </div>
              <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
                Onde vamos focar hoje?
              </h2>
              <p className="text-muted-foreground mt-2 max-w-lg text-sm leading-relaxed">
                Descubra quem precisa de atenção, quais negócios têm potencial e
                o que fazer a seguir, com base nos dados da sua conta.
              </p>
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {starters.map(({ icon: Icon, title, question }) => (
                  <button
                    key={title}
                    type="button"
                    onClick={() => void send(question)}
                    disabled={!overview?.configured || disabled}
                    className="border-border hover:border-primary/40 hover:bg-primary/5 group flex items-center gap-3 rounded-xl border p-4 text-left text-sm transition-colors disabled:opacity-50"
                  >
                    <Icon className="text-primary size-4 shrink-0" />
                    <span className="flex-1 font-medium">{title}</span>
                    <ArrowRight className="text-muted-foreground size-4 transition-transform group-hover:translate-x-0.5" />
                  </button>
                ))}
              </div>
              <div className="text-muted-foreground mt-5 flex items-start gap-2 text-xs leading-relaxed">
                <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
                Consulte e planeje por aqui. Suas conversas com o assistente
                ficam no seu histórico pessoal.
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6">
              {messages.map((message) => (
                <article
                  key={message.id}
                  className={cn(
                    'flex gap-2.5',
                    message.role === 'user' && 'flex-row-reverse'
                  )}
                >
                  <div
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-xl',
                      message.role === 'assistant'
                        ? 'bg-primary/10 text-primary'
                        : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {message.role === 'assistant' ? (
                      <Sparkles className="size-4" />
                    ) : (
                      <UserRound className="size-4" />
                    )}
                  </div>
                  <div
                    className={cn(
                      'max-w-[90%] min-w-0 sm:max-w-[86%]',
                      message.role === 'user' && 'text-right'
                    )}
                  >
                    <div
                      className={cn(
                        'text-left text-sm leading-7 [overflow-wrap:anywhere] break-words whitespace-pre-wrap',
                        message.role === 'user'
                          ? 'bg-muted rounded-2xl rounded-tr-sm px-4 py-2.5'
                          : 'pt-0.5'
                      )}
                    >
                      {message.content}
                    </div>
                    {message.role === 'assistant' &&
                      message.sources?.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {message.sources.map((source) => (
                            <Link
                              key={source.ref}
                              href={source.href}
                              className="border-border bg-background hover:border-primary/40 flex max-w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-xs font-medium">
                                  {source.label}
                                </span>
                                <span className="text-muted-foreground block max-w-56 truncate text-[10px]">
                                  {source.detail}
                                </span>
                              </span>
                              <ArrowUpRight className="text-muted-foreground size-3.5 shrink-0" />
                            </Link>
                          ))}
                        </div>
                      )}
                    <p className="text-muted-foreground mt-1.5 text-[10px]">
                      {date(message.created_at)}
                      {message.role === 'assistant' &&
                      message.metadata?.snapshot_at
                        ? ` · Dados de ${date(message.metadata.snapshot_at)}`
                        : ''}
                      {message.metadata?.provider === 'ollama'
                        ? ' · IA local'
                        : ''}
                    </p>
                  </div>
                </article>
              ))}
              {busy && (
                <div
                  className="text-muted-foreground flex items-center gap-2 text-sm"
                  role="status"
                >
                  <Loader2 className="text-primary size-4 animate-spin" />
                  Conferindo os registros e preparando a análise…
                </div>
              )}
            </div>
          )}
          <div ref={end} />
        </div>
        <div className="border-border bg-background/40 shrink-0 border-t p-3 sm:p-4">
          {!overview?.configured && overview && (
            <div className="border-primary/20 bg-primary/5 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm">
              <span>
                Configure sua IA para começar a conversar sobre o CRM.
              </span>
              <Link
                href="/agents"
                className="text-primary inline-flex items-center gap-1 font-medium"
              >
                Configurar IA
                <ArrowUpRight className="size-4" />
              </Link>
            </div>
          )}
          {error && (
            <div
              className="border-destructive/20 bg-destructive/5 text-destructive mb-3 flex flex-wrap items-center gap-2 rounded-xl border p-3 text-xs"
              role="alert"
            >
              <span className="min-w-0 flex-1">{error}</span>
              {retry && (
                <button
                  type="button"
                  className="font-semibold underline underline-offset-4"
                  disabled={busy || !overview?.configured}
                  onClick={() => void send('', retry)}
                >
                  Tentar novamente
                </button>
              )}
              {!overview && !loading && (
                <button
                  type="button"
                  className="font-semibold underline"
                  onClick={() => void load()}
                >
                  Recarregar
                </button>
              )}
            </div>
          )}
          {locked && (
            <div
              className="text-muted-foreground mb-3 flex items-center gap-2 text-xs"
              role="status"
            >
              <Loader2 className="size-3.5 animate-spin" />
              Esta conversa está sendo respondida.
              <button
                type="button"
                className="text-primary underline"
                onClick={() => void load(threadId)}
              >
                Conferir resposta
              </button>
            </div>
          )}
          <div className="relative mb-2">
            {focus ? (
              <div className="bg-primary/5 text-primary inline-flex max-w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs">
                <UserRound className="size-3.5 shrink-0" />
                <span className="truncate">
                  Analisando {focus.name || focus.phone}
                </span>
                <button
                  type="button"
                  aria-label="Remover contato do contexto"
                  disabled={busy}
                  onClick={() => setFocus(null)}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : (
              <div className="text-muted-foreground flex items-center gap-2">
                <Search className="size-3.5 shrink-0" />
                <input
                  aria-label="Buscar contato para analisar"
                  placeholder="Focar em um contato: busque nome ou telefone"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  disabled={disabled}
                  className="placeholder:text-muted-foreground focus-visible:ring-ring h-8 min-w-0 flex-1 bg-transparent text-xs outline-none focus-visible:ring-1"
                />
                {searching && <Loader2 className="size-3.5 animate-spin" />}
              </div>
            )}
            {search.trim().length >= 2 && !focus && (
              <div className="bg-popover border-border absolute bottom-full left-0 z-10 mb-2 w-full max-w-md overflow-hidden rounded-xl border shadow-xl">
                {contacts.length ? (
                  contacts.map((contact) => (
                    <button
                      type="button"
                      key={contact.id}
                      onClick={() => {
                        setFocus(contact);
                        setSearch('');
                        inputRef.current?.focus();
                      }}
                      className="hover:bg-muted flex w-full items-center gap-3 px-3 py-2.5 text-left"
                    >
                      <UserRound className="text-muted-foreground size-4" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm">
                          {contact.name || 'Sem nome'}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {contact.phone}
                        </span>
                      </span>
                      <Check className="text-primary size-3.5" />
                    </button>
                  ))
                ) : (
                  <p className="text-muted-foreground p-3 text-xs">
                    {searching
                      ? 'Buscando contatos…'
                      : 'Nenhum contato encontrado.'}
                  </p>
                )}
              </div>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            className="border-input bg-background focus-within:ring-primary/20 flex items-end gap-2 rounded-2xl border p-2 focus-within:ring-2"
          >
            <textarea
              ref={inputRef}
              aria-label="Sua pergunta para o assistente"
              placeholder={
                focus
                  ? 'O que devo saber sobre este lead?'
                  : 'Pergunte sobre oportunidades, conversas, tarefas…'
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={2}
              maxLength={3000}
              disabled={disabled || !overview?.configured}
              className="placeholder:text-muted-foreground max-h-36 min-h-14 min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none disabled:opacity-50"
            />
            <Button
              type="submit"
              size="icon"
              disabled={disabled || !overview?.configured || !input.trim()}
              aria-label="Enviar pergunta"
              className="mb-1 rounded-xl"
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ArrowUp className="size-4" />
              )}
            </Button>
          </form>
          <div className="text-muted-foreground mt-2 flex flex-wrap items-center justify-between gap-1 px-1 text-[10px]">
            <span>
              Consulta e orientação · Nenhum registro é alterado pelo chat.
            </span>
            <span>
              {overview
                ? `Dados atualizados às ${new Date(overview.generated_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                : 'Dados da conta atual'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
