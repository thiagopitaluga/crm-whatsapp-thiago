'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ExternalLink,
  Link2,
  RefreshCw,
  Settings2,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { CalendarEventForm } from '@/components/tasks/calendar-event-form';
import { useAuth } from '@/hooks/use-auth';

type Connection = {
  connected: boolean;
  available: boolean;
  calendar_id: string;
};
type GoogleCalendar = { id: string; name: string; primary: boolean };

export function GoogleCalendarIntegration({ canEdit }: { canEdit: boolean }) {
  const { canSendMessages } = useAuth();
  const [eventOpen, setEventOpen] = useState(false);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [calendars, setCalendars] = useState<GoogleCalendar[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/google-calendar', {
        cache: 'no-store',
      });
      if (!response.ok)
        throw new Error(
          'Não foi possível consultar a conexão com o Google Agenda.'
        );
      const status = (await response.json()) as Connection;
      setConnection(status);
      if (status.connected) {
        const listResponse = await fetch('/api/google-calendar/calendars', {
          cache: 'no-store',
        });
        if (!listResponse.ok)
          throw new Error(
            'A conexão existe, mas não foi possível listar as agendas. Reconecte o Google Agenda.'
          );
        const list = (await listResponse.json()) as {
          calendars: GoogleCalendar[];
        };
        setCalendars(list.calendars ?? []);
      } else {
        setCalendars([]);
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Falha ao carregar Google Agenda.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get(
      'google_calendar'
    );
    if (result === 'connected') toast.success('Google Agenda conectado.');
    if (result === 'error')
      toast.error('A conexão com o Google Agenda não foi concluída.');
    if (result === 'not_configured')
      toast.error(
        'A integração Google ainda precisa ser configurada pelo administrador da plataforma.'
      );
  }, []);

  async function changeCalendar(calendarId: string) {
    setBusy(true);
    try {
      const response = await fetch('/api/google-calendar/calendars', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ calendar_id: calendarId }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(result.error || 'Não foi possível escolher a agenda.');
      setConnection((current) =>
        current ? { ...current, calendar_id: calendarId } : current
      );
      toast.success('Agenda selecionada.');
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível escolher a agenda.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function syncTasks() {
    setBusy(true);
    try {
      const response = await fetch('/api/google-calendar/sync', {
        method: 'POST',
      });
      const result = (await response.json()) as {
        synced?: number;
        failed?: number;
        error?: string;
      };
      if (!response.ok)
        throw new Error(
          result.error || 'Não foi possível sincronizar as tarefas.'
        );
      if (result.failed)
        toast.warning(
          `${result.synced ?? 0} tarefas sincronizadas; ${result.failed} com falha.`
        );
      else toast.success(`${result.synced ?? 0} tarefas sincronizadas.`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Falha na sincronização.'
      );
    } finally {
      setBusy(false);
    }
  }

  const selectedId =
    connection?.calendar_id === 'primary'
      ? (calendars.find((calendar) => calendar.primary)?.id ?? 'primary')
      : connection?.calendar_id;

  return (
    <section className="border-border bg-card overflow-hidden rounded-2xl border">
      <div className="bg-muted/15 flex flex-wrap items-center justify-between gap-4 border-b p-5 sm:p-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="bg-background text-primary flex size-12 shrink-0 items-center justify-center rounded-2xl border">
            <CalendarDays className="size-6" />
          </div>
          <div>
            <h2 className="text-lg font-semibold">Google Agenda</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              Seus compromissos, conectados ao CRM.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={
              connection?.connected
                ? 'inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400'
                : 'bg-muted text-muted-foreground inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium'
            }
          >
            {connection?.connected && <CheckCircle2 className="size-3.5" />}
            {loading
              ? 'Verificando...'
              : connection?.connected
                ? 'Conectado'
                : 'Desconectado'}
          </span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Atualizar estado da conexão"
            disabled={loading}
            onClick={() => void load()}
          >
            <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} />
          </Button>
        </div>
      </div>
      {connection?.connected ? (
        <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[1.2fr_1fr]">
          <div className="border-primary/15 bg-primary/5 flex flex-col rounded-xl border p-5">
            <div className="bg-background text-primary mb-4 flex size-10 items-center justify-center rounded-xl">
              <Video className="size-5" />
            </div>
            <h3 className="font-semibold">O próximo encontro começa aqui</h3>
            <p className="text-muted-foreground mt-2 max-w-md text-sm leading-relaxed">
              Agende uma visita, uma apresentação ou uma videochamada. Adicione
              convidados e gere o link do Google Meet no mesmo lugar.
            </p>
            {canSendMessages && (
              <Button
                type="button"
                className="mt-5 h-10 self-start px-4"
                onClick={() => setEventOpen(true)}
              >
                Agendar encontro
                <ArrowRight className="size-4" />
              </Button>
            )}
          </div>
          <div className="flex min-w-0 flex-col justify-between gap-5 rounded-xl border p-5">
            <div>
              <label
                htmlFor="google-sync-calendar"
                className="text-muted-foreground text-xs font-semibold tracking-wider uppercase"
              >
                Agenda de destino
              </label>
              {canEdit && calendars.length > 0 ? (
                <select
                  id="google-sync-calendar"
                  aria-label="Agenda para sincronização"
                  className="border-border bg-background focus:border-primary focus:ring-primary/15 mt-3 h-11 w-full min-w-0 rounded-lg border px-3 text-sm font-medium outline-none focus:ring-2"
                  disabled={busy}
                  value={selectedId}
                  onChange={(event) => void changeCalendar(event.target.value)}
                >
                  {calendars.map((calendar) => (
                    <option key={calendar.id} value={calendar.id}>
                      {calendar.name}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="mt-3 font-medium break-words">
                  {calendars.find((calendar) => calendar.id === selectedId)
                    ?.name || 'Agenda conectada'}
                </p>
              )}
              <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
                As tarefas usam esta agenda por padrão. Ao agendar um encontro, você pode escolher outra agenda.
              </p>
              <p className="mt-3 flex items-start gap-2 rounded-lg bg-emerald-500/5 p-3 text-xs leading-relaxed text-emerald-600 dark:text-emerald-400">
                <RefreshCw className="mt-0.5 size-3.5 shrink-0" />
                Sincronização automática nos dois sentidos. Mudar o horário no Google atualiza a tarefa; excluir o compromisso remove a tarefa vinculada no CRM.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-9"
                onClick={() => window.location.assign('/tasks')}
              >
                <CalendarDays className="size-4" />
                Ver agenda
              </Button>
              <a
                href="https://calendar.google.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex h-9 items-center gap-2 rounded-lg px-2.5 text-sm"
              >
                <ExternalLink className="size-4" />
                Abrir no Google
              </a>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-5 sm:p-6">
          <div className="max-w-xl rounded-xl border border-dashed p-5">
            <h3 className="font-semibold">Sua agenda junto do atendimento</h3>
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
              Conecte sua conta Google para criar eventos, organizar reuniões e
              gerar links de videochamada pelo Organizap.
            </p>
            {canEdit && connection?.available && (
              <Button
                type="button"
                className="mt-4 h-10 px-4"
                onClick={() =>
                  window.location.assign(
                    '/api/google-calendar/connect?return=connections'
                  )
                }
                disabled={busy || loading}
              >
                <Link2 className="size-4" />
                Conectar Google Agenda
              </Button>
            )}
          </div>
        </div>
      )}
      {connection?.connected && canEdit && (
        <details className="border-t">
          <summary className="text-muted-foreground hover:bg-muted/30 flex cursor-pointer list-none items-center gap-2 px-5 py-4 text-sm font-medium sm:px-6">
            <Settings2 className="size-4" />
            Gerenciar conexão e sincronização
          </summary>
          <div className="flex flex-wrap gap-2 px-5 pb-5 sm:px-6">
            <Button
              type="button"
              variant="outline"
              className="h-9"
              disabled={busy}
              onClick={() => void syncTasks()}
            >
              <RefreshCw className={busy ? 'size-4 animate-spin' : 'size-4'} />
              {busy ? 'Sincronizando...' : 'Sincronizar agora'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-9"
              onClick={() =>
                window.location.assign(
                  '/api/google-calendar/connect?return=connections'
                )
              }
              disabled={busy || loading}
            >
              <Link2 className="size-4" />
              Reconectar Google
            </Button>
          </div>
        </details>
      )}
      {!loading && !connection?.available && (
        <p className="mx-5 mb-5 rounded-xl bg-amber-500/5 p-3 text-sm text-amber-600">
          A conexão depende das credenciais OAuth do Google na plataforma. A
          configuração está pendente.
        </p>
      )}
      <CalendarEventForm open={eventOpen} onOpenChange={setEventOpen} />
    </section>
  );
}
