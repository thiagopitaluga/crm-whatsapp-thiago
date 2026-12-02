'use client';
import { useEffect, useState } from 'react';
import { Bot, Clock3, Loader2, MessageCircle, ShieldCheck } from 'lucide-react';
import { AiPlayground } from '@/components/agents/ai-playground';
export default function AgentTestPage() {
  const [token, setToken] = useState(''),
    [meta, setMeta] = useState<{
      name: string;
      expires_at: string;
      remaining: number;
      limit: number;
    } | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    const value = window.location.hash.slice(1);
    if (!/^[\w-]{43}$/.test(value)) {
      queueMicrotask(() =>
        setError(
          'Link de teste inválido. Peça um novo link a quem convidou você.'
        )
      );
      return;
    }
    queueMicrotask(() => setToken(value));
    const controller = new AbortController();
    fetch('/api/public/agent-test', {
      headers: { Authorization: `Bearer ${value}` },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        if (!controller.signal.aborted) setMeta(body);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, []);
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col gap-5 px-4 py-6 sm:py-10">
      <header className="flex items-center gap-3">
        <div className="bg-primary/10 text-primary rounded-2xl p-3">
          <Bot className="size-6" />
        </div>
        <div>
          <p className="text-muted-foreground text-xs font-medium tracking-widest uppercase">
            Organizap · Teste de agente
          </p>
          <h1 className="text-xl font-semibold">
            {meta?.name ?? 'Converse com a IA'}
          </h1>
        </div>
      </header>
      {error ? (
        <div
          role="alert"
          className="border-border bg-card rounded-2xl border p-6 text-sm"
        >
          {error}
        </div>
      ) : meta ? (
        <>
          <div className="text-muted-foreground flex flex-wrap items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5">
              <Clock3 className="size-3.5" />
              Até {new Date(meta.expires_at).toLocaleString('pt-BR')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MessageCircle className="size-3.5" />
              {meta.remaining} respostas disponíveis
            </span>
          </div>
          <AiPlayground
            publicToken={token}
            exhausted={meta.remaining === 0}
            onResponse={(remaining) =>
              setMeta((current) =>
                current ? { ...current, remaining } : current
              )
            }
          />
          {meta.remaining === 0 && (
            <p className="text-muted-foreground text-center text-sm">
              Este teste atingiu o limite de respostas. Solicite um novo link
              para continuar.
            </p>
          )}
          <p className="text-muted-foreground flex items-start justify-center gap-2 text-xs leading-relaxed">
            <ShieldCheck className="size-3.5 shrink-0" />
            Este é um ambiente de teste. Nenhuma mensagem é enviada ao WhatsApp.
            Evite compartilhar dados sensíveis.
          </p>
        </>
      ) : (
        <div className="text-muted-foreground flex h-64 items-center justify-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" />
          Abrindo teste…
        </div>
      )}
    </main>
  );
}
