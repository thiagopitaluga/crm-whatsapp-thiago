'use client';
import { useEffect, useState } from 'react';
import {
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
type TestLink = {
  id: string;
  expires_at: string;
  max_responses: number;
  responses_used: number;
  revoked_at: string | null;
};
export function AgentTestLinks({ agentId }: { agentId: string }) {
  const [hours, setHours] = useState(24),
    [responses, setResponses] = useState(30),
    [links, setLinks] = useState<TestLink[]>([]),
    [busy, setBusy] = useState(false),
    [url, setUrl] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/ai/test-links?agent_id=${agentId}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        if (!controller.signal.aborted) setLinks(body.links);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [agentId]);
  async function create() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/ai/test-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent_id: agentId, hours, responses }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setLinks((current) => [body.link, ...current].slice(0, 30));
      setUrl(new URL(body.path, window.location.origin).href);
      toast.success('Link de teste criado.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível gerar o link.'
      );
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    setBusy(true);
    try {
      const res = await fetch('/api/ai/test-links', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      setLinks((current) =>
        current.map((link) =>
          link.id === id
            ? { ...link, revoked_at: new Date().toISOString() }
            : link
        )
      );
      setUrl('');
      toast.success('Link desativado.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível desativar.'
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="border-border bg-card space-y-4 rounded-2xl border p-4 sm:p-5">
      <div className="flex items-center gap-3">
        <div className="bg-primary/10 text-primary rounded-xl p-2.5">
          <Link2 className="size-5" />
        </div>
        <div>
          <h2 className="font-semibold">Compartilhe um teste do agente</h2>
          <p className="text-muted-foreground text-sm">
            Uma conversa externa, sem precisar entrar no CRM.
          </p>
        </div>
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <label className="space-y-1.5 text-sm font-medium">
          Validade em horas
          <input
            type="number"
            min={1}
            max={168}
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            className="border-input bg-background h-10 w-full rounded-xl border px-3"
          />
        </label>
        <label className="space-y-1.5 text-sm font-medium">
          Limite de respostas
          <input
            type="number"
            min={1}
            max={500}
            value={responses}
            onChange={(e) => setResponses(Number(e.target.value))}
            className="border-input bg-background h-10 w-full rounded-xl border px-3"
          />
        </label>
        <Button
          disabled={
            busy ||
            !Number.isInteger(hours) ||
            hours < 1 ||
            hours > 168 ||
            !Number.isInteger(responses) ||
            responses < 1 ||
            responses > 500
          }
          onClick={() => void create()}
        >
          {busy ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Link2 className="size-4" />
          )}
          Gerar link
        </Button>
      </div>
      <p className="text-muted-foreground flex items-start gap-2 text-xs leading-relaxed">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />O limite é
        compartilhado por todos que receberem o link. O teste usa a configuração
        e a base de conhecimento do agente, sem acesso a contatos ou funções do
        CRM. O consumo usa sua IA configurada.
      </p>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {url && (
        <div className="bg-primary/5 border-primary/20 space-y-2 rounded-xl border p-3">
          <p className="text-xs font-medium">
            Copie e guarde este link. Ele é exibido somente agora.
          </p>
          <div className="flex items-center gap-2">
            <input
              readOnly
              value={url}
              aria-label="Link externo de teste"
              onFocus={(e) => e.target.select()}
              className="border-input bg-background h-9 min-w-0 flex-1 rounded-lg border px-2 text-xs"
            />
            <Button
              variant="outline"
              size="icon"
              title="Copiar link"
              aria-label="Copiar link"
              onClick={() =>
                void navigator.clipboard
                  .writeText(url)
                  .then(() => toast.success('Link copiado.'))
                  .catch(() =>
                    toast.error('Selecione o link e copie manualmente.')
                  )
              }
            >
              <Copy className="size-4" />
            </Button>
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:bg-muted rounded-lg p-2"
              aria-label="Abrir teste externo"
            >
              <ExternalLink className="size-4" />
            </a>
          </div>
        </div>
      )}
      {links.length > 0 && (
        <div className="divide-border divide-y">
          {links.map((link) => {
            const active =
              !link.revoked_at &&
              Date.parse(link.expires_at) > Date.now() &&
              link.responses_used < link.max_responses;
            return (
              <div
                key={link.id}
                className="flex items-center justify-between gap-3 py-3"
              >
                <div>
                  <p className="text-sm font-medium">
                    {link.revoked_at
                      ? 'Desativado'
                      : Date.parse(link.expires_at) <= Date.now()
                        ? 'Expirado'
                        : link.responses_used >= link.max_responses
                          ? 'Limite atingido'
                          : 'Ativo'}
                    <span className="text-muted-foreground ml-2 text-xs font-normal">
                      {link.responses_used}/{link.max_responses} respostas
                    </span>
                  </p>
                  <p className="text-muted-foreground text-xs">
                    Válido até{' '}
                    {new Date(link.expires_at).toLocaleString('pt-BR')}
                  </p>
                </div>
                {active && (
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={busy}
                    aria-label="Desativar link"
                    title="Desativar link"
                    onClick={() => void revoke(link.id)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
