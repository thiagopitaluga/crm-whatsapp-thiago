'use client';
import { useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  Copy,
  Paperclip,
  Pencil,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  groupStatusClasses,
  groupStatusLabels,
  type GroupChannel,
  type WorkspaceBroadcast,
} from '@/lib/whatsapp/group-workspace';
export function GroupBroadcastHistory({
  rows,
  channels,
  canManage,
  expandedId,
  onExpand,
  onNew,
  onEdit,
  onDuplicate,
  onDelete,
  onRetry,
  deletingId,
}: {
  rows: WorkspaceBroadcast[];
  channels: GroupChannel[];
  canManage: boolean;
  expandedId: string | null;
  onExpand: (id: string | null) => void;
  onNew: () => void;
  onEdit: (row: WorkspaceBroadcast) => void;
  onDuplicate: (row: WorkspaceBroadcast) => void;
  onDelete: (row: WorkspaceBroadcast) => void;
  onRetry: (row: WorkspaceBroadcast) => void;
  deletingId: string | null;
}) {
  const [filter, setFilter] = useState('all');
  const [channel, setChannel] = useState('');
  const visible = rows.filter(
    (row) =>
      (filter === 'all' ||
        (filter === 'active' &&
          ['scheduled', 'sending'].includes(row.status)) ||
        (filter === 'history' &&
          !['scheduled', 'sending'].includes(row.status))) &&
      (!channel || row.sender_channel_id === channel)
  );
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Disparos para grupos</h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Acompanhe mensagens, anexos e o resultado de cada envio.
          </p>
        </div>
        {canManage && (
          <Button onClick={onNew}>
            <Plus className="size-4" />
            Adicionar disparo
          </Button>
        )}
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            ['all', 'Todos'],
            ['active', 'Programados e ativos'],
            ['history', 'Histórico'],
          ].map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
              className={`min-h-9 rounded-full border px-3 text-xs font-medium ${filter === id ? 'bg-primary/10 border-primary/30 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          aria-label="Filtrar disparos por número"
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
      </div>
      {!visible.length ? (
        <div className="bg-card rounded-2xl border border-dashed py-14 text-center">
          <Send className="text-muted-foreground/40 mx-auto size-9" />
          <h3 className="mt-4 text-sm font-medium">
            Nenhum disparo neste filtro
          </h3>
          <p className="text-muted-foreground mt-2 text-xs">
            Crie um disparo para escolher grupos, mensagem e programação.
          </p>
        </div>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {visible.map((row) => {
            const expanded = expandedId === row.id;
            return (
              <article
                key={row.id}
                className={`bg-card min-w-0 overflow-hidden rounded-2xl border ${expanded ? 'xl:col-span-2' : ''}`}
              >
                <div className="p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl">
                      <Send className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold break-words">
                        {row.name}
                      </h3>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {channels.find(
                          (item) => item.id === row.sender_channel_id
                        )?.label || 'Conexão padrão'}{' '}
                        · {row.total_groups} grupos
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-medium ${groupStatusClasses[row.status] || groupStatusClasses.cancelled}`}
                    >
                      {groupStatusLabels[row.status] || row.status}
                    </span>
                  </div>
                  <p className="text-muted-foreground mt-4 line-clamp-2 text-sm break-words">
                    {row.message_text.replaceAll('{{todos}}', '@todos') ||
                      row.media_name}
                  </p>
                  {row.media_name && (
                    <p className="text-primary mt-2 flex items-center gap-1.5 text-xs">
                      <Paperclip className="size-3.5 shrink-0" />
                      <span className="truncate">{row.media_name}</span>
                    </p>
                  )}
                  <div className="bg-muted mt-4 h-1.5 overflow-hidden rounded-full">
                    <div
                      className="bg-primary h-full rounded-full"
                      style={{
                        width: `${Math.min(100, (row.sent_count / Math.max(1, row.total_groups)) * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="text-muted-foreground mt-2 flex flex-wrap justify-between gap-2 text-xs">
                    <span>
                      {row.sent_count}/{row.total_groups} enviados
                      {row.failed_count > 0
                        ? ` · ${row.failed_count} falhas`
                        : ''}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="size-3" />
                      {new Date(row.scheduled_at).toLocaleString('pt-BR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>
                  {row.last_error && (
                    <p className="text-destructive bg-destructive/5 mt-3 rounded-lg p-2 text-xs">
                      {row.last_error}
                    </p>
                  )}
                </div>
                <footer className="bg-muted/15 flex flex-wrap items-center gap-1.5 border-t p-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-expanded={expanded}
                    onClick={() => onExpand(expanded ? null : row.id)}
                  >
                    Ver detalhes
                    <ChevronDown
                      className={`size-3.5 ${expanded ? 'rotate-180' : ''}`}
                    />
                  </Button>
                  <div className="ml-auto flex flex-wrap gap-1.5">
                    {canManage && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Duplicar ${row.name}`}
                        onClick={() => onDuplicate(row)}
                      >
                        <Copy className="size-3.5" />
                      </Button>
                    )}
                    {canManage && row.status === 'scheduled' && (
                      <Button
                        variant="outline"
                        size="icon-sm"
                        aria-label={`Editar ${row.name}`}
                        onClick={() => onEdit(row)}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                    )}
                    {canManage &&
                      ['failed', 'partial'].includes(row.status) &&
                      row.group_broadcast_targets.some(
                        (target) => target.status === 'failed'
                      ) && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => onRetry(row)}
                        >
                          Reenviar falhas
                        </Button>
                      )}
                    {canManage &&
                      ['scheduled', 'failed'].includes(row.status) && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-destructive"
                          aria-label={`Excluir ${row.name}`}
                          disabled={deletingId === row.id}
                          onClick={() => onDelete(row)}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      )}
                  </div>
                </footer>
                {expanded && (
                  <div className="space-y-5 border-t p-4 sm:p-5">
                    <div>
                      <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                        Mensagem completa
                      </p>
                      <p className="mt-2 text-sm leading-relaxed break-words whitespace-pre-wrap">
                        {row.message_text.replaceAll('{{todos}}', '@todos')}
                      </p>
                    </div>
                    <div>
                      <h4 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                        Resultados por grupo
                      </h4>
                      <ul className="mt-3 divide-y">
                        {row.group_broadcast_targets.map((target) => (
                          <li
                            key={target.group_jid}
                            className="flex flex-wrap items-start justify-between gap-2 py-3 text-xs"
                          >
                            <span className="font-medium">
                              {target.group_subject}
                            </span>
                            <span
                              className={
                                target.status === 'failed'
                                  ? 'text-destructive'
                                  : 'text-muted-foreground'
                              }
                            >
                              {target.status === 'sent'
                                ? `Enviado${target.sent_at ? ` · ${new Date(target.sent_at).toLocaleString('pt-BR')}` : ''}`
                                : target.status === 'failed'
                                  ? target.error_message || 'Falhou'
                                  : target.status === 'uncertain'
                                    ? 'Confira o envio no WhatsApp'
                                    : 'Pendente'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
