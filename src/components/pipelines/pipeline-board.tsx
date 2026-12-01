'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  closestCorners,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import type {
  Deal,
  DealStatus,
  PipelineCardLayout,
  PipelineStage,
  Profile,
  Tag,
} from '@/types';
import { DealCard } from './deal-card';
import { StageSettingsButton } from './stage-settings';
import { KanbanNavigator } from './kanban-navigator';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { formatCurrency } from '@/lib/currency';
import { useTranslations } from 'next-intl';

interface PipelineBoardProps {
  stages: PipelineStage[];
  deals: Deal[];
  onDealMoved: (dealId: string, newStageId: string) => Promise<void>;
  onRenameStage: (stageId: string, name: string) => Promise<void>;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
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
  cardLayout: PipelineCardLayout;
}

interface BoardPanState {
  pointerId: number;
  startX: number;
  startScrollLeft: number;
}

export function PipelineBoard({
  stages,
  deals,
  onDealMoved,
  onRenameStage,
  onAddDeal,
  onEditDeal,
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
  cardLayout,
}: PipelineBoardProps) {
  const { defaultCurrency } = useAuth();
  const [activeDealId, setActiveDealId] = useState<string | null>(null);
  const [isBoardPanning, setIsBoardPanning] = useState(false);
  const [edgeAutoScrollEnabled, setEdgeAutoScrollEnabled] = useState(true);
  const boardScrollRef = useRef<HTMLDivElement>(null);
  const boardPanRef = useRef<BoardPanState | null>(null);

  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages]
  );

  const dealsByStage = useMemo(() => {
    const map = new Map<string, Deal[]>();
    for (const stage of sortedStages) map.set(stage.id, []);
    for (const deal of deals) {
      const bucket = map.get(deal.stage_id);
      if (bucket) bucket.push(deal);
    }
    return map;
  }, [sortedStages, deals]);

  const sensors = useSensors(
    // 5px activation distance avoids clicks being interpreted as drags.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Keyboard drag support: focus a card, Space to pick up, arrows to move,
    // Space to drop, Escape to cancel.
    useSensor(KeyboardSensor)
  );

  const activeDeal = activeDealId
    ? (deals.find((d) => d.id === activeDealId) ?? null)
    : null;

  // A two-finger sideways gesture on a laptop touchpad emits wheel deltaX.
  // Listen on the Kanban's main area, including search and filters: a gesture
  // started above the columns should move them too. Leave vertical gestures
  // and any open dialog's own scrolling to the browser.
  useEffect(() => {
    const board = boardScrollRef.current;
    const main = board?.closest('main');
    if (!board || !main) return;

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY))
        return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="menu"]')
      )
        return;

      const maxScroll = board.scrollWidth - board.clientWidth;
      if (maxScroll <= 0) return;

      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? board.clientWidth
            : 1;
      const next = Math.max(
        0,
        Math.min(maxScroll, board.scrollLeft + event.deltaX * unit)
      );
      event.preventDefault();
      board.scrollLeft = next;
    };

    main.addEventListener('wheel', handleWheel, { passive: false });
    return () => main.removeEventListener('wheel', handleWheel);
  }, []);

  // Lets users reveal stages without having to first drag the native scrollbar.
  // The listener is restricted to the board's visible vertical area, so moving
  // through controls above or below the Kanban cannot move its columns.
  useEffect(() => {
    const board = boardScrollRef.current;
    if (!board || !edgeAutoScrollEnabled) return;

    const edgeThreshold = 56;
    const maxSpeed = 72;
    let velocity = 0;
    let frame = 0;

    const stop = () => {
      velocity = 0;
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
    };

    const tick = () => {
      if (!velocity) return;

      const previousScrollLeft = board.scrollLeft;
      board.scrollLeft += velocity;
      if (board.scrollLeft === previousScrollLeft) {
        stop();
        return;
      }

      frame = window.requestAnimationFrame(tick);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;

      const bounds = board.getBoundingClientRect();
      const isOverVisibleBoard =
        event.clientY >= Math.max(0, bounds.top) &&
        event.clientY <= Math.min(window.innerHeight, bounds.bottom);

      if (!isOverVisibleBoard || board.scrollWidth <= board.clientWidth) {
        stop();
        return;
      }

      // Manual board panning owns the horizontal axis until the pointer is
      // released. This keeps the hand gesture predictable near a screen edge.
      if (boardPanRef.current) {
        stop();
        return;
      }

      const fromLeft = event.clientX;
      const fromRight = window.innerWidth - event.clientX;
      if (fromLeft <= edgeThreshold) {
        velocity = -maxSpeed * Math.max(0.25, 1 - fromLeft / edgeThreshold);
      } else if (fromRight <= edgeThreshold) {
        velocity = maxSpeed * Math.max(0.25, 1 - fromRight / edgeThreshold);
      } else {
        stop();
        return;
      }

      if (!frame) frame = window.requestAnimationFrame(tick);
    };

    const handlePointerLeave = () => stop();
    window.addEventListener('pointermove', handlePointerMove, {
      passive: true,
    });
    window.addEventListener('blur', handlePointerLeave);
    document.addEventListener('visibilitychange', handlePointerLeave);

    return () => {
      stop();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('blur', handlePointerLeave);
      document.removeEventListener('visibilitychange', handlePointerLeave);
    };
  }, [deals.length, edgeAutoScrollEnabled, sortedStages.length]);

  function finishBoardPan(pointerId?: number) {
    const pan = boardPanRef.current;
    if (!pan || (pointerId !== undefined && pan.pointerId !== pointerId)) {
      return;
    }

    const board = boardScrollRef.current;
    boardPanRef.current = null;
    setIsBoardPanning(false);

    if (!board) return;
    board.style.scrollBehavior = '';
    board.style.scrollSnapType = '';
    if (board.hasPointerCapture(pan.pointerId)) {
      board.releasePointerCapture(pan.pointerId);
    }
  }

  function handleBoardPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    // Cards retain their normal drag-and-drop behavior. The hand gesture is
    // deliberately reserved for the board's empty/background areas and does
    // not interfere with buttons, inputs, menus, or links inside a card.
    if (event.pointerType === 'touch' || event.button !== 0) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        'a, button, input, textarea, select, [role="button"], [role="menu"]'
      )
    ) {
      return;
    }

    const board = event.currentTarget;
    if (board.scrollWidth <= board.clientWidth) return;

    event.preventDefault();
    board.setPointerCapture(event.pointerId);
    board.style.scrollBehavior = 'auto';
    board.style.scrollSnapType = 'none';
    boardPanRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: board.scrollLeft,
    };
    setIsBoardPanning(true);
  }

  function handleBoardPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = boardPanRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;

    event.preventDefault();
    event.currentTarget.scrollLeft =
      pan.startScrollLeft - (event.clientX - pan.startX);
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveDealId(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveDealId(null);
    const { active, over } = event;
    if (!over) return;
    const dealId = String(active.id);
    const targetStageId = String(over.id);

    const deal = deals.find((d) => d.id === dealId);
    if (!deal || deal.stage_id === targetStageId) return;
    if (!sortedStages.some((s) => s.id === targetStageId)) return;

    void onDealMoved(dealId, targetStageId);
  }

  function handleDragCancel() {
    setActiveDealId(null);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <div
        ref={boardScrollRef}
        className={`pipeline-scroll flex snap-x snap-mandatory gap-3 overflow-x-auto pb-4 lg:snap-none ${
          isBoardPanning ? 'cursor-grabbing select-none' : 'cursor-grab'
        }`}
        onPointerDown={handleBoardPointerDown}
        onPointerMove={handleBoardPointerMove}
        onPointerUp={(event) => finishBoardPan(event.pointerId)}
        onPointerCancel={(event) => finishBoardPan(event.pointerId)}
        onLostPointerCapture={(event) => finishBoardPan(event.pointerId)}
      >
        {sortedStages.map((stage) => {
          const stageDeals = dealsByStage.get(stage.id) ?? [];
          const totalValue = stageDeals.reduce(
            (s, d) => s + Number(d.value || 0),
            0
          );
          return (
            <StageColumn
              key={stage.id}
              stage={stage}
              deals={stageDeals}
              totalValue={totalValue}
              currency={defaultCurrency}
              onAddDeal={onAddDeal}
              onRenameStage={onRenameStage}
              onEditDeal={onEditDeal}
              members={members}
              onValueChange={onValueChange}
              onStatusChange={onStatusChange}
              onArchiveConversation={onArchiveConversation}
              onAddNote={onAddNote}
              onScheduleTask={onScheduleTask}
              onAssign={onAssign}
              tags={tags}
              onToggleTag={onToggleTag}
              onCreateTag={onCreateTag}
              stages={sortedStages}
              onMoveStage={onDealMoved}
              layout={cardLayout}
            />
          );
        })}
      </div>

      <KanbanNavigator
        boardRef={boardScrollRef}
        stages={sortedStages}
        edgeAutoScrollEnabled={edgeAutoScrollEnabled}
        onEdgeAutoScrollEnabledChange={setEdgeAutoScrollEnabled}
      />

      <DragOverlay
        dropAnimation={{
          duration: 200,
          easing: 'cubic-bezier(0.2, 0, 0, 1)',
        }}
      >
        {activeDeal ? (
          <div className="opacity-90">
            <DealCard
              deal={activeDeal}
              stage={
                sortedStages.find((s) => s.id === activeDeal.stage_id) ?? null
              }
              onEdit={() => {}}
              isOverlay
              members={[]}
              onValueChange={async () => {}}
              onStatusChange={async () => {}}
              onArchiveConversation={async () => false}
              onAddNote={() => {}}
              onScheduleTask={() => {}}
              onAssign={async () => {}}
              tags={[]}
              onToggleTag={async () => {}}
              onCreateTag={() => {}}
              stages={[]}
              layout={cardLayout}
            />
          </div>
        ) : null}
      </DragOverlay>

      <style jsx>{`
        .pipeline-scroll {
          overscroll-behavior-x: contain;
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        /* The board remains horizontally scrollable by touchpad, Shift+wheel,
           dragging a card and screen-edge hover, but never renders a native
           scrollbar track or thumb. */
        .pipeline-scroll::-webkit-scrollbar {
          width: 0;
          height: 0;
          display: none;
          background: transparent;
        }
        .pipeline-scroll::-webkit-scrollbar-track,
        .pipeline-scroll::-webkit-scrollbar-thumb,
        .pipeline-scroll::-webkit-scrollbar-thumb:hover {
          background: transparent;
        }
      `}</style>
    </DndContext>
  );
}

