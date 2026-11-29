'use client';
import { useState } from 'react';
import { useLocale } from 'next-intl';
import {
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Send,
  Settings2,
} from 'lucide-react';
import {
  activeGroupActivity,
  groupStatusClasses,
  groupStatusLabels,
  type GroupAutomation,
  type GroupChannel,
  type WorkspaceBroadcast,
} from '@/lib/whatsapp/group-workspace';

export function GroupOverview({
  broadcasts,
  automations,
  channels,
  onOpen,
}: {
  broadcasts: WorkspaceBroadcast[];
  automations: GroupAutomation[];
  channels: GroupChannel[];
  onOpen: (
    type: 'broadcast' | 'automation',
    id: string,
    channelId: string | null
  ) => void;
}) {
  const locale = useLocale();
  const [type, setType] = useState('all');
  const [channel, setChannel] = useState('');
  const all = activeGroupActivity(broadcasts, automations);
  const visible = all.filter(
    (row) =>
      (type === 'all' || row.type === type) &&
      (!channel || row.sender_channel_id === channel)
  );
  const counts = [
    [
      'Disparos ativos',
      all.filter((row) => row.type === 'broadcast').length,
      Send,
    ],
    [
      'Automações programadas',
      all.filter((row) => row.type === 'automation').length,
      Settings2,
    ],
    [
      'Em execução',
      all.filter((row) => ['sending', 'running'].includes(row.status)).length,
      CalendarClock,
    ],
    [
      'Envios recentes',
      broadcasts.reduce((sum, row) => sum + row.sent_count, 0),
      CheckCircle2,
    ],
  ] as const;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {counts.map(([label, count, Icon]) => (
          <article key={label} className="bg-card rounded-2xl border p-4">
            <span className="bg-primary/10 text-primary flex size-9 items-center justify-center rounded-xl">
              <Icon className="size-4" />
            </span>
            <p className="mt-4 text-2xl font-semibold tabular-nums">{count}</p>
            <p className="text-muted-foreground mt-1 text-xs">{label}</p>
          </article>
        ))}
      </div>
      <section className="bg-card overflow-hidden rounded-2xl border">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:p-5">
          <div>
            <h2 className="font-semibold">
              Programados e ativos{' '}
              <span className="bg-muted text-muted-foreground ml-2 rounded-full px-2 py-0.5 text-xs">
                {all.length}
              </span>
            </h2>
            <p className="text-muted-foreground mt-1 text-xs">
              Disparos e alterações de grupos, de todos os números conectados.
            </p>
          </div>
          <select
            aria-label="Filtrar programação por número"
            value={channel}
            onChange={(event) => setChannel(event.target.value)}
            className="bg-background h-10 max-w-full rounded-lg border px-3 text-sm"
          >
            <option value="">Todos os números</option>
            {channels.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
                {item.phone ? ` · ${item.phone}` : ''}
              </option>
            ))}
          </select>
        </header>
        <div className="flex flex-wrap gap-2 px-4 pt-4 sm:px-5">
          {[
            ['all', 'Tudo'],
            ['broadcast', 'Disparos'],
            ['automation', 'Automações'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={type === id}
              onClick={() => setType(id)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${type === id ? 'bg-primary/10 border-primary/30 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="divide-y p-4 sm:p-5">
          {visible.length ? (
            visible.map((row) => {
              const Icon = row.type === 'broadcast' ? Send : Settings2;
              const sender = channels.find(
                (item) => item.id === row.sender_channel_id
              );
              return (
                <button
                  type="button"
                  key={row.type + row.id}
                  onClick={() =>
                    onOpen(row.type, row.id, row.sender_channel_id)
                  }
                  className="hover:bg-muted/30 flex w-full items-start gap-3 rounded-xl py-4 text-left sm:px-2"
                >
                  <span className="bg-muted text-primary flex size-10 shrink-0 items-center justify-center rounded-xl">
                    <Icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="mb-1 flex flex-wrap items-center gap-2">
                      <span className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">
                        {row.type === 'broadcast' ? 'Disparo' : 'Automação'}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] ${groupStatusClasses[row.status]}`}
                      >
                        {groupStatusLabels[row.status]}
                      </span>
                    </span>
                    <span className="block text-sm font-semibold break-words">
                      {row.title}
                    </span>
                    <span className="text-muted-foreground mt-1 block text-xs">
                      {row.detail} · {sender?.label || 'Conexão padrão'}
                    </span>
                    <span className="text-primary mt-2 flex items-center gap-1.5 text-xs">
                      <CalendarClock className="size-3.5" />
                      {new Intl.DateTimeFormat(locale, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }).format(new Date(row.scheduled_at))}
                    </span>
                  </span>
                  <ArrowUpRight className="text-muted-foreground mt-1 size-4 shrink-0" />
                </button>
              );
            })
          ) : (
            <div className="flex flex-col items-center py-12 text-center">
              <CalendarClock className="text-muted-foreground/40 size-9" />
              <h3 className="mt-4 text-sm font-medium">
                Nenhuma programação neste filtro
              </h3>
              <p className="text-muted-foreground mt-2 max-w-sm text-xs">
                Novos disparos e automações agendadas aparecerão aqui.
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
