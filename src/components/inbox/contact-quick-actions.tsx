'use client';
import { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  CalendarPlus,
  Check,
  Loader2,
  Plus,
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
import type { Contact, Deal, PipelineStage, Tag } from '@/types';

type Action = 'note' | 'assign' | 'tag' | 'move' | 'won' | 'lost';
const titles: Record<Action, string> = {
  note: 'Adicionar nota',
  assign: 'Atribuir lead',
  tag: 'Adicionar etiqueta',
  move: 'Mover de funil ou etapa',
  won: 'Mover para ganho',
  lost: 'Mover para perdido',
};
const tagColors = ['#8b5cf6', '#3b82f6', '#10b981', '#f59e0b', '#ef4444'];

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
  const [creatingTag, setCreatingTag] = useState(false),
    [newTagName, setNewTagName] = useState(''),
    [newTagColor, setNewTagColor] = useState(tagColors[0]);
  const [tags, setTags] = useState<Tag[]>([]),
    [deals, setDeals] = useState<Deal[]>([]);
  const [pipelines, setPipelines] = useState<{ id: string; name: string }[]>(
      []
    ),
    [stages, setStages] = useState<PipelineStage[]>([]),
    [pipelineId, setPipelineId] = useState(''),
    [stageId, setStageId] = useState('');
  const [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    if (!action || !accountId) return;
    let cancelled = false;
    void Promise.all([
      action === 'assign' ||
      action === 'move' ||
      action === 'won' ||
      action === 'lost'
        ? createClient()
            .from('deals')
            .select('*')
            .eq('account_id', accountId)
            .eq('contact_id', contact.id)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      action === 'tag'
        ? createClient()
            .from('tags')
            .select('*')
            .eq('account_id', accountId)
            .order('name')
        : Promise.resolve({ data: [], error: null }),
      action === 'move'
        ? createClient()
            .from('pipelines')
            .select('id,name')
            .eq('account_id', accountId)
            .order('name')
        : Promise.resolve({ data: [], error: null }),
    ]).then(async ([d, t, p]) => {
      if (cancelled) return;
      if (d.error || t.error || p.error)
        setError(
          'Não foi possível carregar as opções. Feche e tente novamente.'
        );
      const dealRows = (d.data || []) as Deal[];
      const pipelineRows = (p.data || []) as { id: string; name: string }[];
      setDeals(dealRows);
      setTags((t.data || []) as Tag[]);
      setPipelines(pipelineRows);
      if (action === 'move' && pipelineRows.length) {
        const stageResult = await createClient()
          .from('pipeline_stages')
          .select('id,pipeline_id,name,position')
          .in(
            'pipeline_id',
            pipelineRows.map((row) => row.id)
          )
          .order('position');
        if (cancelled) return;
        if (stageResult.error)
          setError(
            'Não foi possível carregar as etapas. Feche e tente novamente.'
          );
        const stageRows = (stageResult.data || []) as PipelineStage[];
        const activeDeal =
          dealRows.find((row) => row.id === initialDealId) ||
          dealRows.find((row) => row.status === 'open') ||
          dealRows[0];
        const activePipelineId = activeDeal?.pipeline_id || pipelineRows[0].id;
        setStages(stageRows);
        setPipelineId(activePipelineId);
        setStageId(
          stageRows.find((row) => row.id === activeDeal?.stage_id)?.id ||
            stageRows.find((row) => row.pipeline_id === activePipelineId)?.id ||
            ''
        );
      }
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
    setCreatingTag(false);
    setNewTagName('');
    setNewTagColor(tagColors[0]);
    setMember(assignedUserId || '');
    setPipelineId('');
    setStageId('');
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
  const selectedDeal =
    deals.find((row) => row.id === initialDealId) ||
    deals.find((row) => row.status === 'open') ||
    deals[0];
  async function createAndAddTag() {
    const name = newTagName.trim();
    if (!name || busy || !accountId || !user) return;
    if (
      tags.some(
        (tag) => tag.name.toLocaleLowerCase() === name.toLocaleLowerCase()
      )
    ) {
      setError('Essa etiqueta já existe. Selecione-a na lista.');
      setCreatingTag(false);
      setSearch(name);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { data, error } = await createClient()
        .from('tags')
        .insert({
          account_id: accountId,
          user_id: user.id,
          name,
          color: newTagColor,
        })
        .select('*')
        .single();
      if (error || !data)
        throw error || new Error('Não foi possível criar a etiqueta.');
      setTags((current) =>
        [...current, data as Tag].sort((a, b) => a.name.localeCompare(b.name))
      );
      await addContactTag(contact.id, data.id);
      updated();
      setAction(null);
      toast.success('Etiqueta criada e adicionada.');
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Não foi possível criar a etiqueta.'
      );
    } finally {
      setBusy(false);
    }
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
          selectedDeal
            ? db
                .from('deals')
                .update({ assigned_to: profileId })
                .eq('account_id', accountId)
                .eq('contact_id', contact.id)
                .eq('id', selectedDeal.id)
                .select('id')
            : Promise.resolve({ data: [{ id: contact.id }], error: null }),
        ]);
        if (mutations.some((result) => result.error || !result.data?.length))
          throw new Error('Não foi possível concluir a atribuição do lead.');
        if (!(await onAssign(member || null)))
          throw new Error(
            'Lead atribuído. Não foi possível atualizar o responsável da conversa; tente novamente.'
          );
      } else if (action === 'move') {
        const deal = selectedDeal;
        if (!deal) throw new Error('Nenhum negócio vinculado a este contato.');
        if (!pipelines.some((row) => row.id === pipelineId))
          throw new Error('Selecione um funil desta conta.');
        const stage = stages.find(
          (row) => row.id === stageId && row.pipeline_id === pipelineId
        );
        if (!stage) throw new Error('Selecione uma etapa deste funil.');
        const stageName = stage.name.trim().toLocaleLowerCase();
        const status = ['won', 'ganho', 'ganhou', '수주'].includes(stageName)
          ? 'won'
          : ['lost', 'perdido', '실패'].includes(stageName)
            ? 'lost'
            : 'open';
        const result = await db
          .from('deals')
          .update({ pipeline_id: pipelineId, stage_id: stageId, status })
          .eq('account_id', accountId)
          .eq('contact_id', contact.id)
          .eq('id', deal.id)
          .select('id');
        if (result.error || !result.data?.length)
          throw new Error('Não foi possível mover o lead.');
      } else {
        const deal = selectedDeal;
        if (!deal) throw new Error('Nenhum negócio vinculado a este contato.');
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
              : action === 'move'
                ? 'Lead movido para a etapa selecionada.'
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
            title="Adicionar etiqueta"
            aria-label="Adicionar etiqueta"
            disabled={disabled}
            onClick={() => open('tag')}
          >
            <TagIcon className="size-4" />
          </button>
          <button
            type="button"
            className={shortcut + ' text-muted-foreground hover:text-primary'}
            title="Mover de funil ou etapa"
            aria-label="Mover de funil ou etapa"
            disabled={disabled}
            onClick={() => open('move')}
          >
            <ArrowRightLeft className="size-4" />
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
                      Atualiza o contato, a conversa e o negócio vinculado.
                    </span>
                  </label>
                )}
                {action === 'move' &&
                  (selectedDeal ? (
                    <div className="space-y-4">
                      <label className="block space-y-2 text-sm font-medium">
                        <span>Funil de vendas</span>
                        <select
                          aria-label="Funil de destino"
                          value={pipelineId}
                          onChange={(event) => {
                            const nextPipelineId = event.target.value;
                            setPipelineId(nextPipelineId);
                            setStageId(
                              stages.find(
                                (row) => row.pipeline_id === nextPipelineId
                              )?.id || ''
                            );
                          }}
                          className="bg-background h-11 w-full rounded-lg border px-3"
                        >
                          {pipelines.map((row) => (
                            <option key={row.id} value={row.id}>
                              {row.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block space-y-2 text-sm font-medium">
                        <span>Etapa</span>
                        <select
                          aria-label="Etapa de destino"
                          value={stageId}
                          onChange={(event) => setStageId(event.target.value)}
                          disabled={
                            !stages.some(
                              (row) => row.pipeline_id === pipelineId
                            )
                          }
                          className="bg-background h-11 w-full rounded-lg border px-3"
                        >
                          {!stages.some(
                            (row) => row.pipeline_id === pipelineId
                          ) && (
                            <option value="">
                              Este funil não possui etapas
                            </option>
                          )}
                          {stages
                            .filter((row) => row.pipeline_id === pipelineId)
                            .map((row) => (
                              <option key={row.id} value={row.id}>
                                {row.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    </div>
                  ) : (
                    <p className="text-muted-foreground text-sm">
                      Nenhum negócio vinculado a este contato.
                    </p>
                  ))}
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
                      {!tags.length && !creatingTag && (
                        <p className="text-muted-foreground py-4 text-sm">
                          Nenhuma etiqueta cadastrada. Crie uma abaixo.
                        </p>
                      )}
                    </div>
                    {creatingTag ? (
                      <div className="bg-muted/40 space-y-3 rounded-xl border p-3">
                        <label className="block space-y-1.5 text-sm font-medium">
                          <span>Nova etiqueta</span>
                          <input
                            autoFocus
                            aria-label="Nome da nova etiqueta"
                            maxLength={40}
                            value={newTagName}
                            onChange={(event) =>
                              setNewTagName(event.target.value)
                            }
                            placeholder="Nome da etiqueta"
                            className="bg-background h-10 w-full rounded-lg border px-3 text-sm"
                          />
                        </label>
                        <div
                          className="flex flex-wrap gap-2"
                          aria-label="Cor da etiqueta"
                        >
                          {tagColors.map((color) => (
                            <button
                              key={color}
                              type="button"
                              aria-label={`Cor ${color}`}
                              aria-pressed={newTagColor === color}
                              onClick={() => setNewTagColor(color)}
                              className="border-background focus-visible:ring-primary size-7 rounded-full border-2 focus-visible:ring-2"
                              style={{
                                backgroundColor: color,
                                outline:
                                  newTagColor === color
                                    ? `2px solid ${color}`
                                    : undefined,
                              }}
                            />
                          ))}
                        </div>
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => setCreatingTag(false)}
                          >
                            Cancelar
                          </Button>
                          <Button
                            size="sm"
                            disabled={busy || !newTagName.trim()}
                            onClick={() => void createAndAddTag()}
                          >
                            {busy && (
                              <Loader2 className="size-4 animate-spin" />
                            )}
                            Criar e adicionar
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        variant="outline"
                        className="w-full"
                        onClick={() => setCreatingTag(true)}
                      >
                        <Plus className="size-4" /> Nova etiqueta
                      </Button>
                    )}
                  </>
                )}
                {(action === 'won' || action === 'lost') && (
                  <p className="bg-muted/40 rounded-xl p-3 text-sm leading-relaxed">
                    {selectedDeal ? (
                      <>
                        Confirma mover este lead para{' '}
                        {action === 'won' ? 'Ganho' : 'Perdido'}?
                      </>
                    ) : (
                      'Nenhum negócio vinculado a este contato.'
                    )}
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
                (action === 'move' &&
                  (!selectedDeal ||
                    !stageId ||
                    (selectedDeal.pipeline_id === pipelineId &&
                      selectedDeal.stage_id === stageId))) ||
                ((action === 'won' || action === 'lost') && !selectedDeal)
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
