'use client';

import { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { useLocale } from 'next-intl';
import {
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  ExternalLink,
  Globe2,
  Loader2,
  MapPin,
  Users,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

type SavedEvent = {
  id: string;
  url: string | null;
  meet_url: string | null;
  meet_status: string | null;
};
const localDate = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);

export function CalendarEventForm({
  open,
  onOpenChange,
  onSaved,
  contactId,
  contactName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (calendarId: string) => void;
  contactId?: string;
  contactName?: string;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [meet, setMeet] = useState(false);
  const [guests, setGuests] = useState('');
  const [requestId, setRequestId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<SavedEvent | null>(null);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState<boolean | null>(null);
  const [calendars, setCalendars] = useState<
    { id: string; name: string; primary: boolean }[]
  >([]);
  const [calendarId, setCalendarId] = useState('');
  const calendarName =
    calendars.find((calendar) => calendar.id === calendarId)?.name ||
    'Agenda da conta';
  const locale = useLocale();
  const fieldId = useId();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const startDate = new Date(start),
    endDate = new Date(end);
  const validDates =
    Number.isFinite(startDate.getTime()) && Number.isFinite(endDate.getTime());
  const duration = validDates
    ? Math.round((endDate.getTime() - startDate.getTime()) / 60_000)
    : 0;
  const guestCount = guests
    .split(/[,;\n]/)
    .filter((value) => value.trim()).length;
  const dateLabel = validDates
    ? new Intl.DateTimeFormat(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      }).format(startDate)
    : 'Escolha uma data';
  const timeLabel = validDates
    ? `${new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(startDate)} – ${new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(endDate)}`
    : 'Defina o horário';

  useEffect(() => {
    if (!open) return;
    const initial = new Date(Date.now() + 60 * 60_000);
    initial.setSeconds(0, 0);
    setTitle(contactName ? `Reunião com ${contactName}` : '');
    setStart(localDate(initial));
    setEnd(localDate(new Date(initial.getTime() + 30 * 60_000)));
    setDescription('');
    setLocation('');
    setGuests('');
    setMeet(false);
    setRequestId(crypto.randomUUID());
    setSaved(null);
    setError('');
    setConnected(null);
    setCalendars([]);
    setCalendarId('');
    let cancelled = false;
    void fetch('/api/google-calendar', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const result = (await response.json()) as {
          connected: boolean;
          calendar_id: string;
        };
        if (!cancelled) setConnected(result.connected);
        if (result.connected) {
          const calendarsResponse = await fetch(
            '/api/google-calendar/calendars',
            { cache: 'no-store' }
          );
          if (calendarsResponse?.ok) {
            const list = (await calendarsResponse.json()) as {
              calendars?: { id: string; name: string; primary: boolean }[];
            };
            const selected = list.calendars?.find((item) =>
              result.calendar_id === 'primary'
                ? item.primary
                : item.id === result.calendar_id
            );
            if (!cancelled) {
              setCalendars(list.calendars ?? []);
              setCalendarId(
                (
                  selected ||
                  list.calendars?.find((item) => item.primary) ||
                  list.calendars?.[0]
                )?.id || ''
              );
              if (!list.calendars?.length)
                setError(
                  'Nenhuma agenda com permissão de edição foi encontrada.'
                );
            }
          } else throw new Error();
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConnected(false);
          setError('Não foi possível verificar a conexão com o Google Agenda.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, contactName]);

  function changeStart(value: string) {
    const next = new Date(value);
    setStart(value);
    if (Number.isFinite(next.getTime()))
      setEnd(
        localDate(
          new Date(next.getTime() + (duration > 0 ? duration : 30) * 60_000)
        )
      );
  }

  function changeDuration(minutes: number) {
    if (Number.isFinite(startDate.getTime()))
      setEnd(localDate(new Date(startDate.getTime() + minutes * 60_000)));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!calendarId) {
      setError('Selecione a agenda para salvar este encontro.');
      return;
    }
    const startsAt = new Date(start),
      endsAt = new Date(end);
    if (
      !Number.isFinite(startsAt.getTime()) ||
      !Number.isFinite(endsAt.getTime()) ||
      endsAt <= startsAt
    ) {
      setError('O término deve ser posterior ao início.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/google-calendar/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          requestId,
          title,
          description,
          location,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          timeZone,
          createMeet: meet,
          attendees: guests
            .split(/[,;\n]/)
            .map((value) => value.trim())
            .filter(Boolean),
          contactId,
          calendarId,
        }),
      });
      const result = (await response.json()) as {
        event?: SavedEvent;
        error?: string;
      };
      if (!response.ok || !result.event)
        throw new Error(result.error || 'Não foi possível agendar.');
      setSaved(result.event);
      onSaved?.(calendarId);
      toast.success('Evento salvo no Google Agenda.');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível agendar.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!saving) onOpenChange(value);
      }}
    >
      <DialogContent className="flex h-[100dvh] max-h-[100dvh] max-w-full flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-auto sm:max-h-[90dvh] sm:max-w-4xl sm:rounded-2xl">
        <DialogHeader className="bg-muted/25 shrink-0 border-b px-5 py-5 pr-12 sm:px-6">
          <div className="flex items-center gap-3">
            <span
              className={
                saved
                  ? 'flex size-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600'
                  : 'bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-2xl'
              }
            >
              {saved ? (
                <CheckCircle2 className="size-5" />
              ) : (
                <CalendarPlus className="size-5" />
              )}
            </span>
            <div className="space-y-1.5">
              <DialogTitle className="text-lg font-semibold">
                {saved ? 'Tudo pronto para o encontro' : 'Agendar um encontro'}
              </DialogTitle>
              <DialogDescription>
                {saved
                  ? 'Seu evento foi salvo no Google Agenda.'
                  : 'Organize o próximo passo da sua conversa.'}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        {saved ? (
          <>
            <div className="min-h-0 overflow-y-auto p-5 sm:p-6">
              <div className="bg-card rounded-2xl border p-5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-600">
                  <Check className="size-3.5" />
                  Agendado
                </span>
                <h3 className="mt-4 text-xl font-semibold break-words">
                  {title}
                </h3>
                <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  <p className="flex items-center gap-2 capitalize">
                    <CalendarDays className="text-muted-foreground size-4 shrink-0" />
                    {dateLabel}
                  </p>
                  <p className="flex items-center gap-2">
                    <Clock3 className="text-muted-foreground size-4 shrink-0" />
                    {timeLabel} · {duration} min
                  </p>
                  <p className="flex min-w-0 items-center gap-2">
                    <span className="bg-primary size-2 shrink-0 rounded-full" />
                    <span className="truncate">{calendarName}</span>
                  </p>
                  {guestCount > 0 && (
                    <p className="flex items-center gap-2">
                      <Users className="text-muted-foreground size-4 shrink-0" />
                      {guestCount} convidado(s)
                    </p>
                  )}
                </div>
              </div>
              {saved.meet_url ? (
                <div className="border-primary/20 bg-primary/5 mt-4 rounded-2xl border p-4 sm:p-5">
                  <p className="flex items-center gap-2 font-semibold">
                    <Video className="text-primary size-4" />
                    Sua sala de reunião
                  </p>
                  <p className="text-muted-foreground mt-2 text-sm break-all">
                    {saved.meet_url}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <a
                      className="bg-primary text-primary-foreground inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium"
                      href={saved.meet_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Video className="size-4" />
                      Entrar no Meet
                    </a>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-9"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(saved.meet_url!)
                          .then(() => toast.success('Link copiado.'))
                          .catch(() =>
                            toast.error('Selecione o link para copiar.')
                          );
                      }}
                    >
                      <Copy className="size-4" />
                      Copiar link
                    </Button>
                  </div>
                </div>
              ) : meet ? (
                <p
                  role="status"
                  className="bg-muted text-muted-foreground mt-4 rounded-xl p-4 text-sm"
                >
                  {saved.meet_status === 'failure'
                    ? 'O evento foi salvo, mas o Google não conseguiu gerar o Meet. Abra o evento no Google para adicionar a videochamada.'
                    : 'O Google está preparando a videochamada. O link estará disponível no evento da agenda.'}
                </p>
              ) : location ? (
                <p className="bg-muted/50 mt-4 flex items-start gap-2 rounded-xl p-4 text-sm">
                  <MapPin className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                  <span className="break-all">{location}</span>
                </p>
              ) : null}
            </div>
            <div className="bg-muted/20 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-5 py-4 sm:px-6">
              {saved.url && (
                <a
                  className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm font-medium"
                  href={saved.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink className="size-4" />
                  Ver no Google Agenda
                </a>
              )}
              <Button
                type="button"
                className="ml-auto h-10 px-5"
                onClick={() => onOpenChange(false)}
              >
                Concluir
                <Check className="size-4" />
              </Button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(event) => void submit(event)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_260px]">
              <div className="min-w-0 space-y-5 p-5 sm:p-6">
                {connected === false && (
                  <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-sm">
                    Conecte sua conta para salvar o encontro.{' '}
                    <Link
                      className="text-primary font-medium underline underline-offset-4"
                      href="/connections?tab=google-calendar"
                    >
                      Conectar Google Agenda
                    </Link>
                  </div>
                )}
                <fieldset className="space-y-2">
                  <legend className="text-muted-foreground mb-2 text-xs font-semibold tracking-wider uppercase">
                    Tipo de encontro
                  </legend>
                  <div className="grid grid-cols-2 gap-2">
                    {[false, true].map((video) => (
                      <button
                        key={String(video)}
                        type="button"
                        aria-pressed={meet === video}
                        onClick={() => setMeet(video)}
                        className={
                          meet === video
                            ? 'border-primary bg-primary/5 ring-primary/20 flex min-w-0 flex-col items-start gap-2 rounded-xl border p-3 text-left ring-1'
                            : 'hover:bg-muted/50 flex min-w-0 flex-col items-start gap-2 rounded-xl border p-3 text-left transition-colors'
                        }
                      >
                        {video ? (
                          <Video className="text-primary size-5" />
                        ) : (
                          <CalendarDays className="text-primary size-5" />
                        )}
                        <span className="text-sm font-semibold">
                          {video ? 'Videochamada' : 'Evento'}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {video
                            ? 'Com link do Google Meet'
                            : 'Presencial ou outro local'}
                        </span>
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div className="space-y-2">
                  <label
                    htmlFor={fieldId + '-title'}
                    className="text-sm font-medium"
                  >
                    Título do encontro
                  </label>
                  <Input
                    id={fieldId + '-title'}
                    required
                    maxLength={200}
                    className="h-11"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ex.: Apresentação da proposta"
                  />
                </div>
                <section className="bg-muted/15 space-y-3 rounded-xl border p-3 sm:p-4">
                  <h3 className="flex items-center gap-2 text-sm font-semibold">
                    <Clock3 className="text-primary size-4" />
                    Quando vai acontecer?
                  </h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="min-w-0 space-y-2">
                      <label
                        htmlFor={fieldId + '-start'}
                        className="text-muted-foreground text-xs"
                      >
                        Início
                      </label>
                      <Input
                        id={fieldId + '-start'}
                        required
                        type="datetime-local"
                        className="h-10 w-full min-w-0"
                        value={start}
                        onChange={(e) => changeStart(e.target.value)}
                      />
                    </div>
                    <div className="min-w-0 space-y-2">
                      <label
                        htmlFor={fieldId + '-end'}
                        className="text-muted-foreground text-xs"
                      >
                        Término
                      </label>
                      <Input
                        id={fieldId + '-end'}
                        required
                        type="datetime-local"
                        className="h-10 w-full min-w-0"
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-muted-foreground mr-1 text-xs">
                      Duração
                    </span>
                    {[15, 30, 45, 60, 90].map((minutes) => (
                      <button
                        key={minutes}
                        type="button"
                        aria-pressed={duration === minutes}
                        onClick={() => changeDuration(minutes)}
                        className={
                          duration === minutes
                            ? 'border-primary/30 bg-primary/10 text-primary rounded-lg border px-2.5 py-1.5 text-xs font-medium'
                            : 'text-muted-foreground hover:bg-muted rounded-lg border px-2.5 py-1.5 text-xs'
                        }
                      >
                        {minutes} min
                      </button>
                    ))}
                  </div>
                </section>
                <div className="space-y-2">
                  <label
                    htmlFor={fieldId + '-guests'}
                    className="flex items-center gap-2 text-sm font-medium"
                  >
                    <Users className="text-muted-foreground size-4" />
                    Convidados
                    <span className="text-muted-foreground text-xs font-normal">
                      opcional
                    </span>
                  </label>
                  <Input
                    id={fieldId + '-guests'}
                    className="h-11"
                    value={guests}
                    onChange={(e) => setGuests(e.target.value)}
                    placeholder="nome@empresa.com, outro@empresa.com"
                  />
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    Separe os e-mails por vírgula. O Google enviará os convites
                    ao agendar.
                  </p>
                </div>
                <details className="group rounded-xl border">
                  <summary className="marker:text-muted-foreground cursor-pointer px-4 py-3 text-sm font-medium">
                    Adicionar local e descrição
                  </summary>
                  <div className="space-y-4 border-t p-4">
                    <div className="space-y-2">
                      <label
                        htmlFor={fieldId + '-location'}
                        className="text-sm font-medium"
                      >
                        Local ou link externo
                      </label>
                      <Input
                        id={fieldId + '-location'}
                        maxLength={500}
                        className="h-10"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        placeholder="Endereço ou link de outra plataforma"
                      />
                    </div>
                    <div className="space-y-2">
                      <label
                        htmlFor={fieldId + '-description'}
                        className="text-sm font-medium"
                      >
                        Descrição
                      </label>
                      <Textarea
                        id={fieldId + '-description'}
                        maxLength={8000}
                        rows={3}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Assuntos e informações para o encontro"
                      />
                    </div>
                  </div>
                </details>
                {error && (
                  <p
                    role="alert"
                    className="rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-500"
                  >
                    {error}
                  </p>
                )}
              </div>
              <aside
                aria-label="Resumo do encontro"
                className="bg-muted/25 min-w-0 border-t p-5 sm:p-6 md:border-t-0 md:border-l"
              >
                <p className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                  Seu encontro
                </p>
                <div className="bg-background text-primary mt-5 flex size-12 items-center justify-center rounded-2xl border">
                  {meet ? (
                    <Video className="size-5" />
                  ) : (
                    <CalendarDays className="size-5" />
                  )}
                </div>
                <h3 className="mt-4 text-lg font-semibold break-words">
                  {title.trim() || 'Novo encontro'}
                </h3>
                <div className="mt-5 space-y-4 text-sm">
                  <div className="flex items-start gap-2.5">
                    <CalendarDays className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <p className="capitalize">{dateLabel}</p>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <Clock3 className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <div>
                      <p>{timeLabel}</p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {duration > 0
                          ? duration + ' minutos'
                          : 'Revise os horários'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <Globe2 className="text-muted-foreground mt-0.5 size-4 shrink-0" />
                    <p className="text-muted-foreground text-xs break-all">
                      {timeZone.replaceAll('_', ' ')}
                    </p>
                  </div>
                  {guestCount > 0 && (
                    <p className="flex items-center gap-2.5">
                      <Users className="text-muted-foreground size-4" />
                      {guestCount} convidado(s)
                    </p>
                  )}
                </div>
                <div className="mt-6 border-t pt-4">
                  <label
                    htmlFor={fieldId + '-calendar'}
                    className="text-muted-foreground text-xs"
                  >
                    Salvar na agenda
                  </label>
                  <select
                    id={fieldId + '-calendar'}
                    value={calendarId}
                    disabled={saving || !calendars.length}
                    onChange={(event) => setCalendarId(event.target.value)}
                    className="bg-background focus:ring-primary mt-2 h-11 w-full min-w-0 rounded-lg border px-3 text-sm outline-none focus:ring-1 disabled:opacity-50"
                  >
                    {!calendars.length && (
                      <option value="">
                        {connected === null
                          ? 'Carregando agendas...'
                          : 'Nenhuma agenda disponível'}
                      </option>
                    )}
                    {calendars.map((calendar) => (
                      <option key={calendar.id} value={calendar.id}>
                        {calendar.name}
                        {calendar.primary ? ' (principal)' : ''}
                      </option>
                    ))}
                  </select>
                  <p className="text-muted-foreground mt-2 text-xs leading-relaxed">
                    Escolha onde salvar este encontro. A agenda padrão da conta
                    será mantida.
                  </p>
                  <p className="text-muted-foreground mt-2 flex items-center gap-1.5 text-xs">
                    {connected === null ? (
                      <>
                        <Loader2 className="size-3 animate-spin" />
                        Verificando conexão
                      </>
                    ) : connected ? (
                      <>
                        <CheckCircle2 className="size-3 text-emerald-600" />
                        Google Agenda conectado
                      </>
                    ) : (
                      'Conexão necessária'
                    )}
                  </p>
                </div>
              </aside>
            </div>
            <footer className="bg-background flex shrink-0 items-center justify-end gap-2 border-t px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
              <Button
                type="button"
                variant="ghost"
                className="h-10"
                disabled={saving}
                onClick={() => onOpenChange(false)}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                className="h-10 gap-2 px-5"
                disabled={saving || connected !== true || !calendarId}
              >
                {saving ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Agendando...
                  </>
                ) : (
                  <>
                    {meet ? 'Agendar videochamada' : 'Criar evento'}
                    <ArrowRight className="size-4" />
                  </>
                )}
              </Button>
            </footer>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
