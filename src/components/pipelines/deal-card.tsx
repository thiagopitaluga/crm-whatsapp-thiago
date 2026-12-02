'use client';

import { useEffect, useState } from 'react';
import type {
  Deal,
  DealStatus,
  PipelineCardLayout,
  PipelineStage,
  Profile,
  Tag,
} from '@/types';
import {
  CalendarPlus,
  CalendarDays,
  Archive,
  Clock,
  Kanban,
  Trophy,
  CircleX,
  MessageCircle,
  Phone,
  Save,
  StickyNote,
  Tag as TagIcon,
  UserRound,
  Check,
} from 'lucide-react';
import { formatCurrency } from '@/lib/currency';
import { cardNotes } from '@/lib/contacts/card-notes';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { LeadTemperature } from './lead-temperature';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface DealCardProps {
  deal: Deal;
  stage: PipelineStage | null;
  onEdit: (deal: Deal) => void;
  members: Profile[];
  onValueChange: (deal: Deal, value: number) => Promise<void>;
  onStatusChange: (deal: Deal, status: DealStatus) => Promise<void>;
  onArchiveConversation: (deal: Deal) => Promise<boolean>;
  onAddNote: (deal: Deal) => void;
  onScheduleTask: (deal: Deal) => void;
  onAssign: (deal: Deal, assigneeId: string | null) => Promise<void>;
  tags: Tag[];
  onToggleTag: (deal: Deal, tag: Tag) => Promise<void>;
  onCreateTag: (deal: Deal) => void;
  stages?: PipelineStage[];
  onMoveStage?: (dealId: string, stageId: string) => Promise<void>;
  layout?: PipelineCardLayout;
  isOverlay?: boolean;
}

const DEFAULT_LAYOUT: PipelineCardLayout = {
  show_value: true,
  show_created_at: true,
  show_stage_age: true,
  show_unanswered_alert: true,
  show_last_message: true,
  show_notes: true,
  show_assignee: true,
  show_tags: true,
  show_whatsapp_button: true,
  show_quick_actions: true,
  custom_field_ids: [],
};

function stopCardInteraction(event: React.SyntheticEvent) {
  event.stopPropagation();
}

