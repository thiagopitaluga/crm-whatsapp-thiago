'use client';
import { useEffect, useState } from 'react';
import {
  CalendarPlus,
  Check,
  Loader2,
  StickyNote,
  Tag as TagIcon,
  Trophy,
  UserRoundPlus,
  XCircle,
} from 'lucide-react';
import { useLocale } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { CalendarEventForm } from '@/components/tasks/calendar-event-form';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import { addContactTag } from '@/lib/contacts/tag-api';
import { CONTACT_UPDATED_EVENT } from '@/lib/contacts/events';
import type { Contact, Deal, Tag } from '@/types';

type Action = 'note' | 'assign' | 'tag' | 'won' | 'lost';
const titles: Record<Action, string> = {
  note: 'Adicionar nota',
  assign: 'Atribuir lead',
  tag: 'Adicionar tag',
  won: 'Mover para ganho',
  lost: 'Mover para perdido',
};

export function ContactQuickActions({
  contact,
  assignedUserId,
  members,
  initialDealId,
  onAssign,
  onUpdated,
}: {
  contact: Contact;
  assignedUserId: string | null;
  members: {
    user_id: string;
    full_name: string | null;
    email?: string | null;
  }[];
  initialDealId?: string;
  onAssign: (userId: string | null) => Promise<boolean>;
  onUpdated?: () => void;
}) {
  const { accountId, user, canSendMessages } = useAuth();
  const locale = useLocale();
  const [action, setAction] = useState<Action | null>(null);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [text, setText] = useState(''),
    [noteType, setNoteType] = useState('general');
  const [member, setMember] = useState(''),
    [tagId, setTagId] = useState(''),
    [search, setSearch] = useState('');
  const [tags, setTags] = useState<Tag[]>([]),
    [deals, setDeals] = useState<Deal[]>([]),
    [dealId, setDealId] = useState('');
  const [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    if (!action || !accountId) return;
    let cancelled = false;
    void Promise.all([
      createClient()
        .from('deals')
        .select('*')
        .eq('account_id', accountId)
        .eq('contact_id', contact.id)
        .order('created_at', { ascending: false }),
      action === 'tag'
        ? createClient()
            .from('tags')
            .select('*')
            .eq('account_id', accountId)
            .order('name')
        : Promise.resolve({ data: [], error: null }),
    ]).then(([d, t]) => {
      if (cancelled) return;
      if (d.error || t.error)
        setError(
          'Não foi possível carregar as opções. Feche e tente novamente.'
        );
      const rows = (d.data || []) as Deal[];
      setDeals(rows);
      setTags((t.data || []) as Tag[]);
      setDealId(
        (
          rows.find((row) => row.id === initialDealId) ||
          rows.find((row) => row.status === 'open') ||
          rows[0]
        )?.id || ''
      );
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [action, accountId, contact.id, initialDealId]);
  function open(next: Action) {
    setText('');
    setSearch('');
    setTagId('');
    setMember(assignedUserId || '');
    setError('');
    setLoading(true);
    setAction(next);
  }
  function updated() {
    window.dispatchEvent(
      new CustomEvent(CONTACT_UPDATED_EVENT, {
        detail: { contactId: contact.id },
      })
    );
    onUpdated?.();
  }
  async function save() {
    if (!action || busy || !accountId || !user) return;
    setBusy(true);
    setError('');
    try {
      const db = createClient();
      if (action === 'note') {
        const { error } = await db.from('contact_notes').insert({
          account_id: accountId,
          user_id: user.id,
          contact_id: contact.id,
          note_text: text.trim(),
          note_type: noteType,
        });
        if (error) throw error;
      } else if (action === 'tag') await addContactTag(contact.id, tagId);
      else if (action === 'assign') {
        if (member && !members.some((row) => row.user_id === member))
          throw new Error('Escolha um membro desta conta.');
        const profile = member
          ? await db
              .from('profiles')
              .select('id')
              .eq('user_id', member)
              .maybeSingle()
          : { data: null, error: null };
        if (profile.error || (member && !profile.data))
          throw new Error('O responsável não está disponível.');
        const profileId = profile.data?.id || null;
        const mutations = await Promise.all([
          db
            .from('contacts')
            .update({ assigned_to: profileId })
            .eq('account_id', accountId)
            .eq('id', contact.id)
            .select('id'),
          dealId
            ? db
                .from('deals')
                .update({ assigned_to: profileId })
                .eq('account_id', accountId)
                .eq('contact_id', contact.id)
                .eq('id', dealId)
                .select('id')
            : Promise.resolve({ data: [{ id: contact.id }], error: null }),
        ]);
        if (mutations.some((result) => result.error || !result.data?.length))
          throw new Error('Não foi possível concluir a atribuição do lead.');
        if (!(await onAssign(member || null)))
          throw new Error(
            'Lead atribuído. Não foi possível atualizar o responsável da conversa; tente novamente.'
          );
      } else {
        const deal = deals.find((row) => row.id === dealId);
        if (!deal) throw new Error('Selecione o negócio deste contato.');
        const pipeline = await db
          .from('pipelines')
          .select('id')
          .eq('account_id', accountId)
          .eq('id', deal.pipeline_id)
          .maybeSingle();
        if (!pipeline.data || pipeline.error)
          throw new Error('Funil indisponível nesta conta.');
        const stageRows = await db
          .from('pipeline_stages')
          .select('id,name,position')
          .eq('pipeline_id', deal.pipeline_id)
          .order('position');
        if (stageRows.error) throw stageRows.error;
        const names =
          action === 'won'
            ? ['won', 'ganho', 'ganhou', '수주']
            : ['lost', 'perdido', '실패'];
        let stageId = stageRows.data?.find((row) =>
          names.includes(row.name.trim().toLowerCase())
        )?.id;
        if (!stageId) {
          const name =
            locale === 'en'
              ? action === 'won'
                ? 'Won'
                : 'Lost'
              : locale === 'ko'
                ? action === 'won'
                  ? '수주'
                  : '실패'
                : action === 'won'
                  ? 'Ganho'
                  : 'Perdido';
          const created = await db
            .from('pipeline_stages')
            .insert({
              pipeline_id: deal.pipeline_id,
              name,
              color: action === 'won' ? '#22c55e' : '#ef4444',
              position:
                Math.max(
                  -1,
                  ...(stageRows.data || []).map((row) => row.position)
                ) + 1,
            })
            .select('id')
            .single();
          if (created.error || !created.data)
            throw new Error(
              'Não foi possível criar a etapa. Peça ao administrador para configurar Ganho e Perdido no funil.'
            );
          stageId = created.data.id;
        }
        const result = await db
          .from('deals')
          .update({ status: action, stage_id: stageId })
          .eq('account_id', accountId)
          .eq('contact_id', contact.id)
          .eq('id', deal.id)
          .select('id');
        if (result.error || !result.data?.length)
          throw new Error('Não foi possível atualizar o negócio.');
      }
      updated();
      setAction(null);
      toast.success(
        action === 'note'
          ? 'Nota adicionada.'
          : action === 'tag'
            ? 'Tag adicionada.'
            : action === 'assign'
              ? 'Responsável atualizado.'
              : action === 'won'
                ? 'Negócio movido para ganho.'
                : 'Negócio movido para perdido.'
      );
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Não foi possível salvar.'
      );
    } finally {
      setBusy(false);
    }
  }
  const shortcut =
    'bg-card/95 border-border/70 flex size-9 shrink-0 items-center justify-center rounded-full border shadow-md backdrop-blur-sm transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary outline-none disabled:opacity-35 sm:size-10';
  const disabled = !canSendMessages;
  return (
    <>
      <aside
        aria-label="Atalhos do contato"
        className="pointer-events-none absolute inset-y-2 right-2 z-10 flex w-11 items-center sm:right-3"
      >
        <div className="pointer-events-auto flex max-h-full w-full [scrollbar-width:none] flex-col items-center gap-1.5 overflow-y-auto py-1 sm:gap-2">
          <button
            type="button"
            className={shortcut + ' text-muted-foreground hover:text-primary'}
            title="Adicionar nota"
            aria-label="Adicionar nota"
            disabled={disabled}
            onClick={() => open('note')}
          >
            <StickyNote className="size-4" />
          </button>
          <button
            type="button"
            className={shortcut + ' text-muted-foreground hover:text-primary'}
            title="Agendar encontro"
            aria-label="Agendar encontro"
            disabled={disabled}
            onClick={() => setMeetingOpen(true)}
          >
            <CalendarPlus className="size-4" />
          </button>
          <button
            type="button"
            className={shortcut + ' text-muted-foreground hover:text-primary'}
            title="Atribuir lead"
            aria-label="Atribuir lead"
            disabled={disabled}
            onClick={() => open('assign')}
          >
            <UserRoundPlus className="size-4" />
          </button>
          <button
            type="button"
            className={shortcut + ' text-muted-foreground hover:text-primary'}
            title="Adicionar tag"
            aria-label="Adicionar tag"
            disabled={disabled}
            onClick={() => open('tag')}
          >
            <TagIcon className="size-4" />
          </button>
          <button
            type="button"
            className={
              shortcut +
              ' text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400'
            }
            title="Mover para ganho"
            aria-label="Mover para ganho"
            disabled={disabled}
            onClick={() => open('won')}
          >
            <Trophy className="size-4" />
          </button>
          <button
            type="button"
            className={shortcut + ' text-red-500 hover:bg-red-500/10'}
            title="Mover para perdido"
            aria-label="Mover para perdido"
            disabled={disabled}
            onClick={() => open('lost')}
          >
            <XCircle className="size-4" />
          </button>
        </div>
      </aside>
      <CalendarEventForm
        open={meetingOpen}
        onOpenChange={setMeetingOpen}
        contactId={contact.id}
        contactName={contact.name || contact.phone}
        onSaved={updated}
      />
      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setAction(null);
        }}
      >
        <DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{action ? titles[action] : ''}</DialogTitle>
            <DialogDescription>
              {contact.name || contact.phone}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 space-y-4 overflow-y-auto">
            {loading ? (
              <p className="text-muted-foreground flex items-center gap-2 text-sm">
                <Loader2 className="size-4 animate-spin" />
                Carregando opções...
              </p>
            ) : (
              <>
                {action === 'note' && (
                  <>
                    <textarea
                      autoFocus
                      aria-label="Texto da nota"
                      rows={5}
                      value={text}
                      onChange={(event) => setText(event.target.value)}
                      className="bg-background focus:ring-primary/20 w-full rounded-xl border p-3 text-sm outline-none focus:ring-2"
                      placeholder="Escreva uma nota sobre este contato..."
                    />
                    <div className="flex gap-2">
                      {[
                        ['general', 'Geral'],
                        ['test', 'Teste'],
                        ['problem', 'Problema'],
                      ].map(([id, label]) => (
                        <button
                          type="button"
                          key={id}
                          aria-pressed={noteType === id}
                          onClick={() => setNoteType(id)}
                          className={
                            'rounded-full border px-3 py-1.5 text-xs ' +
                            (noteType === id
                              ? 'border-primary/30 bg-primary/10 text-primary'
                              : 'text-muted-foreground')
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="text-muted-foreground text-xs">
                      Esta nota também aparece no Kanban quando a visualização
                      de notas está ativa.
                    </p>
                  </>
                )}
                {(action === 'won' ||
                  action === 'lost' ||
                  (action === 'assign' && deals.length > 0)) && (
                  <label className="block space-y-2 text-sm font-medium">
                    <span>Negócio do contato</span>
                    <select
                      aria-label="Negócio para a ação"
                      value={dealId}
                      onChange={(event) => setDealId(event.target.value)}
                      className="bg-background h-11 w-full rounded-lg border px-3"
                    >
                      <option value="">
                        {deals.length
                          ? 'Selecione o negócio'
                          : 'Nenhum negócio vinculado'}
                      </option>
                      {deals.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {action === 'assign' && (
                  <label className="block space-y-2 text-sm font-medium">
                    <span>Responsável</span>
                    <select
                      aria-label="Responsável pelo lead"
                      value={member}
                      onChange={(event) => setMember(event.target.value)}
                      className="bg-background h-11 w-full rounded-lg border px-3"
                    >
                      <option value="">Sem responsável</option>
                      {members.map((row) => (
                        <option key={row.user_id} value={row.user_id}>
                          {row.full_name || row.email}
                        </option>
                      ))}
                    </select>
                    <span className="text-muted-foreground block text-xs">
                      Atualiza o contato, a conversa e o negócio selecionado.
                    </span>
                  </label>
                )}
                {action === 'tag' && (
                  <>
                    <input
                      aria-label="Buscar tag"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Buscar etiqueta..."
                      className="bg-background h-10 w-full rounded-lg border px-3 text-sm"
                    />
                    <div className="max-h-56 space-y-1 overflow-y-auto">
                      {tags
                        .filter((tag) =>
                          tag.name
                            .toLocaleLowerCase()
                            .includes(search.toLocaleLowerCase())
                        )
                        .map((tag) => (
                          <button
                            type="button"
                            key={tag.id}
                            onClick={() => setTagId(tag.id)}
                            aria-pressed={tagId === tag.id}
                            className="hover:bg-muted flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm"
                          >
                            <span
                              className="size-2 rounded-full"
                              style={{ backgroundColor: tag.color }}
                            />
                            <span className="flex-1">{tag.name}</span>
                            {tagId === tag.id && (
                              <Check className="text-primary size-4" />
                            )}
                          </button>
                        ))}
                      {!tags.length && (
                        <p className="text-muted-foreground py-4 text-sm">
                          Cadastre uma etiqueta em Contatos para usá-la aqui.
                        </p>
                      )}
                    </div>
                  </>
                )}
                {(action === 'won' || action === 'lost') && (
                  <p className="bg-muted/40 rounded-xl p-3 text-sm leading-relaxed">
                    O negócio selecionado será movido para a etapa{' '}
                    {action === 'won' ? 'Ganho' : 'Perdido'} do mesmo funil. A
                    etapa será criada caso ainda não exista.
                  </p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="shrink-0 border-t pt-4">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setAction(null)}
            >
              Cancelar
            </Button>
            <Button
              disabled={
                busy ||
                loading ||
                !canSendMessages ||
                (action === 'note' && !text.trim()) ||
                (action === 'tag' && !tagId) ||
                ((action === 'won' || action === 'lost') && !dealId)
              }
              onClick={() => void save()}
            >
              {busy ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Check className="size-4" />
              )}
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