function StageColumn({
  stage,
  deals,
  totalValue,
  currency,
  onAddDeal,
  onRenameStage,
  onEditDeal,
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
  stages,
  onMoveStage,
  layout,
}: {
  stage: PipelineStage;
  deals: Deal[];
  totalValue: number;
  currency: string;
  onAddDeal: (stageId: string) => void;
  onRenameStage: (stageId: string, name: string) => Promise<void>;
  onEditDeal: (deal: Deal) => void;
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
  stages: PipelineStage[];
  onMoveStage: (dealId: string, stageId: string) => Promise<void>;
  layout: PipelineCardLayout;
}) {
  const t = useTranslations('Pipelines.board');
  const { setNodeRef, isOver } = useDroppable({ id: stage.id });
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(stage.name);

  function saveName() {
    const nextName = name.trim();
    setEditingName(false);
    if (!nextName || nextName === stage.name) {
      setName(stage.name);
      return;
    }
    void onRenameStage(stage.id, nextName);
  }

  return (
    // On mobile each column is `w-[85vw]` (with a reasonable min/max)
    // so the next column's edge peeks in — a "there's more here" hint.
    // snap-start lands each column cleanly when swiping. On lg+ we
    // restore the flex-1 share-the-row behavior. The droppable ref is
    // on the inner messages region below — intentionally NOT here, so
    // a drag over the column header doesn't highlight the whole column.
    <div className="border-border bg-muted/55 flex w-[85vw] max-w-[320px] min-w-[260px] shrink-0 snap-start flex-col rounded-xl border p-4 lg:w-auto lg:max-w-none lg:flex-1 lg:shrink lg:basis-[260px] lg:snap-none">
      {/* 3px colored top border — sits above the column's padding */}
      <div
        className="-mx-4 -mt-4 h-[3px] rounded-t-xl"
        style={{ backgroundColor: stage.color }}
      />
      <div className="flex items-center justify-between gap-2 pt-3">
        {editingName ? (
          <input
            autoFocus
            value={name}
            placeholder="Novo nome de etapa"
            aria-label="Novo nome de etapa"
            onChange={(event) => setName(event.target.value)}
            onBlur={saveName}
            onKeyDown={(event) => {
              if (event.key === 'Enter') saveName();
              if (event.key === 'Escape') {
                setName(stage.name);
                setEditingName(false);
              }
            }}
            className="border-primary bg-background text-foreground h-7 min-w-0 flex-1 rounded border px-2 text-sm font-semibold outline-none"
          />
        ) : (
          <button
            type="button"
            title="Editar nome da etapa"
            onClick={() => setEditingName(true)}
            className="text-foreground hover:text-primary min-w-0 flex-1 truncate text-left text-sm font-semibold"
          >
            {stage.name}
          </button>
        )}
        <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium">
          {deals.length}
        </span>
        <StageSettingsButton stage={stage} tags={tags} />
      </div>
      <p className="text-muted-foreground text-xs">
        {formatCurrency(totalValue, currency)}
      </p>

      <Button
        variant="ghost"
        size="sm"
        onClick={() => onAddDeal(stage.id)}
        className="border-border text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground mt-3 w-full justify-start border border-dashed bg-transparent"
      >
        <Plus className="mr-1 h-3 w-3" />
        {t('addDeal')}
      </Button>

      <div
        ref={setNodeRef}
        className={`mt-3 flex flex-1 flex-col gap-2 rounded-lg transition-all ${
          isOver
            ? 'bg-primary/5 outline-primary outline outline-2 outline-offset-2 outline-dashed'
            : ''
        }`}
      >
        {deals.length === 0 ? (
          <div className="border-border text-muted-foreground flex flex-1 items-center justify-center rounded-lg border-2 border-dashed py-10 text-xs">
            {t('dropDealHere')}
          </div>
        ) : (
          deals.map((deal) => (
            <DraggableDealCard
              key={deal.id}
              deal={deal}
              stage={stage}
              onEdit={onEditDeal}
              members={members}
              onValueChange={onValueChange}
              onStatusChange={onStatusChange}
              onArchiveConversation={onArchiveConversation}
              onAddNote={onAddNote}
              onScheduleTask={onScheduleTask}
              onAssign={onAssign}
              tags={tags}
              onToggleTag={onToggleTag}
              onCreateTag={onCreateTag}
              stages={stages}
              onMoveStage={onMoveStage}
              layout={layout}
            />
          ))
        )}
      </div>
    </div>
  );
}

function DraggableDealCard({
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
  stages,
  onMoveStage,
  layout,
}: {
  deal: Deal;
  stage: PipelineStage;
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
  stages: PipelineStage[];
  onMoveStage: (dealId: string, stageId: string) => Promise<void>;
  layout: PipelineCardLayout;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: deal.id,
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      style={{ opacity: isDragging ? 0.3 : 1, touchAction: 'none' }}
      data-kanban-card
      className="cursor-default"
    >
      <DealCard
        deal={deal}
        stage={stage}
        onEdit={onEdit}
        members={members}
        onValueChange={onValueChange}
        onStatusChange={onStatusChange}
        onArchiveConversation={onArchiveConversation}
        onAddNote={onAddNote}
        onScheduleTask={onScheduleTask}
        onAssign={onAssign}
        tags={tags}
        onToggleTag={onToggleTag}
        onCreateTag={onCreateTag}
        stages={stages}
        onMoveStage={onMoveStage}
        layout={layout}
      />
    </div>
  );
}
