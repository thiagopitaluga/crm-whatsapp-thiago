'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Clock3, Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { formatCurrency } from '@/lib/currency';
import type { Deal, PipelineStage } from '@/types';

export function PipelineList({
  stages,
  deals,
  currency,
  onAddDeal,
  onEditDeal,
  onDealMoved,
}: {
  stages: PipelineStage[];
  deals: Deal[];
  currency: string;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
  onDealMoved: (dealId: string, stageId: string) => Promise<void>;
}) {
  const t = useTranslations('Pipelines.list');
  const locale = useLocale();
  const [now, setNow] = useState(() => Date.now());
  const [movingId, setMovingId] = useState<string | null>(null);
  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages]
  );

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <div className="space-y-4" aria-label={t('viewLabel')}>
      {sortedStages.map((stage) => {
        const stageDeals = deals.filter((deal) => deal.stage_id === stage.id);
        const total = stageDeals.reduce(
          (sum, deal) => sum + Number(deal.value || 0),
          0
        );
        return (
          <section
            key={stage.id}
            className="border-border bg-card overflow-hidden rounded-xl border"
            aria-label={`${stage.name}: ${stageDeals.length}`}
          >
            <div className="bg-muted/40 flex flex-wrap items-center gap-2 border-b px-4 py-3">
              <span
                className="size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: stage.color }}
                aria-hidden="true"
              />
              <h2 className="text-foreground min-w-0 font-semibold">
                {stage.name}
              </h2>
              <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">
                {stageDeals.length}
              </span>
              <span className="text-muted-foreground ml-auto text-xs">
                {formatCurrency(total, currency)}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => onAddDeal(stage.id)}
              >
                <Plus className="size-3.5" />
                <span className="hidden sm:inline">{t('addDeal')}</span>
                <span className="sr-only sm:hidden">{t('addDeal')}</span>
              </Button>
            </div>
            {stageDeals.length ? (
              <div className="divide-border divide-y">
                {stageDeals.map((deal) => {
                  const name =
                    deal.contact?.name?.trim() || deal.title || t('noContact');
                  const rawPhone = deal.contact?.phone || '';
                  const digits = rawPhone.replace(/\D/g, '');
                  const phone = /^55\d{10,11}$/.test(digits)
                    ? digits.replace(
                        /^55(\d{2})(\d{4,5})(\d{4})$/,
                        '+55 ($1) $2-$3'
                      )
                    : rawPhone;
                  const enteredAt = deal.stage_entered_at || deal.created_at;
                  const hours = Math.max(
                    0,
                    Math.floor((now - new Date(enteredAt).getTime()) / 3600000)
                  );
                  const stageAge =
                    hours >= 24 ? `${Math.floor(hours / 24)}d` : `${hours}h`;
                  const assignee =
                    deal.assignee?.full_name?.trim() ||
                    deal.assignee?.email ||
                    t('unassigned');
                  return (
                    <div
                      key={deal.id}
                      className="hover:bg-muted/30 grid min-w-0 gap-2 px-4 py-3 transition-colors sm:grid-cols-[minmax(0,2fr)_minmax(130px,1fr)_minmax(120px,1fr)_auto] sm:items-center"
                    >
                      <button
                        type="button"
                        onClick={() => onEditDeal(deal)}
                        className="focus-visible:outline-primary min-w-0 text-left focus-visible:rounded focus-visible:outline-2"
                        aria-label={t('openLead', { name })}
                      >
                        <span className="text-foreground hover:text-primary block truncate text-sm font-semibold">
                          {name}
                        </span>
                        {phone && (
                          <span className="text-muted-foreground block truncate text-xs">
                            {phone}
                          </span>
                        )}
                      </button>
                      <select
                        aria-label={t('moveLead', { name })}
                        value={deal.stage_id}
                        disabled={movingId === deal.id}
                        onChange={(event) => {
                          setMovingId(deal.id);
                          void onDealMoved(deal.id, event.target.value).finally(
                            () => setMovingId(null)
                          );
                        }}
                        className="bg-background border-border text-foreground h-9 min-w-0 rounded-md border px-2 text-xs sm:h-8"
                      >
                        {sortedStages.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.name}
                          </option>
                        ))}
                      </select>
                      <span
                        className="text-muted-foreground min-w-0 truncate text-xs"
                        title={assignee}
                      >
                        {assignee}
                      </span>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:justify-end">
                        <span className="text-primary font-semibold whitespace-nowrap">
                          {formatCurrency(
                            deal.value,
                            deal.currency || currency
                          )}
                        </span>
                        <span
                          className="text-muted-foreground inline-flex items-center gap-1 whitespace-nowrap"
                          title={t('enteredAt', {
                            date: new Date(enteredAt).toLocaleString(locale),
                          })}
                        >
                          <Clock3 className="size-3.5" />
                          {stageAge}
                        </span>
                        <span
                          className="text-muted-foreground inline-flex items-center gap-1 whitespace-nowrap"
                          title={t('createdAt')}
                        >
                          <CalendarDays className="size-3.5" />
                          {new Date(deal.created_at).toLocaleDateString(locale)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-muted-foreground px-4 py-5 text-sm">
                {t('emptyStage')}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
