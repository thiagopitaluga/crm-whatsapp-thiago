'use client';
import { PipelineAiAnalysisControl } from '@/components/pipelines/ai-analysis-control';

import { useState, useEffect, useRef, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import type {
  Contact,
  CustomField,
  Pipeline,
  PipelineCardLayout,
  PipelineStage,
  Deal,
  DealStatus,
  Profile,
  Tag,
} from '@/types';
import { PipelineBoard } from '@/components/pipelines/pipeline-board';
import { PipelineList } from '@/components/pipelines/pipeline-list';
import { PipelineSettings } from '@/components/pipelines/pipeline-settings';
import { DealForm } from '@/components/pipelines/deal-form';
import { LeadChatPanel } from '@/components/pipelines/lead-chat-panel';
import { TaskForm } from '@/components/tasks/task-form';
import { CalendarEventForm } from '@/components/tasks/calendar-event-form';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  endOfMonth,
  endOfYear,
  format,
  startOfMonth,
  startOfYear,
  subDays,
  subMonths,
} from 'date-fns';
import {
  CalendarDays,
  ListTodo,
  LayoutGrid,
  List,
  Video,
  ChevronRight,
  Filter,
  GitBranch,
  Plus,
  ChevronDown,
  Settings,
  Search,
  SlidersHorizontal,
  PanelsTopLeft,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCan } from '@/hooks/use-can';
import { useAuth } from '@/hooks/use-auth';
import { GatedButton } from '@/components/ui/gated-button';
import { useLocale, useTranslations } from 'next-intl';

// Spec-defined seed — name and color per the product spec.
const DEFAULT_STAGE_NAMES: Record<string, string[]> = {
  'pt-BR': [
    'Novo Lead',
    'Qualificado',
    'Proposta Enviada',
    'Negociação',
    'Ganho',
    'Perdido',
  ],
  en: ['New Lead', 'Qualified', 'Proposal Sent', 'Negotiation', 'Won', 'Lost'],
  ko: ['새 리드', '검증 완료', '제안서 발송', '협상', '성사', '실패'],
};
const DEFAULT_STAGE_COLORS = [
  '#3b82f6',
  '#eab308',
  '#f97316',
  '#8b5cf6',
  '#22c55e',
  '#ef4444',
];

function defaultStagesForLocale(locale: string) {
  const names = DEFAULT_STAGE_NAMES[locale] ?? DEFAULT_STAGE_NAMES.en;
  return names.map((name, position) => ({
    name,
    color: DEFAULT_STAGE_COLORS[position],
    position,
  }));
}

interface DealMoveHistoryEntry {
  dealId: string;
  fromStageId: string;
  toStageId: string;
}

const DEFAULT_CARD_LAYOUT: PipelineCardLayout = {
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
  hidden_stage_ids: [],
  hidden_tag_ids: [],
  list_hidden_columns: [],
};

type DateRangePreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'last7Days'
  | 'last14Days'
  | 'last30Days'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear';

const DATE_RANGE_PRESETS: Array<{ id: DateRangePreset; label: string }> = [
  { id: 'all', label: 'Máximo' },
  { id: 'today', label: 'Hoje' },
  { id: 'yesterday', label: 'Ontem' },
  { id: 'last7Days', label: 'Últimos 7 dias' },
  { id: 'last14Days', label: 'Últimos 14 dias' },
  { id: 'last30Days', label: 'Últimos 30 dias' },
  { id: 'thisMonth', label: 'Este mês' },
  { id: 'lastMonth', label: 'Mês anterior' },
  { id: 'thisYear', label: 'Este ano' },
];

function getDateRange(
  preset: Exclude<DateRangePreset, 'all'>,
  now = new Date()
) {
  switch (preset) {
    case 'today':
      return { from: now, to: now };
    case 'yesterday': {
      const yesterday = subDays(now, 1);
      return { from: yesterday, to: yesterday };
    }
    case 'last7Days':
      return { from: subDays(now, 6), to: now };
    case 'last14Days':
      return { from: subDays(now, 13), to: now };
    case 'last30Days':
      return { from: subDays(now, 29), to: now };
    case 'thisMonth':
      return { from: startOfMonth(now), to: endOfMonth(now) };
    case 'lastMonth': {
      const previousMonth = subMonths(now, 1);
      return {
        from: startOfMonth(previousMonth),
        to: endOfMonth(previousMonth),
      };
    }
    case 'thisYear':
      return { from: startOfYear(now), to: endOfYear(now) };
  }
}

function normalizeCardLayout(
  layout: PipelineCardLayout | null | undefined
): PipelineCardLayout {
  return {
    ...DEFAULT_CARD_LAYOUT,
    ...layout,
    custom_field_ids: layout?.custom_field_ids ?? [],
    hidden_stage_ids: layout?.hidden_stage_ids ?? [],
    hidden_tag_ids: layout?.hidden_tag_ids ?? [],
    list_hidden_columns: layout?.list_hidden_columns ?? [],
  };
}

function layoutStorageKey(pipelineId: string) {
  return `organizap:pipeline-card-layout:${pipelineId}`;
}

