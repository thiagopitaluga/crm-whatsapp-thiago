'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  ChevronsUpDown,
  Loader2,
  Search,
  UserRound,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { createClient } from '@/lib/supabase/client';
import type { Contact } from '@/types';

type ContactOption = Pick<Contact, 'id' | 'name' | 'phone'>;

function phoneLabel(value: string) {
  const digits = value.replace(/\D/g, '');
  if (/^55\d{11}$/.test(digits))
    return digits.replace(/^(55)(\d{2})(\d{5})(\d{4})$/, '+$1 ($2) $3-$4');
  if (/^55\d{10}$/.test(digits))
    return digits.replace(/^(55)(\d{2})(\d{4})(\d{4})$/, '+$1 ($2) $3-$4');
  return value;
}

export function TaskContactPicker({
  id,
  value,
  onChange,
  accountId,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  accountId: string | null;
  disabled?: boolean;
}) {
  const t = useTranslations('Tasks.form');
  const supabase = createClient();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [selectedContact, setSelected] = useState<ContactOption | null>(null);
  const selected = selectedContact?.id === value ? selectedContact : null;
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (value && accountId) {
      void supabase
        .from('contacts')
        .select('id,name,phone')
        .eq('account_id', accountId)
        .eq('id', value)
        .maybeSingle()
        .then(({ data }) => {
          if (!cancelled) setSelected(data as ContactOption | null);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [accountId, value, supabase]);

  useEffect(() => {
    if (!open || !accountId) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      setFailed(false);
      // Only allow literal search text in PostgREST's filter grammar.
      const term = search
        .replace(/[^\p{L}\p{N}\s@+.-]/gu, '')
        .trim()
        .slice(0, 100);
      const digits = term.replace(/\D/g, '');
      let query = supabase
        .from('contacts')
        .select('id,name,phone')
        .eq('account_id', accountId)
        .order('name')
        .limit(30);
      if (term)
        query = query.or(
          `name.ilike.%${term}%,phone.ilike.%${digits || term}%`
        );
      void query.then(({ data, error }) => {
        if (!cancelled) {
          setContacts((data ?? []) as ContactOption[]);
          setFailed(Boolean(error));
          setLoading(false);
        }
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [accountId, open, search, supabase]);

  function choose(contact: ContactOption | null) {
    setSelected(contact);
    onChange(contact?.id || '');
    setOpen(false);
    setSearch('');
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setLoading(true);
      }}
    >
      <PopoverTrigger
        id={id}
        disabled={disabled}
        className="bg-background focus-visible:ring-primary flex min-h-11 w-full items-center gap-3 rounded-lg border px-3 py-2 text-left outline-none focus-visible:ring-2 disabled:opacity-50"
      >
        <UserRound className="text-muted-foreground size-4 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">
            {selected?.name ||
              (value
                ? selected?.phone || t('loadingContacts')
                : t('noContact'))}
          </span>
          {selected && (
            <span className="text-muted-foreground mt-0.5 block truncate text-xs">
              {phoneLabel(selected.phone)}
            </span>
          )}
        </span>
        <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--anchor-width)] max-w-[calc(100vw-2rem)] gap-0 p-0"
      >
        <div className="relative border-b p-2">
          <Search className="text-muted-foreground pointer-events-none absolute top-5 left-5 size-4" />
          <Input
            autoFocus
            aria-label={t('searchContact')}
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setLoading(true);
            }}
            placeholder={t('searchContact')}
            className="h-10 pl-9"
          />
        </div>
        <div className="max-h-64 overflow-y-auto p-1" aria-busy={loading}>
          <button
            type="button"
            onClick={() => choose(null)}
            className="hover:bg-muted flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm"
          >
            <span className="flex-1">{t('noContact')}</span>
            {!value && <Check className="text-primary size-4" />}
          </button>
          {loading ? (
            <p
              role="status"
              className="text-muted-foreground flex items-center justify-center gap-2 p-4 text-sm"
            >
              <Loader2 className="size-4 animate-spin" />
              {t('loadingContacts')}
            </p>
          ) : failed ? (
            <p role="alert" className="p-4 text-sm text-red-500">
              {t('contactsFailed')}
            </p>
          ) : !contacts.length ? (
            <p role="status" className="text-muted-foreground p-4 text-sm">
              {t('noContactsFound')}
            </p>
          ) : (
            contacts.map((contact) => (
              <button
                type="button"
                key={contact.id}
                onClick={() => choose(contact)}
                className="hover:bg-muted flex min-h-14 w-full items-center gap-2 rounded-md px-3 py-2 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {contact.name || t('unnamedContact')}
                  </span>
                  <span className="text-muted-foreground mt-0.5 block truncate text-xs">
                    {phoneLabel(contact.phone)}
                  </span>
                </span>
                {value === contact.id && (
                  <Check className="text-primary size-4 shrink-0" />
                )}
              </button>
            ))
          )}
        </div>
        {!loading && contacts.length === 30 && (
          <p className="text-muted-foreground border-t px-3 py-2 text-xs">
            {t('refineSearch')}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