export function DealCard({
  deal,
  stage,
  onEdit,
  members,
  onValueChange,
  onStatusChange,
  onArchiveConversation,
  onAddNote,
  onScheduleTask,
  onAssign,
  tags,
  onToggleTag,
  onCreateTag,
  stages = [],
  onMoveStage,
  layout = DEFAULT_LAYOUT,
  isOverlay,
}: DealCardProps) {
  const t = useTranslations('Pipelines.card');
  const [editingValue, setEditingValue] = useState(false);
  const [value, setValue] = useState(String(deal.value ?? 0));
  const [savingValue, setSavingValue] = useState(false);
  const [movingStageId, setMovingStageId] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archived, setArchived] = useState(false);

  const contactName =
    deal.contact?.name?.trim() || deal.title || t('noContact');
  const rawPhone = deal.contact?.phone || '';
  const digits = rawPhone.replace(/\D/g, '');
  const phone = /^55\d{10,11}$/.test(digits)
    ? digits.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '+55 ($1) $2-$3')
    : rawPhone || t('noPhone');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const enteredAt = deal.stage_entered_at || deal.created_at;
  const elapsedHours = Math.max(
    0,
    Math.floor((now - new Date(enteredAt).getTime()) / 3600000)
  );
  const stageAge =
    elapsedHours >= 24
      ? Math.floor(elapsedHours / 24) + 'd'
      : elapsedHours + 'h';
  const latestConversation = deal.contact?.conversations?.reduce<
    (typeof deal.contact.conversations)[number] | undefined
  >(
    (latest, conversation) =>
      !latest ||
      new Date(conversation.last_message_at ?? 0).getTime() >
        new Date(latest.last_message_at ?? 0).getTime()
        ? conversation
        : latest,
    undefined
  );
  const lastMessage = latestConversation?.last_message_text;
  const whatsappPhone = deal.contact?.phone?.replace(/\D/g, '');
  const whatsappUrl = whatsappPhone ? `https://wa.me/${whatsappPhone}` : null;
  const assigneeName =
    deal.assignee?.full_name?.trim() || deal.assignee?.email || null;
  const contactTags = (deal.contact?.tags ?? []).filter(
    (tag) => !layout.hidden_tag_ids?.includes(tag.id)
  );
  const visibleNotes = cardNotes(deal.notes, deal.contact?.contact_notes);
  const customValues = (deal.contact?.custom_values ?? []).filter(
    (item) =>
      item.custom_field &&
      layout.custom_field_ids.includes(item.custom_field.id) &&
      item.value
  );

  async function commitValue() {
    const nextValue = Number(value);
    if (!Number.isFinite(nextValue) || nextValue < 0) {
      setValue(String(deal.value ?? 0));
      setEditingValue(false);
      return;
    }
    if (nextValue === Number(deal.value ?? 0)) {
      setEditingValue(false);
      return;
    }
    setSavingValue(true);
    await onValueChange(deal, nextValue);
    setSavingValue(false);
    setEditingValue(false);
  }

  return (
    <div
      role="button"
      tabIndex={isOverlay ? -1 : 0}
      onClick={(event) => {
        if (isOverlay) return;
        event.stopPropagation();
        onEdit(deal);
      }}
      onKeyDown={(event) => {
        if (isOverlay || event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onEdit(deal);
        }
      }}
      className={`group border-border bg-card focus-visible:ring-ring relative w-full cursor-pointer rounded-xl border px-3 py-3 text-left shadow-sm transition-[border-color,box-shadow] focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none ${
        isOverlay
          ? 'shadow-xl'
          : 'hover:border-primary/40 hover:shadow-md'
      }`}
    >
      <span
        aria-hidden
        className="absolute top-0 left-0 h-full w-1 rounded-l-xl"
        style={{ backgroundColor: stage?.color ?? '#94a3b8' }}
      />

      <div className="min-w-0 pl-1">
        <div className="flex items-center gap-1">
          <h4
            className="text-foreground min-w-0 flex-1 truncate text-sm font-semibold"
            title={contactName}
          >
            {contactName}
          </h4>
          {layout.show_unanswered_alert && deal.needs_reply && !isOverlay && (
            <span
              role="img"
              aria-label={t('needsReply')}
              title={t('needsReply')}
              className="relative inline-flex size-2.5 shrink-0"
            >
              <span className="absolute inline-flex size-full rounded-full bg-red-500/75 motion-safe:animate-ping" />
              <span className="relative inline-flex size-full rounded-full bg-red-500" />
            </span>
          )}
          {!isOverlay && stages.length > 1 && onMoveStage ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                title="Mover no Kanban"
                aria-label="Mover no Kanban"
                onClick={stopCardInteraction}
                onPointerDown={stopCardInteraction}
                className="text-muted-foreground hover:bg-muted hover:text-primary rounded p-1"
              >
                <Kanban className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="min-w-40"
                onClick={stopCardInteraction}
                onPointerDown={stopCardInteraction}
              >
                {stages.map((candidate) => (
                  <DropdownMenuItem
                    key={candidate.id}
                    disabled={
                      candidate.id === deal.stage_id || movingStageId !== null
                    }
                    onClick={(event) => {
                      stopCardInteraction(event);
                      setMovingStageId(candidate.id);
                      void onMoveStage(deal.id, candidate.id).finally(() =>
                        setMovingStageId(null)
                      );
                    }}
                  >
                    <span
                      className="mr-2 size-2 rounded-full"
                      style={{ backgroundColor: candidate.color }}
                    />
                    {candidate.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
        <p className="text-muted-foreground mt-0.5 flex min-w-0 items-center gap-1 text-xs">
          <Phone className="size-3 shrink-0" />
          <span className="min-w-0 truncate">{phone}</span>
        </p>
        {(layout.show_created_at || layout.show_stage_age !== false) && (
          <div className="text-muted-foreground mt-2 flex items-center justify-between gap-2 text-[10px]">
            {layout.show_created_at && (
              <span
                className="flex items-center gap-1"
                title="Data de entrada do lead"
              >
                <CalendarDays className="size-3" />
                {new Date(deal.created_at).toLocaleString('pt-BR', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
            {layout.show_stage_age !== false && (
              <span
                className="bg-muted ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 font-medium"
                title={
                  'Nesta etapa desde ' +
                  new Date(enteredAt).toLocaleString('pt-BR')
                }
              >
                <Clock className="size-3" />
                {stageAge}
              </span>
            )}
          </div>
        )}

        {deal.ai_analysis?.enabled && !isOverlay && <LeadTemperature key={deal.ai_analysis.conversation_id} preview={deal.ai_analysis} contactName={contactName} />}
        {layout.show_assignee && assigneeName ? (
          <div
            className="text-muted-foreground mt-2 flex min-w-0 items-center gap-1.5 text-[11px]"
            title={`Responsável: ${assigneeName}`}
          >
            <span className="bg-primary/10 text-primary flex size-4 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold">
              {assigneeName.slice(0, 1).toLocaleUpperCase()}
            </span>
            <span className="truncate">{assigneeName}</span>
          </div>
        ) : null}
      </div>

      {layout.show_tags && contactTags.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1 pl-1" aria-label="Etiquetas">
          {contactTags.map((tag) => (
            <span
              key={tag.id}
              title={tag.name}
              className="border-border bg-background/80 text-foreground inline-flex max-w-full min-w-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium"
            >
              <span
                aria-hidden
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: tag.color }}
              />
              <span className="truncate">{tag.name}</span>
            </span>
          ))}
        </div>
      )}

      {layout.show_value && (
        <div className="mt-3 pl-1">
          {editingValue && !isOverlay ? (
            <div
              className="flex items-center gap-1"
              onClick={stopCardInteraction}
              onPointerDown={stopCardInteraction}
            >
              <input
                autoFocus
                type="number"
                min="0"
                step="0.01"
                value={value}
                onChange={(event) => setValue(event.target.value)}
                onBlur={() => void commitValue()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void commitValue();
                  if (event.key === 'Escape') {
                    setValue(String(deal.value ?? 0));
                    setEditingValue(false);
                  }
                }}
                aria-label={t('editValue')}
                className="border-primary bg-background text-foreground h-7 min-w-0 flex-1 rounded-md border px-2 text-sm font-semibold outline-none"
              />
              <Save
                className={`text-primary size-3.5 ${savingValue ? 'animate-pulse' : ''}`}
              />
            </div>
          ) : (
            <button
              type="button"
              title={t('editValue')}
              aria-label={t('editValue')}
              disabled={isOverlay}
              onClick={(event) => {
                stopCardInteraction(event);
                setValue(String(deal.value ?? 0));
                setEditingValue(true);
              }}
              onPointerDown={stopCardInteraction}
              className="text-primary hover:text-primary/75 focus-visible:ring-ring rounded-md text-sm font-bold transition-colors outline-none focus-visible:ring-2 disabled:cursor-default"
            >
              {formatCurrency(deal.value, deal.currency)}
            </button>
          )}
        </div>
      )}

      {layout.show_last_message && (
        <p
          className="border-border text-muted-foreground mt-3 line-clamp-2 min-h-10 border-l-2 pl-2 text-xs leading-5"
          title={lastMessage || undefined}
        >
          {lastMessage || t('noRecentMessage')}
        </p>
      )}

      {layout.show_whatsapp_button && whatsappUrl && !isOverlay && (
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${t('openWhatsApp')} — ${contactName}`}
          onClick={stopCardInteraction}
          onPointerDown={stopCardInteraction}
          onKeyDown={stopCardInteraction}
          className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#25D366] px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#20bd5b] focus-visible:ring-2 focus-visible:ring-[#25D366] focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          <MessageCircle className="size-3.5" />
          {t('openWhatsApp')}
        </a>
      )}

      {layout.show_notes && visibleNotes && (
        <div
          className="border-primary/40 text-muted-foreground mt-3 flex gap-1.5 border-l-2 pl-2 text-xs leading-5"
          title={visibleNotes}
        >
          <StickyNote className="text-primary mt-0.5 size-3.5 shrink-0" />
          <p className="line-clamp-3">{visibleNotes}</p>
        </div>
      )}

      {customValues.length > 0 && (
        <div className="border-border/70 mt-3 space-y-1 border-t pt-2 pl-1">
          {customValues.map((item) => (
            <div
              key={item.custom_field!.id}
              className="flex items-baseline gap-1.5 text-xs"
            >
              <span className="text-muted-foreground shrink-0">
                {item.custom_field!.field_name}:
              </span>
              <span
                className="text-foreground min-w-0 truncate"
                title={item.value ?? undefined}
              >
                {item.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {!isOverlay && layout.show_quick_actions && (
        <div
          className="border-border/70 mt-3 flex items-center justify-between gap-0.5 border-t pt-2"
          onPointerDown={stopCardInteraction}
        >
          <button
            type="button"
            title={t('markWon')}
            aria-label={t('markWon')}
            onClick={(event) => {
              stopCardInteraction(event);
              void onStatusChange(deal, 'won');
            }}
            className="rounded-md p-1.5 text-emerald-600 transition-colors hover:bg-emerald-500/10 dark:text-emerald-400"
          >
            <Trophy className="size-4" />
          </button>
          <button
            type="button"
            title={t('markLost')}
            aria-label={t('markLost')}
            onClick={(event) => {
              stopCardInteraction(event);
              void onStatusChange(deal, 'lost');
            }}
            className="rounded-md p-1.5 text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400"
          >
            <CircleX className="size-4" />
          </button>
          <Dialog open={archiveOpen} onOpenChange={setArchiveOpen}>
            <button
              type="button"
              title={t('archiveConversation')}
              aria-label={t('archiveConversation')}
              disabled={!deal.contact_id || archived}
              onClick={(event) => {
                stopCardInteraction(event);
                setArchiveOpen(true);
              }}
              onPointerDown={stopCardInteraction}
              className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Archive className="size-4" />
            </button>
            <DialogContent
              onClick={stopCardInteraction}
              onPointerDown={stopCardInteraction}
            >
              <DialogHeader>
                <DialogTitle>{t('archiveTitle')}</DialogTitle>
                <DialogDescription>
                  {t('archiveDescription', { name: contactName })}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  disabled={archiving}
                  onClick={() => setArchiveOpen(false)}
                >
                  {t('archiveCancel')}
                </Button>
                <Button
                  disabled={archiving}
                  onClick={async () => {
                    setArchiving(true);
                    try {
                      const success = await onArchiveConversation(deal);
                      if (success) {
                        setArchived(true);
                        setArchiveOpen(false);
                      }
                    } finally {
                      setArchiving(false);
                    }
                  }}
                >
                  {archiving ? t('archiving') : t('archiveConfirm')}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <button
            type="button"
            title={t('addNote')}
            aria-label={t('addNote')}
            disabled={!deal.contact_id}
            onClick={(event) => {
              stopCardInteraction(event);
              onAddNote(deal);
            }}
            className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40"
          >
            <StickyNote className="size-4" />
          </button>
          <button
            type="button"
            title={t('scheduleTask')}
            aria-label={t('scheduleTask')}
            disabled={!deal.contact_id}
            onClick={(event) => {
              stopCardInteraction(event);
              onScheduleTask(deal);
            }}
            className="text-muted-foreground hover:bg-muted hover:text-primary rounded-md p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40"
          >
            <CalendarPlus className="size-4" />
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger
              title={t('manageTags')}
              aria-label={t('manageTags')}
              onClick={stopCardInteraction}
              onPointerDown={stopCardInteraction}
              className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1.5 transition-colors"
            >
              <TagIcon className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="min-w-48"
              onClick={stopCardInteraction}
              onPointerDown={stopCardInteraction}
            >
              {tags.length === 0 ? (
                <DropdownMenuItem disabled>{t('noTags')}</DropdownMenuItem>
              ) : (
                tags.map((tag) => {
                  const selected = deal.contact?.tags?.some(
                    (currentTag) => currentTag.id === tag.id
                  );
                  return (
                    <DropdownMenuItem
                      key={tag.id}
                      disabled={!deal.contact_id}
                      onClick={(event) => {
                        event.stopPropagation();
                        void onToggleTag(deal, tag);
                      }}
                    >
                      <span
                        className="size-2 rounded-full"
                        style={{ backgroundColor: tag.color }}
                      />
                      <span className="flex-1">{tag.name}</span>
                      {selected && <span aria-hidden>✓</span>}
                    </DropdownMenuItem>
                  );
                })
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={!deal.contact_id}
                // Base UI dispatches activation through the native click
                // event. `onSelect` looked correct but never opened the
                // dialog for pointer users, leaving this menu item inert.
                onClick={(event) => {
                  event.stopPropagation();
                  onCreateTag(deal);
                }}
              >
                <TagIcon className="size-4" />
                {t('createTag')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger
              title={t('assignLead')}
              aria-label={t('assignLead')}
              onClick={stopCardInteraction}
              onPointerDown={stopCardInteraction}
              className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md p-1.5 transition-colors"
            >
              <UserRound className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="min-w-44"
              onClick={stopCardInteraction}
              onPointerDown={stopCardInteraction}
            >
              <DropdownMenuItem
                disabled={deal.assigned_to == null}
                onSelect={(event) => {
                  event.stopPropagation();
                  void onAssign(deal, null);
                }}
              >
                {t('unassigned')}
              </DropdownMenuItem>
              {members.length > 0 && <DropdownMenuSeparator />}
              {members.map((member) => (
                <DropdownMenuItem
                  key={member.id}
                  disabled={deal.assigned_to === member.id}
                  onSelect={(event) => {
                    event.stopPropagation();
                    void onAssign(deal, member.id);
                  }}
                >
                  <span className="flex-1">
                    {member.full_name || member.email}
                  </span>
                  {deal.assigned_to === member.id ? (
                    <Check
                      className="ml-2 size-4"
                      aria-label="Responsável atual"
                    />
                  ) : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </div>
  );
}