export default function PipelinesPage() {
  const t = useTranslations('Pipelines.page');
  const tCard = useTranslations('Pipelines.card');
  const locale = useLocale();
  const supabase = createClient();
  const canEditSettings = useCan('edit-settings');
  const { accountId, user, profile, accountRole, defaultCurrency } = useAuth();

  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>('');
  const [stages, setStages] = useState<PipelineStage[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [dealLoadError, setDealLoadError] = useState(false);
  const undoMoveStackRef = useRef<DealMoveHistoryEntry[]>([]);
  const redoMoveStackRef = useRef<DealMoveHistoryEntry[]>([]);
  const [members, setMembers] = useState<Profile[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [leadSearch, setLeadSearch] = useState('');
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [createdFrom, setCreatedFrom] = useState('');
  const [createdTo, setCreatedTo] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [customFieldId, setCustomFieldId] = useState('');
  const [customFieldValue, setCustomFieldValue] = useState('');
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');

  function toggleViewMode() {
    setViewMode((current) => (current === 'board' ? 'list' : 'board'));
  }

  useEffect(() => {
    // A move history belongs to the selected pipeline and must not leak when
    // the user switches to another one.
    undoMoveStackRef.current = [];
    redoMoveStackRef.current = [];
  }, [selectedPipelineId]);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [cardLayoutDraft, setCardLayoutDraft] =
    useState<PipelineCardLayout>(DEFAULT_CARD_LAYOUT);

  // Dialog / sheet state
  const [newPipelineOpen, setNewPipelineOpen] = useState(false);
  const [newPipelineName, setNewPipelineName] = useState('');
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Deal form state is lifted here so both the top-bar "Add Deal" and
  // the per-column "+" trigger the same Sheet.
  const [dealFormOpen, setDealFormOpen] = useState(false);
  const [defaultStageId, setDefaultStageId] = useState<string>('');
  const [quickNoteDeal, setQuickNoteDeal] = useState<Deal | null>(null);
  const [quickNote, setQuickNote] = useState('');
  const [savingQuickNote, setSavingQuickNote] = useState(false);
  const [taskDeal, setTaskDeal] = useState<Deal | null>(null);
  const [scheduleChoiceDeal, setScheduleChoiceDeal] = useState<Deal | null>(
    null
  );
  const [googleEventDeal, setGoogleEventDeal] = useState<Deal | null>(null);
  const [newTagDeal, setNewTagDeal] = useState<Deal | null>(null);
  const [newTagName, setNewTagName] = useState('');
  const [creatingTag, setCreatingTag] = useState(false);

  // Guard against double-seeding (React StrictMode double-effect in dev).
  const seedAttemptedForAccount = useRef<string | null>(null);
  const createdFromInputRef = useRef<HTMLInputElement>(null);
  const createdToInputRef = useRef<HTMLInputElement>(null);

  const loadPipelines = useCallback(async () => {
    if (!accountId) return [];

    const { data, error } = await supabase
      .from('pipelines')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at');
    if (error) {
      console.error('Failed to load pipelines:', error.message);
      return [];
    }
    return data ?? [];
  }, [accountId, supabase]);

  const loadStages = useCallback(
    async (pipelineId: string) => {
      const { data } = await supabase
        .from('pipeline_stages')
        .select('*')
        .eq('pipeline_id', pipelineId)
        .order('position');
      return data ?? [];
    },
    [supabase]
  );

  const loadUnansweredDealIds = useCallback(async (pipelineId: string) => {
    try {
      const response = await fetch(
        `/api/pipelines/unanswered?pipelineId=${encodeURIComponent(pipelineId)}`,
        { cache: 'no-store' }
      );
      if (!response.ok) return null;
      const result = (await response.json()) as { dealIds?: string[] };
      return new Set(result.dealIds ?? []);
    } catch {
      return null;
    }
  }, []);

  const loadDeals = useCallback(
    async (pipelineId: string) => {
      if (!accountId || (accountRole === 'agent' && !profile?.id)) return [];

      const query = supabase
        .from('deals')
        .select(
          '*, contact:contacts!inner(*, conversations(last_message_text,last_message_at), contact_notes(note_text,created_at), contact_tags(tags(*)), contact_custom_values(value, custom_field:custom_fields(id,field_name))), assignee:profiles!deals_assigned_to_fkey(*)'
        )
        .eq('pipeline_id', pipelineId)
        .eq('account_id', accountId)
        .order('created_at', { ascending: false });
      const [{ data, error }, unansweredIds, aiScores] = await Promise.all([
        query,
        loadUnansweredDealIds(pipelineId),
        fetch(`/api/ai/lead-scores?pipeline_id=${encodeURIComponent(pipelineId)}`, { cache: 'no-store' }).then(async (response) => response.ok ? (await response.json()).scores : {}).catch(() => ({})),
      ]);
      if (error) {
        console.error('Failed to load Kanban deals:', error);
        setDealLoadError(true);
        return [];
      }
      setDealLoadError(false);
      const { data: entries } = await supabase.rpc(
        'get_pipeline_stage_entry_times',
        { p_pipeline_id: pipelineId }
      );
      const stageEntries = new Map<string, string>(
        (entries ?? []).map(
          (entry: { deal_id: string; occurred_at: string }) => [
            entry.deal_id,
            entry.occurred_at,
          ]
        )
      );
      return (data ?? []).map((row) => {
        const contact = row.contact as
          | (Contact & {
              contact_tags?: { tags: Tag | null }[];
              contact_custom_values?: Array<{
                value?: string | null;
                custom_field?: Pick<CustomField, 'id' | 'field_name'> | null;
              }>;
            })
          | null;
        return {
          ...row,
          needs_reply: unansweredIds?.has(row.id) ?? false,
          ai_analysis: row.contact_id ? aiScores?.[row.contact_id] : undefined,
          stage_entered_at: stageEntries.get(row.id) ?? row.created_at,
          contact: contact
            ? {
                ...contact,
                tags: (contact.contact_tags ?? [])
                  .map((link) => link.tags)
                  .filter((tag): tag is Tag => Boolean(tag)),
                custom_values: contact.contact_custom_values ?? [],
              }
            : undefined,
        } as Deal;
      });
    },
    [accountId, accountRole, loadUnansweredDealIds, profile?.id, supabase]
  );

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;

    (async () => {
      const [membershipsResult, tagsResult, customFieldsResult] =
        await Promise.all([
          supabase
            .from('account_memberships')
            .select('user_id')
            .eq('account_id', accountId)
            .order('created_at'),
          supabase
            .from('tags')
            .select('*')
            .eq('account_id', accountId)
            .order('name'),
          supabase
            .from('custom_fields')
            .select('*')
            .eq('account_id', accountId)
            .order('field_name'),
        ]);

      if (cancelled) return;
      if (!membershipsResult.error) {
        const userIds = (membershipsResult.data ?? []).map(
          (member) => member.user_id
        );
        const profilesResult = userIds.length
          ? await supabase
              .from('profiles')
              .select('*')
              .in('user_id', userIds)
              .order('full_name')
          : { data: [], error: null };
        if (!cancelled && !profilesResult.error)
          setMembers((profilesResult.data ?? []) as Profile[]);
      }
      if (cancelled) return;
      if (!tagsResult.error) setTags((tagsResult.data ?? []) as Tag[]);
      if (!customFieldsResult.error)
        setCustomFields((customFieldsResult.data ?? []) as CustomField[]);
    })();

    return () => {
      cancelled = true;
    };
  }, [accountId, supabase]);

  const seedDefaultPipeline =
    useCallback(async (): Promise<Pipeline | null> => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) return null;
      // pipelines.account_id is NOT NULL post-017 with no DB default.
      if (!accountId) return null;

      const { data: pipeline, error } = await supabase
        .from('pipelines')
        .insert({
          user_id: user.id,
          account_id: accountId,
          name:
            locale === 'pt-BR'
              ? 'Funil de vendas'
              : locale === 'ko'
                ? '영업 파이프라인'
                : 'Sales Pipeline',
        })
        .select()
        .single();

      if (error || !pipeline) {
        console.error('Failed to seed pipeline:', error?.message);
        return null;
      }

      const stagesPayload = defaultStagesForLocale(locale).map((s) => ({
        pipeline_id: pipeline.id,
        name: s.name,
        color: s.color,
        position: s.position,
      }));
      await supabase.from('pipeline_stages').insert(stagesPayload);

      return pipeline as Pipeline;
    }, [supabase, accountId, locale]);

  // Initial load + seed-if-empty
  useEffect(() => {
    if (!accountId) {
      // Clearing account-scoped data when the active account is removed.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPipelines([]);
      setSelectedPipelineId('');
      setStages([]);
      setDeals([]);
      setDealLoadError(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      let list = await loadPipelines();

      if (list.length === 0 && seedAttemptedForAccount.current !== accountId) {
        seedAttemptedForAccount.current = accountId;
        const seeded = await seedDefaultPipeline();
        if (seeded) list = await loadPipelines();
      }

      if (cancelled) return;
      setPipelines(list);
      if (list.length > 0) {
        setSelectedPipelineId((prev) =>
          prev && list.some((p) => p.id === prev) ? prev : list[0].id
        );
      } else {
        setSelectedPipelineId('');
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [accountId, loadPipelines, seedDefaultPipeline]);

  // Load stages + deals whenever selected pipeline changes.
  // Clearing on no-selection is a legitimate sync with URL/prop
  // state; the load completion uses async setters inside promise
  // callbacks (not synchronous in the effect body).
  useEffect(() => {
    if (!selectedPipelineId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setStages([]);
      setDeals([]);
      setDealLoadError(false);
      return;
    }
    let cancelled = false;
    (async () => {
      const [s, d] = await Promise.all([
        loadStages(selectedPipelineId),
        loadDeals(selectedPipelineId),
      ]);
      if (cancelled) return;
      setStages(s);
      setDeals(d);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedPipelineId, loadStages, loadDeals]);

  const refreshPipelines = useCallback(async () => {
    const list = await loadPipelines();
    setPipelines(list);
    if (list.length === 0) setSelectedPipelineId('');
    else if (!list.some((p) => p.id === selectedPipelineId))
      setSelectedPipelineId(list[0].id);
  }, [loadPipelines, selectedPipelineId]);

  const refreshStages = useCallback(async () => {
    if (!selectedPipelineId) return;
    setStages(await loadStages(selectedPipelineId));
  }, [loadStages, selectedPipelineId]);

  const refreshDeals = useCallback(async () => {
    if (!selectedPipelineId) return;
    setDeals(await loadDeals(selectedPipelineId));
  }, [loadDeals, selectedPipelineId]);

  useEffect(() => {
    const refresh = () => { void refreshDeals(); };
    window.addEventListener('crm-ai-analysis-updated', refresh);
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      if (document.hidden || !selectedPipelineId) return;
      void fetch(`/api/ai/lead-scores?pipeline_id=${encodeURIComponent(selectedPipelineId)}`, { cache: 'no-store', signal: controller.signal })
        .then(async (response) => { if (!response.ok) return; const payload = await response.json(); if (!controller.signal.aborted) setDeals((current) => current.map((deal) => ({ ...deal, ai_analysis: deal.contact_id ? payload.scores?.[deal.contact_id] : undefined }))); }).catch(() => {});
    }, 60_000);
    return () => { controller.abort(); window.removeEventListener('crm-ai-analysis-updated', refresh); window.clearInterval(timer); };
  }, [refreshDeals, selectedPipelineId, accountId]);

  useEffect(() => {
    if (!selectedPipelineId) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void loadUnansweredDealIds(selectedPipelineId).then((ids) => {
        if (!ids || cancelled) return;
        setDeals((current) =>
          current.map((deal) => ({ ...deal, needs_reply: ids.has(deal.id) }))
        );
      });
    }, 20000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadUnansweredDealIds, selectedPipelineId]);

  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === 'visible') void refreshDeals();
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, [refreshDeals]);

  const moveDeal = useCallback(
    async (dealId: string, newStageId: string): Promise<boolean> => {
      const currentDeal = deals.find((deal) => deal.id === dealId);
      if (!currentDeal || currentDeal.stage_id === newStageId || !accountId)
        return false;

      const previousStageId = currentDeal.stage_id;
      // Show the selected column immediately, then keep it only after the
      // database confirms the account-scoped update succeeded.
      setDeals((prev) =>
        prev.map((d) =>
          d.id === dealId
            ? {
                ...d,
                stage_id: newStageId,
                stage_entered_at: new Date().toISOString(),
              }
            : d
        )
      );
      const { data, error } = await supabase
        .from('deals')
        .update({ stage_id: newStageId })
        .eq('id', dealId)
        .eq('account_id', accountId)
        .select('id')
        .maybeSingle();
      if (error || !data) {
        setDeals((prev) =>
          prev.map((deal) =>
            deal.id === dealId
              ? {
                  ...deal,
                  stage_id: previousStageId,
                  stage_entered_at: currentDeal.stage_entered_at,
                }
              : deal
          )
        );
        toast.error(t('toastFailedMoveDeal'));
        void refreshDeals();
        return false;
      }
      return true;
    },
    [accountId, deals, supabase, refreshDeals, t]
  );

  const handleDealMoved = useCallback(
    async (dealId: string, newStageId: string) => {
      const currentDeal = deals.find((deal) => deal.id === dealId);
      if (!currentDeal || currentDeal.stage_id === newStageId) return;

      const moved = await moveDeal(dealId, newStageId);
      if (!moved) return;

      undoMoveStackRef.current.push({
        dealId,
        fromStageId: currentDeal.stage_id,
        toStageId: newStageId,
      });
      redoMoveStackRef.current = [];
    },
    [deals, moveDeal]
  );

  useEffect(() => {
    function handleMoveHistoryShortcut(event: KeyboardEvent) {
      const isUndoRedoKey =
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y');
      if (!isUndoRedoKey) return;

      const target = event.target;
      const isEditing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      if (isEditing) return;

      const isRedo =
        event.key.toLowerCase() === 'y' ||
        (event.key.toLowerCase() === 'z' && event.shiftKey);
      const sourceStack = isRedo
        ? redoMoveStackRef.current
        : undoMoveStackRef.current;
      const entry = sourceStack[sourceStack.length - 1];
      if (!entry) return;

      event.preventDefault();
      sourceStack.pop();
      const targetStageId = isRedo ? entry.toStageId : entry.fromStageId;
      void moveDeal(entry.dealId, targetStageId).then((moved) => {
        if (!moved) {
          sourceStack.push(entry);
          return;
        }

        const destinationStack = isRedo
          ? undoMoveStackRef.current
          : redoMoveStackRef.current;
        destinationStack.push(entry);
      });
    }

    window.addEventListener('keydown', handleMoveHistoryShortcut);
    return () =>
      window.removeEventListener('keydown', handleMoveHistoryShortcut);
  }, [moveDeal]);

  const handleAddDeal = useCallback(
    (stageId?: string) => {
      setDefaultStageId(stageId ?? stages[0]?.id ?? '');
      setDealFormOpen(true);
    },
    [stages]
  );

  const [chatDeal, setChatDeal] = useState<Deal | null>(null);

  const handleQuickValue = useCallback(
    async (deal: Deal, value: number) => {
      setDeals((previous) =>
        previous.map((item) =>
          item.id === deal.id ? { ...item, value } : item
        )
      );
      const { error } = await supabase
        .from('deals')
        .update({ value })
        .eq('id', deal.id);
      if (error) {
        toast.error(t('toastFailedQuickUpdate'));
        void refreshDeals();
        return;
      }
      toast.success(t('toastValueUpdated'));
    },
    [refreshDeals, supabase, t]
  );

  const handleRenameStage = useCallback(
    async (stageId: string, name: string) => {
      setStages((previous) =>
        previous.map((stage) =>
          stage.id === stageId ? { ...stage, name } : stage
        )
      );
      const { error } = await supabase
        .from('pipeline_stages')
        .update({ name })
        .eq('id', stageId);
      if (error) {
        toast.error(t('toastFailedQuickUpdate'));
        void refreshStages();
      }
    },
    [refreshStages, supabase, t]
  );

  const handleQuickAssign = useCallback(
    async (deal: Deal, assigneeId: string | null) => {
      const assignee = assigneeId
        ? members.find((member) => member.id === assigneeId)
        : undefined;
      setDeals((previous) =>
        previous.map((item) =>
          item.id === deal.id
            ? {
                ...item,
                assigned_to: assigneeId ?? undefined,
                assignee,
                contact: item.contact
                  ? { ...item.contact, assigned_to: assigneeId }
                  : item.contact,
              }
            : item
        )
      );
      const { error } = await supabase.rpc('assign_deal_owner', {
        p_deal_id: deal.id,
        p_assignee_id: assigneeId,
      });
      if (error) {
        toast.error(t('toastFailedQuickUpdate'));
        void refreshDeals();
        return;
      }
      toast.success(t('toastLeadAssigned'));
      // An agent who assigns a lead to somebody else no longer has access to
      // it. Reload from the account-scoped query so the card disappears
      // immediately instead of surviving in optimistic local state.
      void refreshDeals();
    },
    [members, refreshDeals, supabase, t]
  );

  const handleQuickStatus = useCallback(
    async (deal: Deal, status: DealStatus) => {
      const matchingNames =
        status === 'won' ? ['won', 'ganho', 'ganhou'] : ['lost', 'perdido'];
      let targetStage = stages.find((stage) =>
        matchingNames.includes(stage.name.trim().toLowerCase())
      );

      if (!targetStage) {
        const position =
          Math.max(-1, ...stages.map((stage) => stage.position)) + 1;
        const { data, error } = await supabase
          .from('pipeline_stages')
          .insert({
            pipeline_id: deal.pipeline_id,
            name: status === 'won' ? 'Ganho' : 'Perdido',
            color: status === 'won' ? '#22c55e' : '#ef4444',
            position,
          })
          .select()
          .single();
        if (error || !data) {
          toast.error(t('toastFailedQuickUpdate'));
          return;
        }
        targetStage = data as PipelineStage;
        setStages((previous) => [...previous, targetStage as PipelineStage]);
      }

      setDeals((previous) =>
        previous.map((item) =>
          item.id === deal.id
            ? { ...item, status, stage_id: targetStage.id }
            : item
        )
      );
      const { error } = await supabase
        .from('deals')
        .update({ status, stage_id: targetStage.id })
        .eq('id', deal.id);
      if (error) {
        toast.error(t('toastFailedQuickUpdate'));
        void refreshDeals();
        return;
      }
      toast.success(
        status === 'won' ? t('toastMarkedWon') : t('toastMarkedLost')
      );
    },
    [refreshDeals, stages, supabase, t]
  );

  const handleArchiveConversation = useCallback(
    async (deal: Deal): Promise<boolean> => {
      try {
        const response = await fetch('/api/conversations/archive', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ dealId: deal.id }),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(result?.error || tCard('archiveError'));
        }
        toast.success(tCard('archiveSuccess'));
        void refreshDeals();
        return true;
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : tCard('archiveError')
        );
        return false;
      }
    },
    [refreshDeals, tCard]
  );

  const saveQuickNote = useCallback(async () => {
    if (!quickNoteDeal?.contact_id || !quickNote.trim() || !accountId) return;
    setSavingQuickNote(true);
    const noteText = quickNote.trim();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      toast.error(t('toastNotSignedIn'));
      setSavingQuickNote(false);
      return;
    }

    const { error } = await supabase.from('contact_notes').insert({
      contact_id: quickNoteDeal.contact_id,
      account_id: accountId,
      user_id: user.id,
      note_text: noteText,
    });
    if (error) {
      setSavingQuickNote(false);
      toast.error(t('toastFailedQuickUpdate'));
      return;
    }

    setSavingQuickNote(false);
    await refreshDeals();
    setQuickNote('');
    setQuickNoteDeal(null);
    toast.success(t('toastNoteAdded'));
  }, [accountId, quickNote, quickNoteDeal, supabase, t, refreshDeals]);

  const handleToggleTag = useCallback(
    async (deal: Deal, tag: Tag) => {
      if (!deal.contact_id) return;
      const currentTags = deal.contact?.tags ?? [];
      const hasTag = currentTags.some((currentTag) => currentTag.id === tag.id);
      const { error } = hasTag
        ? await supabase
            .from('contact_tags')
            .delete()
            .eq('contact_id', deal.contact_id)
            .eq('tag_id', tag.id)
        : await supabase.from('contact_tags').insert({
            contact_id: deal.contact_id,
            tag_id: tag.id,
          });

      if (error) {
        toast.error(t('toastFailedQuickUpdate'));
        return;
      }

      setDeals((previous) =>
        previous.map((item) => {
          if (item.id !== deal.id || !item.contact) return item;
          return {
            ...item,
            contact: {
              ...item.contact,
              tags: hasTag
                ? (item.contact.tags ?? []).filter(
                    (currentTag) => currentTag.id !== tag.id
                  )
                : [...(item.contact.tags ?? []), tag],
            },
          };
        })
      );
    },
    [supabase, t]
  );

  const handleCreateTag = useCallback(async () => {
    const name = newTagName.trim();
    if (!name || !accountId || !user || !newTagDeal) return;

    setCreatingTag(true);
    const { data, error } = await supabase
      .from('tags')
      .insert({
        user_id: user.id,
        account_id: accountId,
        name,
        color: '#8b5cf6',
      })
      .select('*')
      .single();
    setCreatingTag(false);

    if (error || !data) {
      toast.error(t('toastFailedCreateTag'));
      return;
    }

    const tag = data as Tag;
    setTags((current) =>
      [...current, tag].sort((first, second) =>
        first.name.localeCompare(second.name)
      )
    );
    await handleToggleTag(newTagDeal, tag);
    setNewTagName('');
    setNewTagDeal(null);
    toast.success(t('toastTagCreated'));
  }, [accountId, handleToggleTag, newTagDeal, newTagName, supabase, t, user]);

  const filteredDeals = deals.filter((deal) => {
    const search = leadSearch.trim().toLocaleLowerCase();
    const haystack = [
      deal.title,
      deal.contact?.name,
      deal.contact?.phone,
      deal.contact?.email,
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase();
    const matchesSearch = !search || haystack.includes(search);
    const matchesTags =
      selectedTagIds.length === 0 ||
      selectedTagIds.some((tagId) =>
        deal.contact?.tags?.some((tag) => tag.id === tagId)
      );
    // Compare local calendar days, matching the date shown in the card. Slicing
    // an ISO timestamp uses UTC and can put late-night leads in the wrong day.
    const createdDate = deal.contact?.created_at
      ? format(new Date(deal.contact.created_at), 'yyyy-MM-dd')
      : '';
    const matchesCreatedFrom =
      !createdFrom || (createdDate && createdDate >= createdFrom);
    const matchesCreatedTo =
      !createdTo || (createdDate && createdDate <= createdTo);
    const matchesAssignee =
      !assignedTo ||
      (deal.contact?.assigned_to ?? deal.assigned_to) === assignedTo;
    const customValue =
      (deal.contact?.custom_values ?? [])
        .find((item) => item.custom_field?.id === customFieldId)
        ?.value?.toLocaleLowerCase() ?? '';
    const matchesCustomField =
      !customFieldId ||
      (Boolean(customValue) &&
        (!customFieldValue.trim() ||
          customValue.includes(customFieldValue.trim().toLocaleLowerCase())));
    return (
      matchesSearch &&
      matchesTags &&
      matchesCreatedFrom &&
      matchesCreatedTo &&
      matchesAssignee &&
      matchesCustomField
    );
  });

  const activeFilterCount = [
    selectedTagIds.length > 0,
    Boolean(createdFrom),
    Boolean(createdTo),
    Boolean(assignedTo),
    Boolean(customFieldId),
  ].filter(Boolean).length;

  const clearFilters = () => {
    setLeadSearch('');
    setSelectedTagIds([]);
    setCreatedFrom('');
    setCreatedTo('');
    setAssignedTo('');
    setCustomFieldId('');
    setCustomFieldValue('');
  };

  const applyDateRange = (preset: DateRangePreset) => {
    if (preset === 'all') {
      setCreatedFrom('');
      setCreatedTo('');
      return;
    }

    const range = getDateRange(preset);
    setCreatedFrom(format(range.from, 'yyyy-MM-dd'));
    setCreatedTo(format(range.to, 'yyyy-MM-dd'));
  };

  const openDatePicker = (input: HTMLInputElement | null) => {
    if (!input) return;

    input.focus();
    try {
      input.showPicker?.();
    } catch {
      // Browsers without showPicker still open the native picker on click.
      input.click();
    }
  };

  const saveCardLayout = async () => {
    if (!selectedPipeline) return;
    const nextLayout = normalizeCardLayout(cardLayoutDraft);
    const { error } = await supabase
      .from('pipelines')
      .update({ card_layout: nextLayout })
      .eq('id', selectedPipeline.id)
      .eq('account_id', accountId);
    if (error) {
      // A deployment may reach the app just before its SQL migration. Keep
      // the editor useful in that narrow window, scoped to the specific
      // pipeline, and automatically prefer the server value once available.
      if (
        typeof window !== 'undefined' &&
        (error.code === 'PGRST204' || error.message.includes('card_layout'))
      ) {
        window.localStorage.setItem(
          layoutStorageKey(selectedPipeline.id),
          JSON.stringify(nextLayout)
        );
        setPipelines((current) =>
          current.map((pipeline) =>
            pipeline.id === selectedPipeline.id
              ? { ...pipeline, card_layout: nextLayout }
              : pipeline
          )
        );
        setLayoutOpen(false);
        toast.success('Layout salvo neste dispositivo.');
        return;
      }
      toast.error('Não foi possível salvar o layout do cartão.');
      return;
    }
    setPipelines((current) =>
      current.map((pipeline) =>
        pipeline.id === selectedPipeline.id
          ? { ...pipeline, card_layout: nextLayout }
          : pipeline
      )
    );
    setLayoutOpen(false);
    toast.success('Layout do cartão salvo.');
  };

  async function handleCreatePipeline() {
    const name = newPipelineName.trim();
    if (!name) return;
    setCreating(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      setCreating(false);
      return;
    }
    // pipelines.account_id is NOT NULL post-017 with no DB default.
    if (!accountId) {
      toast.error(t('toastNotLinkedToAccount'));
      setCreating(false);
      return;
    }

    const { data: pipeline, error } = await supabase
      .from('pipelines')
      .insert({ user_id: user.id, account_id: accountId, name })
      .select()
      .single();

    if (error || !pipeline) {
      toast.error(t('toastFailedCreatePipeline'));
      setCreating(false);
      return;
    }

    const stagesPayload = defaultStagesForLocale(locale).map((s) => ({
      pipeline_id: pipeline.id,
      name: s.name,
      color: s.color,
      position: s.position,
    }));
    await supabase.from('pipeline_stages').insert(stagesPayload);

    setNewPipelineName('');
    setNewPipelineOpen(false);
    setSelectedPipelineId(pipeline.id);
    await refreshPipelines();
    setCreating(false);
    toast.success(t('toastPipelineCreated'));
  }

  const selectedPipeline = pipelines.find((p) => p.id === selectedPipelineId);
  const selectedCardLayout = (() => {
    if (!selectedPipeline) return DEFAULT_CARD_LAYOUT;
    if (selectedPipeline.card_layout)
      return normalizeCardLayout(selectedPipeline.card_layout);
    if (typeof window === 'undefined') return DEFAULT_CARD_LAYOUT;
    try {
      const stored = window.localStorage.getItem(
        layoutStorageKey(selectedPipeline.id)
      );
      return stored
        ? normalizeCardLayout(JSON.parse(stored) as PipelineCardLayout)
        : DEFAULT_CARD_LAYOUT;
    } catch {
      return DEFAULT_CARD_LAYOUT;
    }
  })();
  const selectedBoardStages = stages.filter(
    (stage) => !selectedCardLayout.hidden_stage_ids?.includes(stage.id)
  );
  const visibleBoardStages = selectedBoardStages.length
    ? selectedBoardStages
    : stages;

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div className="bg-muted h-8 w-48 animate-pulse rounded" />
          <div className="bg-muted h-9 w-28 animate-pulse rounded-lg" />
        </div>
        <div className="flex gap-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="bg-muted/50 h-96 w-72 animate-pulse rounded-xl"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="relative space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-2 shadow-xs">
        <div className="order-1 grid min-w-0 basis-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:basis-auto">
          {/* Pipeline selector dropdown */}
          <DropdownMenu>
            <DropdownMenuTrigger className="border-border bg-card text-foreground hover:bg-muted data-[popup-open]:bg-muted inline-flex h-10 min-w-0 max-w-full items-center gap-2 rounded-lg border px-2.5 text-sm transition-colors sm:px-3">
              <Filter className="text-primary h-4 w-4" />
              <span className="min-w-0 truncate font-semibold">
                {selectedPipeline?.name ?? t('selectPipeline')}
              </span>
              <ChevronDown className="text-muted-foreground h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="border-border bg-popover text-popover-foreground w-64"
            >
              {pipelines.length === 0 && (
                <DropdownMenuItem disabled className="text-muted-foreground">
                  {t('noPipelinesYet')}
                </DropdownMenuItem>
              )}
              {pipelines.map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  onClick={() => setSelectedPipelineId(p.id)}
                  className={
                    p.id === selectedPipelineId
                      ? 'text-primary'
                      : 'text-popover-foreground'
                  }
                >
                  <Filter className="mr-2 h-3.5 w-3.5" />
                  {p.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator className="bg-border" />
              {selectedPipeline && canEditSettings && (
                <DropdownMenuItem
                  onClick={() => setSettingsOpen(true)}
                  className="text-popover-foreground"
                >
                  <Settings className="mr-2 h-3.5 w-3.5" />
                  {t('editPipeline')}
                </DropdownMenuItem>
              )}
              {canEditSettings && (
                <DropdownMenuItem
                  onClick={() => setNewPipelineOpen(true)}
                  className="text-popover-foreground"
                >
                  <Plus className="mr-2 size-3.5" />
                  {t('addPipeline')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {selectedPipeline && <PipelineAiAnalysisControl key={selectedPipeline.id} pipelineId={selectedPipeline.id} canEdit={canEditSettings} onUpdated={refreshDeals}/>}
        </div>

        <div className="order-3 ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
          {selectedPipeline && (
            <Button
              type="button"
              variant="outline"
              onClick={toggleViewMode}
              aria-label={viewMode === 'board' ? t('listView') : t('boardView')}
              title={viewMode === 'board' ? t('listView') : t('boardView')}
              className="border-border bg-card text-foreground hover:bg-muted h-10 shrink-0 gap-1.5 px-2 sm:px-3"
            >
              {viewMode === 'board' ? (
                <List className="size-4" />
              ) : (
                <LayoutGrid className="size-4" />
              )}
              <span>
                {viewMode === 'board' ? t('listView') : t('boardView')}
              </span>
            </Button>
          )}
          {selectedPipeline && (
            <GatedButton
              variant="outline"
              canAct={canEditSettings}
              gateReason="edit pipeline layout"
              onClick={() => {
                setCardLayoutDraft(selectedCardLayout);
                setLayoutOpen(true);
              }}
              className="border-border bg-card text-foreground hover:bg-muted h-10 shrink-0 px-2 text-[13px] sm:px-3 sm:text-sm"
            >
              <PanelsTopLeft className="mr-1.5 size-4" />
              <span>Editar layout</span>
            </GatedButton>
          )}
        </div>

        {/* Search and view actions share the same responsive toolbar. */}
        {pipelines.length > 0 && (
          <div className="order-2 flex min-w-[120px] flex-[1_1_200px] flex-row items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
              <Input
                value={leadSearch}
                onChange={(event) => setLeadSearch(event.target.value)}
                placeholder={t('searchLeadsPlaceholder')}
                aria-label={t('searchLeads')}
                className="border-border bg-muted text-foreground h-10 pl-9"
              />
            </div>
            <Popover>
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    aria-label="Filtrar contatos"
                    title="Filtrar contatos"
                    className="border-border bg-muted text-foreground hover:bg-accent relative inline-flex size-10 shrink-0 items-center justify-center rounded-lg border"
                  />
                }
              >
                <SlidersHorizontal className="size-4" />
                {activeFilterCount > 0 && (
                  <span className="bg-primary text-primary-foreground absolute -top-1 -right-1 rounded-full px-1 text-[10px]">
                    {activeFilterCount}
                  </span>
                )}
              </PopoverTrigger>
              <PopoverContent align="end" className="w-80 p-3">
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label className="text-muted-foreground text-xs">
                      Etiquetas
                    </Label>
                    <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                      {tags.length === 0 ? (
                        <span className="text-muted-foreground text-xs">
                          Nenhuma etiqueta criada.
                        </span>
                      ) : (
                        tags.map((tag) => {
                          const selected = selectedTagIds.includes(tag.id);
                          return (
                            <button
                              key={tag.id}
                              type="button"
                              onClick={() =>
                                setSelectedTagIds((current) =>
                                  selected
                                    ? current.filter((id) => id !== tag.id)
                                    : [...current, tag.id]
                                )
                              }
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs transition-colors ${selected ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:bg-muted'}`}
                            >
                              <span
                                className="size-1.5 rounded-full"
                                style={{ backgroundColor: tag.color }}
                              />
                              {tag.name}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label
                        htmlFor="created-from"
                        className="text-muted-foreground text-xs"
                      >
                        Lead criado a partir de
                      </Label>
                      <div className="relative">
                        <Input
                          ref={createdFromInputRef}
                          id="created-from"
                          type="date"
                          value={createdFrom}
                          onChange={(event) =>
                            setCreatedFrom(event.target.value)
                          }
                          className="h-8 min-w-0 pr-9 [&::-webkit-calendar-picker-indicator]:hidden"
                        />
                        <button
                          type="button"
                          aria-label="Selecionar data inicial"
                          onClick={() =>
                            openDatePicker(createdFromInputRef.current)
                          }
                          className="text-muted-foreground hover:text-foreground absolute top-1/2 right-1 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-sm"
                        >
                          <CalendarDays
                            aria-hidden="true"
                            className="size-3.5"
                          />
                        </button>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label
                        htmlFor="created-to"
                        className="text-muted-foreground text-xs"
                      >
                        Lead criado até
                      </Label>
                      <div className="relative">
                        <Input
                          ref={createdToInputRef}
                          id="created-to"
                          type="date"
                          value={createdTo}
                          onChange={(event) => setCreatedTo(event.target.value)}
                          className="h-8 min-w-0 pr-9 [&::-webkit-calendar-picker-indicator]:hidden"
                        />
                        <button
                          type="button"
                          aria-label="Selecionar data final"
                          onClick={() =>
                            openDatePicker(createdToInputRef.current)
                          }
                          className="text-muted-foreground hover:text-foreground absolute top-1/2 right-1 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-sm"
                        >
                          <CalendarDays
                            aria-hidden="true"
                            className="size-3.5"
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-muted-foreground text-xs">
                      Seleção rápida
                    </Label>
                    <div className="flex flex-wrap gap-1.5">
                      {DATE_RANGE_PRESETS.map((preset) => (
                        <Button
                          key={preset.id}
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => applyDateRange(preset.id)}
                          className="h-7 px-2 text-xs"
                        >
                          {preset.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor="assigned-to"
                      className="text-muted-foreground text-xs"
                    >
                      Responsável
                    </Label>
                    <select
                      id="assigned-to"
                      value={assignedTo}
                      onChange={(event) => setAssignedTo(event.target.value)}
                      className="border-input bg-background text-foreground h-8 w-full rounded-md border px-2 text-sm"
                    >
                      <option value="">Todos os usuários</option>
                      {members.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.full_name || member.email}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="border-border space-y-2 border-t pt-3">
                    <Label className="text-muted-foreground text-xs">
                      Campo personalizado do contato
                    </Label>
                    <select
                      value={customFieldId}
                      onChange={(event) => {
                        setCustomFieldId(event.target.value);
                        setCustomFieldValue('');
                      }}
                      className="border-input bg-background text-foreground h-8 w-full rounded-md border px-2 text-sm"
                    >
                      <option value="">Selecionar campo</option>
                      {customFields.map((field) => (
                        <option key={field.id} value={field.id}>
                          {field.field_name}
                        </option>
                      ))}
                    </select>
                    {customFieldId && (
                      <Input
                        value={customFieldValue}
                        onChange={(event) =>
                          setCustomFieldValue(event.target.value)
                        }
                        placeholder="Contém o valor..."
                        className="h-8"
                      />
                    )}
                  </div>
                </div>
              </PopoverContent>
            </Popover>
            {(leadSearch || activeFilterCount > 0 || customFieldValue) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={clearFilters}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="mr-1 size-3.5" />
                {t('clearFilters')}
              </Button>
            )}
          </div>
        )}
      </div>
      {pipelines.length === 0 ? (
        <div className="border-border flex flex-col items-center justify-center rounded-xl border border-dashed py-20">
          <GitBranch className="text-muted-foreground h-12 w-12" />
          <h3 className="text-foreground mt-4 text-lg font-medium">
            {t('noPipelinesYet')}
          </h3>
          <p className="text-muted-foreground mt-2 text-sm">
            {t('createToStartTracking')}
          </p>
          <GatedButton
            canAct={canEditSettings}
            gateReason="create pipelines"
            onClick={() => setNewPipelineOpen(true)}
            className="bg-primary text-primary-foreground hover:bg-primary/90 mt-4"
          >
            <Plus className="mr-1 h-4 w-4" />
            {t('createPipeline')}
          </GatedButton>
        </div>
      ) : (
        <div className="space-y-3">
          {dealLoadError && (
            <div
              role="alert"
              className="border-destructive/40 bg-destructive/10 text-destructive flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm"
            >
              <span>Não foi possível carregar os leads deste funil.</span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refreshDeals()}
              >
                Tentar novamente
              </Button>
            </div>
          )}
          {viewMode === 'board' ? (
            <PipelineBoard
              stages={visibleBoardStages}
              deals={filteredDeals}
              onDealMoved={handleDealMoved}
              onRenameStage={handleRenameStage}
              onAddDeal={handleAddDeal}
              onEditDeal={setChatDeal}
              members={members}
              onValueChange={handleQuickValue}
              onStatusChange={handleQuickStatus}
              onArchiveConversation={handleArchiveConversation}
              onAddNote={(deal) => setQuickNoteDeal(deal)}
              onScheduleTask={(deal) => setScheduleChoiceDeal(deal)}
              onAssign={handleQuickAssign}
              tags={tags}
              onToggleTag={handleToggleTag}
              onCreateTag={(deal) => {
                setNewTagName('');
                setNewTagDeal(deal);
              }}
              cardLayout={selectedCardLayout}
            />
          ) : (
            <PipelineList
              stages={stages}
              deals={filteredDeals}
              currency={defaultCurrency}
              onAddDeal={handleAddDeal}
              onEditDeal={setChatDeal}
              onDealMoved={handleDealMoved}
              hiddenColumns={selectedCardLayout.list_hidden_columns ?? []}
            />
          )}
        </div>
      )}

      <Dialog open={layoutOpen} onOpenChange={setLayoutOpen}>
        <DialogContent className="bg-popover border-border flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-md">
          <DialogHeader className="shrink-0 pr-8">
            <DialogTitle className="text-popover-foreground">
              {viewMode === 'board' ? 'Layout do Kanban' : 'Layout da lista'}
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain py-2 pr-1">
            <p className="text-muted-foreground text-sm">
              {viewMode === 'board'
                ? 'Escolha as etapas e informações que aparecem no Kanban.'
                : 'Escolha as colunas exibidas na lista. O contato sempre permanece visível.'}
            </p>
            {viewMode === 'board' ? (
              <>
                <div className="space-y-2">
                  <p className="text-foreground text-sm font-medium">
                    Colunas do funil
                  </p>
                  {stages.map((stage) => {
                    const visible = !cardLayoutDraft.hidden_stage_ids?.includes(
                      stage.id
                    );
                    return (
                      <label
                        key={stage.id}
                        className="border-border text-foreground hover:bg-muted/50 flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: stage.color }}
                          />
                          <span className="truncate">{stage.name}</span>
                        </span>
                        <Switch
                          checked={visible}
                          disabled={
                            visible &&
                            stages.filter(
                              (candidate) =>
                                !cardLayoutDraft.hidden_stage_ids?.includes(
                                  candidate.id
                                )
                            ).length <= 1
                          }
                          onCheckedChange={(checked) =>
                            setCardLayoutDraft((current) => ({
                              ...current,
                              hidden_stage_ids: checked
                                ? (current.hidden_stage_ids ?? []).filter(
                                    (id) => id !== stage.id
                                  )
                                : [
                                    ...(current.hidden_stage_ids ?? []),
                                    stage.id,
                                  ],
                            }))
                          }
                        />
                      </label>
                    );
                  })}
                </div>
                <div className="border-border border-t pt-4">
                  <p className="text-foreground mb-2 text-sm font-medium">
                    Informações do cartão
                  </p>
                </div>
                {[
                  ['show_value', 'Valor do lead'],
                  ['show_created_at', 'Data de criação do contato'],
                  ['show_stage_age', 'Tempo do lead na etapa'],
                  ['show_unanswered_alert', 'Alerta de conversa sem resposta'],
                  ['show_last_message', 'Última mensagem'],
                  ['show_notes', 'Notas'],
                  ['show_assignee', 'Responsável pela atribuição'],
                  ['show_tags', 'Etiquetas'],
                  ['show_whatsapp_button', 'Botão do WhatsApp'],
                  ['show_quick_actions', 'Ícones de atalho'],
                ].map(([key, label]) => {
                  const layoutKey = key as keyof Pick<
                    PipelineCardLayout,
                    | 'show_value'
                    | 'show_created_at'
                    | 'show_stage_age'
                    | 'show_unanswered_alert'
                    | 'show_last_message'
                    | 'show_notes'
                    | 'show_assignee'
                    | 'show_tags'
                    | 'show_whatsapp_button'
                    | 'show_quick_actions'
                  >;
                  return (
                    <label
                      key={key}
                      className="border-border text-foreground hover:bg-muted/50 flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm"
                    >
                      {label}
                      <Switch
                        checked={cardLayoutDraft[layoutKey]}
                        onCheckedChange={(checked) =>
                          setCardLayoutDraft((current) => ({
                            ...current,
                            [layoutKey]: checked,
                          }))
                        }
                      />
                    </label>
                  );
                })}
                {cardLayoutDraft.show_tags && tags.length > 0 && (
                  <div className="border-border space-y-2 border-t pt-4">
                    <p className="text-foreground text-sm font-medium">
                      Etiquetas visíveis
                    </p>
                    {tags.map((tag) => (
                      <label
                        key={tag.id}
                        className="text-foreground flex cursor-pointer items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={
                            !cardLayoutDraft.hidden_tag_ids?.includes(tag.id)
                          }
                          onChange={(event) =>
                            setCardLayoutDraft((current) => ({
                              ...current,
                              hidden_tag_ids: event.target.checked
                                ? (current.hidden_tag_ids ?? []).filter(
                                    (id) => id !== tag.id
                                  )
                                : [...(current.hidden_tag_ids ?? []), tag.id],
                            }))
                          }
                          className="accent-primary size-4"
                        />
                        <span
                          className="size-2 rounded-full"
                          style={{ backgroundColor: tag.color }}
                        />
                        {tag.name}
                      </label>
                    ))}
                  </div>
                )}
                <div className="border-border space-y-2 border-t pt-4">
                  <p className="text-foreground text-sm font-medium">
                    Campos personalizados
                  </p>
                  <p className="text-muted-foreground text-xs">
                    Eles aparecem na área de informações do cartão.
                  </p>
                  {customFields.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                      Nenhum campo personalizado criado nesta conta.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {customFields.map((field) => {
                        const checked =
                          cardLayoutDraft.custom_field_ids.includes(field.id);
                        return (
                          <label
                            key={field.id}
                            className="text-foreground flex cursor-pointer items-center gap-2 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setCardLayoutDraft((current) => ({
                                  ...current,
                                  custom_field_ids: checked
                                    ? current.custom_field_ids.filter(
                                        (id) => id !== field.id
                                      )
                                    : [...current.custom_field_ids, field.id],
                                }))
                              }
                              className="accent-primary size-4"
                            />
                            {field.field_name}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="space-y-2">
                {[
                  ['stage', 'Etapa'],
                  ['assignee', 'Responsável'],
                  ['value', 'Valor'],
                  ['stage_age', 'Tempo na etapa'],
                  ['created_at', 'Data de entrada'],
                ].map(([key, label]) => (
                  <label
                    key={key}
                    className="border-border text-foreground hover:bg-muted/50 flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm"
                  >
                    {label}
                    <Switch
                      checked={
                        !cardLayoutDraft.list_hidden_columns?.includes(key)
                      }
                      onCheckedChange={(checked) =>
                        setCardLayoutDraft((current) => ({
                          ...current,
                          list_hidden_columns: checked
                            ? (current.list_hidden_columns ?? []).filter(
                                (column) => column !== key
                              )
                            : [...(current.list_hidden_columns ?? []), key],
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
          <DialogFooter className="bg-popover/50 border-border">
            <Button
              variant="outline"
              onClick={() => setLayoutOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              Cancelar
            </Button>
            <Button
              onClick={() => void saveCardLayout()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              Salvar layout
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(newTagDeal)}
        onOpenChange={(open) => {
          if (!open) {
            setNewTagDeal(null);
            setNewTagName('');
          }
        }}
      >
        <DialogContent className="bg-popover border-border sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {t('newTag')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label
              className="text-muted-foreground"
              htmlFor="pipeline-new-tag-name"
            >
              {t('tagName')}
            </Label>
            <Input
              id="pipeline-new-tag-name"
              autoFocus
              value={newTagName}
              onChange={(event) => setNewTagName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void handleCreateTag();
              }}
              placeholder={t('tagNamePlaceholder')}
              className="bg-muted border-border text-foreground"
            />
          </div>
          <DialogFooter className="bg-popover/50 border-border">
            <Button
              variant="outline"
              onClick={() => {
                setNewTagDeal(null);
                setNewTagName('');
              }}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              onClick={() => void handleCreateTag()}
              disabled={creatingTag || !newTagName.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {creatingTag ? t('creating') : t('createTag')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* New Pipeline Dialog */}
      <Dialog open={newPipelineOpen} onOpenChange={setNewPipelineOpen}>
        <DialogContent className="bg-popover border-border sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {t('newPipeline')}
            </DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <Label className="text-muted-foreground">{t('pipelineName')}</Label>
            <Input
              value={newPipelineName}
              onChange={(e) => setNewPipelineName(e.target.value)}
              placeholder={t('pipelineNamePlaceholder')}
              className="bg-muted border-border text-foreground mt-2"
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreatePipeline();
              }}
            />
            <p className="text-muted-foreground mt-2 text-xs">
              {t('defaultStagesDesc')}
            </p>
          </div>
          <DialogFooter className="bg-popover/50 border-border">
            <Button
              variant="outline"
              onClick={() => setNewPipelineOpen(false)}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              onClick={handleCreatePipeline}
              disabled={creating || !newPipelineName.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {creating ? t('creating') : t('createPipelineBtn')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pipeline Settings */}
      {selectedPipeline && (
        <PipelineSettings
          key={selectedPipeline.id}
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          pipeline={selectedPipeline}
          stages={stages.filter(
            (stage) => stage.pipeline_id === selectedPipeline.id
          )}
          onPipelinesChanged={refreshPipelines}
          onStagesChanged={refreshStages}
        />
      )}

      <Dialog
        open={Boolean(quickNoteDeal)}
        onOpenChange={(open) => {
          if (!open) {
            setQuickNoteDeal(null);
            setQuickNote('');
          }
        }}
      >
        <DialogContent className="bg-popover border-border sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-popover-foreground">
              {t('quickNoteTitle')}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label className="text-muted-foreground">
              {quickNoteDeal?.contact?.name ||
                quickNoteDeal?.contact?.phone ||
                quickNoteDeal?.title}
            </Label>
            <Textarea
              autoFocus
              value={quickNote}
              onChange={(event) => setQuickNote(event.target.value)}
              placeholder={t('quickNotePlaceholder')}
              className="bg-muted border-border text-foreground min-h-28"
            />
          </div>
          <DialogFooter className="bg-popover/50 border-border">
            <Button
              variant="outline"
              onClick={() => {
                setQuickNoteDeal(null);
                setQuickNote('');
              }}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              {t('cancel')}
            </Button>
            <Button
              onClick={() => void saveQuickNote()}
              disabled={savingQuickNote || !quickNote.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {savingQuickNote ? t('savingNote') : t('saveNote')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Deal Form (Sheet) */}
      {chatDeal && (
        <LeadChatPanel
          key={chatDeal.id}
          deal={chatDeal}
          onClose={() => setChatDeal(null)}
          onChanged={() => void refreshDeals()}
        />
      )}
      <DealForm
        open={dealFormOpen}
        onOpenChange={setDealFormOpen}
        pipelineId={selectedPipelineId}
        stages={stages}
        defaultStageId={defaultStageId}
        onSaved={refreshDeals}
      />

      <Dialog
        open={Boolean(scheduleChoiceDeal)}
        onOpenChange={(open) => {
          if (!open) setScheduleChoiceDeal(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>O que deseja agendar?</DialogTitle>
            <DialogDescription>
              Escolha o próximo passo para{' '}
              {scheduleChoiceDeal?.contact?.name ||
                scheduleChoiceDeal?.title ||
                'este contato'}
              .
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <button
              type="button"
              className="group hover:border-primary/30 hover:bg-primary/5 focus-visible:outline-primary flex w-full items-center gap-3 rounded-xl border p-4 text-left transition-colors"
              onClick={() => {
                setTaskDeal(scheduleChoiceDeal);
                setScheduleChoiceDeal(null);
              }}
            >
              <span className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-xl">
                <ListTodo className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  Tarefa no CRM
                </span>
                <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                  Lembrete ou atividade vinculada a este lead.
                </span>
              </span>
              <ChevronRight className="text-muted-foreground size-4 shrink-0" />
            </button>
            <button
              type="button"
              className="group focus-visible:outline-primary flex w-full items-center gap-3 rounded-xl border p-4 text-left transition-colors hover:border-sky-500/30 hover:bg-sky-500/5"
              onClick={() => {
                setGoogleEventDeal(scheduleChoiceDeal);
                setScheduleChoiceDeal(null);
              }}
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400">
                <Video className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  Evento no Google / Meet
                </span>
                <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                  Reunião, visita ou videochamada no Google Agenda.
                </span>
              </span>
              <ChevronRight className="text-muted-foreground size-4 shrink-0" />
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <CalendarEventForm
        open={Boolean(googleEventDeal)}
        onOpenChange={(open) => {
          if (!open) setGoogleEventDeal(null);
        }}
        contactId={googleEventDeal?.contact_id || undefined}
        contactName={googleEventDeal?.contact?.name || googleEventDeal?.title}
      />
      <TaskForm
        open={Boolean(taskDeal)}
        onOpenChange={(open) => {
          if (!open) setTaskDeal(null);
        }}
        defaultDeal={taskDeal}
        onSaved={() => setTaskDeal(null)}
      />
    </div>
  );
}
