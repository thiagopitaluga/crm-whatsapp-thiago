'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, ExternalLink, Link2, RefreshCw } from 'lucide-react';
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
      const response = await fetch('/api/google-calendar', { cache: 'no-store' });
      if (!response.ok) throw new Error('Não foi possível consultar a conexão com o Google Agenda.');
      const status = (await response.json()) as Connection;
      setConnection(status);
      if (status.connected) {
        const listResponse = await fetch('/api/google-calendar/calendars', { cache: 'no-store' });
        if (!listResponse.ok) throw new Error('A conexão existe, mas não foi possível listar as agendas. Reconecte o Google Agenda.');
        const list = (await listResponse.json()) as { calendars: GoogleCalendar[] };
        setCalendars(list.calendars ?? []);
      } else {
        setCalendars([]);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Falha ao carregar Google Agenda.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get('google_calendar');
    if (result === 'connected') toast.success('Google Agenda conectado.');
    if (result === 'error') toast.error('A conexão com o Google Agenda não foi concluída.');
    if (result === 'not_configured') toast.error('A integração Google ainda precisa ser configurada pelo administrador da plataforma.');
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
      if (!response.ok) throw new Error(result.error || 'Não foi possível escolher a agenda.');
      setConnection((current) => current ? { ...current, calendar_id: calendarId } : current);
      toast.success('Agenda selecionada.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível escolher a agenda.');
    } finally {
      setBusy(false);
    }
  }

  async function syncTasks() {
    setBusy(true);
    try {
      const response = await fetch('/api/google-calendar/sync', { method: 'POST' });
      const result = (await response.json()) as { synced?: number; failed?: number; error?: string };
      if (!response.ok) throw new Error(result.error || 'Não foi possível sincronizar as tarefas.');
      if (result.failed) toast.warning(`${result.synced ?? 0} tarefas sincronizadas; ${result.failed} com falha.`);
      else toast.success(`${result.synced ?? 0} tarefas sincronizadas.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Falha na sincronização.');
    } finally {
      setBusy(false);
    }
  }

  const selectedId = connection?.calendar_id === 'primary'
    ? (calendars.find((calendar) => calendar.primary)?.id ?? 'primary')
    : connection?.calendar_id;

  return <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3">
        <CalendarDays className="mt-0.5 size-5 text-primary" />
        <div>
          <h2 className="font-semibold">Google Agenda</h2>
          <p className="mt-1 text-sm text-muted-foreground">Sincronize as tarefas do Organizap e consulte os eventos da agenda na página de Tarefas.</p>
        </div>
      </div>
      <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${connection?.connected ? 'bg-emerald-500/10 text-emerald-600' : 'bg-muted text-muted-foreground'}`}>
        {loading ? 'Verificando...' : connection?.connected ? 'Conectado' : 'Desconectado'}
      </span>
    </div>
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {connection?.connected && canSendMessages && <Button type="button" onClick={() => setEventOpen(true)}><CalendarDays className="size-4" />Novo evento / reunião</Button>}
      {canEdit && connection?.available && <Button type="button" onClick={() => window.location.assign('/api/google-calendar/connect?return=connections')} disabled={busy || loading}>
        <Link2 className="size-4" />{connection.connected ? 'Reconectar Google' : 'Conectar Google Agenda'}
      </Button>}
      {connection?.connected && canEdit && calendars.length > 0 && <select
        aria-label="Agenda para sincronização"
        className="h-9 max-w-full rounded-lg border border-border bg-background px-2 text-sm"
        disabled={busy}
        value={selectedId}
        onChange={(event) => void changeCalendar(event.target.value)}
      >{calendars.map((calendar) => <option key={calendar.id} value={calendar.id}>{calendar.name}</option>)}</select>}
      {connection?.connected && canEdit && <Button type="button" variant="outline" disabled={busy} onClick={() => void syncTasks()}>
        <RefreshCw className={`size-4 ${busy ? 'animate-spin' : ''}`} />Sincronizar tarefas
      </Button>}
      {connection?.connected && <Button type="button" variant="outline" onClick={() => window.location.assign('/tasks')}><ExternalLink className="size-4" />Ver agenda e tarefas</Button>}
      <Button type="button" size="icon" variant="ghost" aria-label="Atualizar estado da conexão" disabled={loading} onClick={() => void load()}><RefreshCw className="size-4" /></Button>
    </div>
    {!loading && !connection?.available && <p className="mt-3 text-sm text-amber-600">A conexão depende das credenciais OAuth do Google na plataforma. A configuração está pendente.</p>}
    <CalendarEventForm open={eventOpen} onOpenChange={setEventOpen} />
  </section>;
}
