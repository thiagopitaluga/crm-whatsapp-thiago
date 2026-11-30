'use client';

import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatCurrency } from '@/lib/currency';
import type { Deal, PipelineStage } from '@/types';

type SortKey =
  'name' | 'stage' | 'assignee' | 'value' | 'stage_age' | 'created_at';
type SortDirection = 'asc' | 'desc';

export function PipelineList({
  stages,
  deals,
  currency,
  onAddDeal,
  onEditDeal,
  onDealMoved,
  hiddenColumns,
}: {
  stages: PipelineStage[];
  deals: Deal[];
  currency: string;
  onAddDeal: (stageId: string) => void;
  onEditDeal: (deal: Deal) => void;
  onDealMoved: (dealId: string, stageId: string) => Promise<void>;
  hiddenColumns: string[];
}) {
  const t = useTranslations('Pipelines.list');
  const locale = useLocale();
  const [now, setNow] = useState(() => Date.now());
  const [movingId, setMovingId] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const sortedStages = useMemo(
    () => [...stages].sort((a, b) => a.position - b.position),
    [stages]
  );
  const stageById = useMemo(
    () => new Map(sortedStages.map((stage) => [stage.id, stage])),
    [sortedStages]
  );
  const effectiveSortKey = hiddenColumns.includes(sortKey) ? 'name' : sortKey;
  const sortedDeals = useMemo(() => {
    const label = (deal: Deal) =>
      deal.contact?.name?.trim() || deal.title || t('noContact');
    const assignee = (deal: Deal) =>
      deal.assignee?.full_name?.trim() ||
      deal.assignee?.email ||
      t('unassigned');
    const numericValue = (deal: Deal) => {
      switch (effectiveSortKey) {
        case 'value':
          return Number(deal.value || 0);
        case 'stage_age':
          return Math.max(
            0,
            now - new Date(deal.stage_entered_at || deal.created_at).getTime()
          );
        case 'created_at':
          return new Date(deal.created_at).getTime();
        default:
          return 0;
      }
    };
    return [...deals].sort((a, b) => {
      let comparison = 0;
      if (
        effectiveSortKey === 'value' ||
        effectiveSortKey === 'stage_age' ||
        effectiveSortKey === 'created_at'
      ) {
        comparison = numericValue(a) - numericValue(b);
      } else {
        const left =
          effectiveSortKey === 'stage'
            ? stageById.get(a.stage_id)?.name || ''
            : effectiveSortKey === 'assignee'
              ? assignee(a)
              : label(a);
        const right =
          effectiveSortKey === 'stage'
            ? stageById.get(b.stage_id)?.name || ''
            : effectiveSortKey === 'assignee'
              ? assignee(b)
              : label(b);
        comparison = left.localeCompare(right, locale, { sensitivity: 'base' });
      }
      if (comparison === 0) {
        comparison = label(a).localeCompare(label(b), locale, {
          sensitivity: 'base',
        });
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
  }, [deals, effectiveSortKey, locale, now, sortDirection, stageById, t]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(interval);
  }, []);

  function changeSort(key: SortKey) {
    if (effectiveSortKey === key) {
      setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDirection('asc');
    }
  }

  const allColumns: { key: SortKey; label: string }[] = [
    { key: 'name', label: t('contactColumn') },
    { key: 'stage', label: t('stageColumn') },
    { key: 'assignee', label: t('assigneeColumn') },
    { key: 'value', label: t('valueColumn') },
    { key: 'stage_age', label: t('stageAgeColumn') },
    { key: 'created_at', label: t('createdColumn') },
  ];
  const columns = allColumns.filter(
    (column) => !hiddenColumns.includes(column.key)
  );

  return (
    <section
      className="border-border bg-card overflow-hidden rounded-xl border"
      aria-label={t('viewLabel')}
    >
      <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <span className="text-muted-foreground text-sm">
          {t('leadCount', { count: deals.length })}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button type="button" variant="outline" size="sm" />}
          >
            <Plus className="size-3.5" />
            {t('addDeal')}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {sortedStages.map((stage) => (
              <DropdownMenuItem
                key={stage.id}
                onClick={() => onAddDeal(stage.id)}
              >
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: stage.color }}
                />
                {stage.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] table-auto text-left text-sm">
          <thead className="bg-muted/20 text-muted-foreground">
            <tr>
              {columns.map(({ key, label }) => (
                <th
                  key={key}
                  scope="col"
                  aria-sort={
                    effectiveSortKey === key
                      ? sortDirection === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                  className="border-border border-b px-4 py-2.5 font-medium whitespace-nowrap"
                >
                  <button
                    type="button"
                    onClick={() => changeSort(key)}
                    aria-label={t(
                      effectiveSortKey === key && sortDirection === 'asc'
                        ? 'sortDescending'
                        : 'sortAscending',
                      { column: label }
                    )}
                    className="hover:text-foreground inline-flex items-center gap-1.5"
                  >
                    {label}
                    {effectiveSortKey === key ? (
                      sortDirection === 'asc' ? (
                        <ArrowUp className="size-3.5" />
                      ) : (
                        <ArrowDown className="size-3.5" />
                      )
                    ) : (
                      <ArrowUpDown className="size-3.5 opacity-50" />
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {sortedDeals.map((deal) => {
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
                <tr
                  key={deal.id}
                  className="hover:bg-muted/30 transition-colors"
                >
                  {columns.map(({ key }) => (
                    <td key={key} className="px-4 py-3 align-middle">
                      {key === 'name' && (
                        <button
                          type="button"
                          onClick={() => onEditDeal(deal)}
                          className="focus-visible:outline-primary max-w-64 min-w-36 text-left focus-visible:rounded focus-visible:outline-2"
                          aria-label={t('openLead', { name })}
                        >
                          <span
                            className="text-foreground hover:text-primary block truncate font-semibold"
                            title={name}
                          >
                            {name}
                          </span>
                          {phone && (
                            <span className="text-muted-foreground block truncate text-xs">
                              {phone}
                            </span>
                          )}
                        </button>
                      )}
                      {key === 'stage' && (
                        <select
                          aria-label={t('moveLead', { name })}
                          value={deal.stage_id}
                          disabled={movingId === deal.id}
                          onChange={(event) => {
                            setMovingId(deal.id);
                            void onDealMoved(
                              deal.id,
                              event.target.value
                            ).finally(() => setMovingId(null));
                          }}
                          className="bg-background border-border text-foreground h-8 max-w-44 min-w-28 rounded-md border px-2 text-xs"
                        >
                          {sortedStages.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.name}
                            </option>
                          ))}
                        </select>
                      )}
                      {key === 'assignee' && (
                        <span
                          className="text-muted-foreground block max-w-40 truncate text-xs"
                          title={assignee}
                        >
                          {assignee}
                        </span>
                      )}
                      {key === 'value' && (
                        <span className="text-primary font-semibold whitespace-nowrap">
                          {formatCurrency(
                            deal.value,
                            deal.currency || currency
                          )}
                        </span>
                      )}
                      {key === 'stage_age' && (
                        <span
                          className="text-muted-foreground text-xs whitespace-nowrap"
                          title={t('enteredAt', {
                            date: new Date(enteredAt).toLocaleString(locale),
                          })}
                        >
                          {stageAge}
                        </span>
                      )}
                      {key === 'created_at' && (
                        <span
                          className="text-muted-foreground text-xs whitespace-nowrap"
                          title={t('createdAt')}
                        >
                          {new Date(deal.created_at).toLocaleDateString(locale)}
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {sortedDeals.length === 0 && (
        <p className="text-muted-foreground px-4 py-5 text-sm">
          {t('emptyStage')}
        </p>
      )}
    </section>
  );
}
