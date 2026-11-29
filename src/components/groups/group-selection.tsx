'use client';
import { useId, useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Download,
  FolderOpen,
  Loader2,
  Pencil,
  Save,
  Search,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { MAX_BROADCAST_GROUPS } from '@/lib/whatsapp/group-broadcast-input';
import {
  selectedPresetGroups,
  type GroupAudience,
  type WorkspaceGroup,
} from '@/lib/whatsapp/group-workspace';

export function GroupSelection({
  groups,
  selected,
  onSelectionChange,
  audiences,
  channelId,
  canManage,
  loading,
  onPresetSaved,
  onOrganize,
  onExport,
  exportingGroup,
  canExport,
}: {
  groups: WorkspaceGroup[];
  selected: Set<string>;
  onSelectionChange: (value: Set<string>) => void;
  audiences: GroupAudience[];
  channelId: string;
  canManage: boolean;
  loading?: boolean;
  onPresetSaved: () => void;
  onOrganize?: (group: WorkspaceGroup) => void;
  onExport?: (group: WorkspaceGroup) => void;
  exportingGroup?: string | null;
  canExport?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [adminOnly, setAdminOnly] = useState(false);
  const [category, setCategory] = useState('');
  const [preset, setPreset] = useState('');
  const [savingOpen, setSavingOpen] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [saving, setSaving] = useState(false);
  const id = useId();
  const admins = groups.filter((group) => group.is_admin).length;
  const categories = [
    ...new Set(groups.map((group) => group.folder).filter(Boolean)),
  ] as string[];
  const visible = useMemo(
    () =>
      groups.filter(
        (group) =>
          (!adminOnly || group.is_admin) &&
          (!category || group.folder === category) &&
          [group.subject, ...(group.labels || [])]
            .join(' ')
            .toLocaleLowerCase()
            .includes(search.trim().toLocaleLowerCase())
      ),
    [groups, adminOnly, category, search]
  );
  const presets = audiences.filter(
    (item) => !item.sender_channel_id || item.sender_channel_id === channelId
  );
  const allSelected =
    visible.length > 0 &&
    visible.every((group) => selected.has(group.group_jid));
  function toggle(jid: string) {
    const next = new Set(selected);
    if (next.has(jid)) next.delete(jid);
    else if (next.size < MAX_BROADCAST_GROUPS) next.add(jid);
    else {
      toast.info(`Selecione até ${MAX_BROADCAST_GROUPS} grupos.`);
      return;
    }
    setPreset('');
    onSelectionChange(next);
  }
  function toggleVisible() {
    const next = new Set(selected);
    visible.forEach((group) => {
      if (allSelected) next.delete(group.group_jid);
      else if (next.size < MAX_BROADCAST_GROUPS) next.add(group.group_jid);
    });
    if (!allSelected && visible.some((group) => !next.has(group.group_jid)))
      toast.info(`Selecione até ${MAX_BROADCAST_GROUPS} grupos.`);
    setPreset('');
    onSelectionChange(next);
  }
  async function savePreset(event: React.FormEvent) {
    event.preventDefault();
    if (!presetName.trim() || !selected.size || saving) return;
    setSaving(true);
    try {
      const response = await fetch('/api/whatsapp/group-center', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'audience',
          name: presetName.trim(),
          group_jids: [...selected],
          sender_channel_id: channelId || null,
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(
          result.error || 'Não foi possível salvar a predefinição.'
        );
      setSavingOpen(false);
      setPresetName('');
      onPresetSaved();
      toast.success('Predefinição salva para os próximos disparos.');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível salvar.'
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="bg-card min-w-0 overflow-hidden rounded-2xl border">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <UsersRound className="text-primary size-4" />
            Escolha os grupos
          </h3>
          <p className="text-muted-foreground mt-1 text-xs">
            {groups.length} disponíveis neste número
          </p>
        </div>
        <span className="bg-primary/10 text-primary rounded-full px-3 py-1.5 text-xs font-semibold">
          {selected.size} selecionados
        </span>
      </header>
      <div className="space-y-3 border-b p-4">
        <div className="relative">
          <Search className="text-muted-foreground pointer-events-none absolute top-3 left-3 size-4" />
          <Input
            aria-label="Buscar grupos"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar pelo nome ou etiqueta"
            className="h-10 pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[
            [false, 'Todos', UsersRound],
            [true, 'Sou administrador', ShieldCheck],
          ].map(([value, label, Icon]) => {
            const FilterIcon = Icon as typeof UsersRound;
            return (
              <button
                type="button"
                key={String(value)}
                aria-pressed={adminOnly === value}
                onClick={() => setAdminOnly(value as boolean)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium ${adminOnly === value ? 'bg-primary/10 border-primary/30 text-primary' : 'text-muted-foreground hover:bg-muted'}`}
              >
                <FilterIcon className="size-3.5" />
                {label as string}
                <span className="ml-0.5 opacity-70">
                  {value ? admins : groups.length}
                </span>
              </button>
            );
          })}
        </div>
        {categories.length > 0 && (
          <details className="bg-muted/30 rounded-lg px-3 py-2">
            <summary className="text-muted-foreground cursor-pointer text-xs">
              Categorias de grupos
            </summary>
            <p className="text-muted-foreground mt-2 text-xs">
              Categorias que você criou para organizar seus grupos.
            </p>
            <select
              aria-label="Filtrar por categoria"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="bg-background mt-2 h-9 w-full rounded-lg border px-2 text-xs"
            >
              <option value="">Todas as categorias</option>
              {categories.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </details>
        )}
        <div className="bg-primary/5 border-primary/15 space-y-2 rounded-xl border p-3">
          <label
            htmlFor={id + '-preset'}
            className="text-primary flex items-center gap-2 text-xs font-semibold"
          >
            <Bookmark className="size-3.5" />
            Predefinições de grupos
          </label>
          <div className="flex flex-wrap gap-2">
            <select
              id={id + '-preset'}
              value={preset}
              disabled={loading}
              onChange={(event) => {
                setPreset(event.target.value);
                const saved = presets.find(
                  (item) => item.id === event.target.value
                );
                if (!saved) return;
                const available = selectedPresetGroups(
                  saved,
                  groups,
                  channelId,
                  adminOnly
                );
                onSelectionChange(
                  new Set(available.slice(0, MAX_BROADCAST_GROUPS))
                );
                if (available.length !== saved.group_jids.length)
                  toast.info(
                    'Foram selecionados os grupos da predefinição disponíveis neste número.'
                  );
              }}
              className="bg-background h-10 min-w-0 flex-[1_1_12rem] rounded-lg border px-2 text-xs"
            >
              <option value="">
                {presets.length
                  ? 'Escolher predefinição'
                  : 'Nenhuma predefinição salva'}
              </option>
              {presets.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.group_jids.length} grupos
                </option>
              ))}
            </select>
            {canManage && (
              <Button
                type="button"
                variant="outline"
                className="h-10"
                disabled={!selected.size || loading}
                onClick={() => setSavingOpen(true)}
              >
                <Save className="size-4" />
                Salvar seleção
              </Button>
            )}
          </div>
          <p className="text-muted-foreground text-xs">
            Salve uma seleção e reutilize-a em outros disparos deste número.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={!visible.length || loading}
            onClick={toggleVisible}
            className="text-primary min-h-8 text-xs font-medium disabled:opacity-40"
          >
            {allSelected ? 'Desmarcar resultados' : 'Selecionar resultados'} (
            {visible.length})
          </button>
          {selected.size > 0 && (
            <button
              type="button"
              onClick={() => {
                onSelectionChange(new Set());
                setPreset('');
              }}
              className="text-muted-foreground hover:text-foreground min-h-8 text-xs"
            >
              Limpar seleção
            </button>
          )}
        </div>
      </div>
      <div className="max-h-96 divide-y overflow-y-auto">
        {loading ? (
          <p className="text-muted-foreground flex items-center justify-center gap-2 p-8 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Carregando grupos...
          </p>
        ) : visible.length ? (
          visible.map((group) => (
            <div
              key={group.group_jid}
              className={`flex items-center gap-1 px-2 ${selected.has(group.group_jid) ? 'bg-primary/5' : 'hover:bg-muted/30'}`}
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={selected.has(group.group_jid)}
                onClick={() => toggle(group.group_jid)}
                className="flex min-w-0 flex-1 items-center gap-3 p-3 text-left"
              >
                <span
                  className={`flex size-5 shrink-0 items-center justify-center rounded-md border ${selected.has(group.group_jid) ? 'bg-primary border-primary text-primary-foreground' : 'border-muted-foreground/30'}`}
                >
                  {selected.has(group.group_jid) && (
                    <Check className="size-3.5" />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {group.subject}
                  </span>
                  <span className="text-muted-foreground mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span>{group.participant_count} participantes</span>
                    {group.is_admin && (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                        <ShieldCheck className="size-3" />
                        Admin
                      </span>
                    )}
                    {group.folder && <span>{group.folder}</span>}
                  </span>
                </span>
              </button>
              {canManage && canExport && group.is_admin && onExport && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Exportar participantes de ${group.subject}`}
                  disabled={exportingGroup === group.group_jid}
                  onClick={() => onExport(group)}
                >
                  {exportingGroup === group.group_jid ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Download className="size-4" />
                  )}
                </Button>
              )}
              {canManage && onOrganize && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Organizar ${group.subject}`}
                  onClick={() => onOrganize(group)}
                >
                  <Pencil className="size-4" />
                </Button>
              )}
            </div>
          ))
        ) : (
          <div className="text-muted-foreground flex flex-col items-center p-8 text-center">
            <FolderOpen className="mb-3 size-7 opacity-40" />
            <p className="text-sm">
              {adminOnly
                ? 'Nenhum grupo administrado neste filtro.'
                : 'Nenhum grupo encontrado.'}
            </p>
            <p className="mt-2 text-xs">
              Confira o número selecionado ou atualize a lista de grupos.
            </p>
          </div>
        )}
      </div>
      <Dialog
        open={savingOpen}
        onOpenChange={(open) => {
          if (!saving) setSavingOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Salvar predefinição</DialogTitle>
            <DialogDescription>
              Guarde os {selected.size} grupos selecionados para usar em novos
              disparos.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => void savePreset(event)}
            className="space-y-5"
          >
            <label className="block space-y-2 text-sm font-medium">
              <span>Nome da predefinição</span>
              <Input
                autoFocus
                required
                maxLength={120}
                value={presetName}
                onChange={(event) => setPresetName(event.target.value)}
                placeholder="Ex.: Clientes VIP ou Equipe comercial"
              />
            </label>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSavingOpen(false)}
                disabled={saving}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={saving || !presetName.trim()}>
                {saving ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Bookmark className="size-4" />
                )}
                Salvar predefinição
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
