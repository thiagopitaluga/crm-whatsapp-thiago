'use client';

import { useState } from 'react';
import { useLocale } from 'next-intl';
import {
  CalendarDays,
  CalendarPlus,
  Copy,
  ExternalLink,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

type Event = {
  id: string;
  title: string;
  starts_at: string | null;
  url: string | null;
  meet_url?: string | null;
};

export function GoogleCalendarEvents({
  events,
  canCreate,
  onCreate,
}: {
  events: Event[];
  canCreate: boolean;
  onCreate: () => void;
}) {
  const locale = useLocale();
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? events : events.slice(0, 9);
  return (
    <section className="bg-card overflow-hidden rounded-2xl border">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-5">
        <div className="flex items-center gap-3">
          <span className="bg-primary/10 text-primary flex size-10 items-center justify-center rounded-xl">
            <CalendarDays className="size-5" />
          </span>
          <div>
            <h3 className="font-semibold">
              Encontros na agenda
              <span className="bg-muted text-muted-foreground ml-2 rounded-full px-2 py-0.5 text-xs font-medium">
                {events.length}
              </span>
            </h3>
            <p className="text-muted-foreground mt-1 text-xs">
              Eventos do Google no período exibido.
            </p>
          </div>
        </div>
        {canCreate && (
          <Button
            type="button"
            variant="outline"
            className="h-9"
            onClick={onCreate}
          >
            <CalendarPlus className="size-4" />
            Agendar encontro
          </Button>
        )}
      </div>
      {visible.length ? (
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3">
          {visible.map((event) => {
            const allDay = /^\d{4}-\d{2}-\d{2}$/.test(event.starts_at || '');
            const date = event.starts_at
              ? new Date(
                  allDay ? event.starts_at + 'T12:00:00' : event.starts_at
                )
              : null;
            const valid = date && Number.isFinite(date.getTime());
            return (
              <article
                key={event.id}
                className="bg-background/40 hover:border-primary/30 flex min-w-0 flex-col rounded-xl border p-4 transition-colors"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <div className="bg-card w-12 shrink-0 overflow-hidden rounded-lg border text-center">
                    <p className="bg-primary/10 text-primary py-1 text-[10px] font-semibold tracking-wide uppercase">
                      {valid
                        ? new Intl.DateTimeFormat(locale, {
                            month: 'short',
                          }).format(date)
                        : '—'}
                    </p>
                    <p className="py-1 text-xl font-semibold tabular-nums">
                      {valid ? date.getDate() : '—'}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-muted-foreground text-xs capitalize">
                      {valid
                        ? new Intl.DateTimeFormat(locale, {
                            weekday: 'short',
                          }).format(date)
                        : 'Data não informada'}
                      {valid
                        ? ' · ' +
                          (allDay
                            ? 'Dia inteiro'
                            : new Intl.DateTimeFormat(locale, {
                                hour: '2-digit',
                                minute: '2-digit',
                              }).format(date))
                        : ''}
                    </p>
                    <h4 className="mt-1.5 text-sm leading-relaxed font-semibold break-words">
                      {event.title}
                    </h4>
                  </div>
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                  {event.meet_url && (
                    <>
                      <a
                        className="bg-primary/10 text-primary hover:bg-primary/15 inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium"
                        href={event.meet_url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Video className="size-3.5" />
                        Entrar no Meet
                      </a>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        aria-label={'Copiar link de ' + event.title}
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(event.meet_url!)
                            .then(() => toast.success('Link copiado.'))
                            .catch(() =>
                              toast.error('Não foi possível copiar o link.')
                            );
                        }}
                      >
                        <Copy className="size-3.5" />
                      </Button>
                    </>
                  )}
                  {event.url && (
                    <a
                      className="text-muted-foreground hover:bg-muted hover:text-foreground ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs"
                      href={event.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Ver evento
                      <ExternalLink className="size-3.5" />
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center px-4 py-9 text-center">
          <CalendarDays className="text-muted-foreground/50 size-8" />
          <p className="mt-3 text-sm font-medium">
            Espaço para o seu próximo encontro
          </p>
          <p className="text-muted-foreground mt-1 max-w-sm text-xs leading-relaxed">
            Nenhum evento neste período. Escolha uma data e agende pelo
            Organizap.
          </p>
        </div>
      )}
      {events.length > 9 && (
        <div className="border-t px-4 py-3 text-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll
              ? 'Mostrar menos'
              : 'Ver todos os ' + events.length + ' eventos'}
          </Button>
        </div>
      )}
    </section>
  );
}
