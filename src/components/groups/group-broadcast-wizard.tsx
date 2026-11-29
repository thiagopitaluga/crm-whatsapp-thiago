'use client';
import { useId, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  CalendarClock,
  Check,
  FileText,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Mic,
  Paperclip,
  Send,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  uploadAccountMedia,
  MEDIA_MAX_BYTES_BY_KIND,
} from '@/lib/storage/upload-media';
import {
  MAX_BROADCAST_GROUPS,
  parseGroupBroadcastInput,
  type GroupContentKind,
  type GroupRecurrence,
} from '@/lib/whatsapp/group-broadcast-input';
import {
  composeGroupMessage,
  hasGroupMentionAll,
  stripGroupMentionAll,
  supportsGroupMentionAll,
} from '@/lib/whatsapp/group-mention-all';
import type {
  GroupAudience,
  GroupChannel,
  WorkspaceBroadcast,
  WorkspaceGroup,
} from '@/lib/whatsapp/group-workspace';
import { GroupSelection } from './group-selection';
import { WorkflowSteps } from './workflow-steps';

type Template = { id: string; name: string; message_text: string };
const contentTypes = [
  ['text', 'Texto', FileText],
  ['image', 'Imagem', ImageIcon],
  ['video', 'Vídeo', Video],
  ['audio', 'Áudio', Mic],
  ['document', 'Arquivo', Paperclip],
  ['poll', 'Enquete', ListChecks],
] as const;
const localDate = (value: Date) =>
  new Date(value.getTime() - value.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);

export function GroupBroadcastWizard({
  source,
  editing,
  initialGroups,
  groups,
  loadingGroups,
  channels,
  channelId,
  onChannelChange,
  audiences,
  templates,
  settings,
  enabled,
  onRefresh,
  onClose,
  onSaved,
}: {
  source?: WorkspaceBroadcast;
  editing?: boolean;
  initialGroups?: string[];
  groups: WorkspaceGroup[];
  loadingGroups: boolean;
  channels: GroupChannel[];
  channelId: string;
  onChannelChange: (id: string) => void;
  audiences: GroupAudience[];
  templates: Template[];
  settings: {
    daily_group_cap: number;
    min_interval_ms: number;
    pause_on_error: boolean;
  };
  enabled: boolean;
  onRefresh: () => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const fileId = useId();
  const [templateOpen, setTemplateOpen] = useState(false),
    [templateName, setTemplateName] = useState(''),
    [savingTemplate, setSavingTemplate] = useState(false);
  async function saveTemplate() {
    if (!templateName.trim() || !message.trim() || savingTemplate) return;
    setSavingTemplate(true);
    try {
      const response = await fetch('/api/whatsapp/group-center', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'template',
          name: templateName.trim(),
          message_text: message,
        }),
      });
      if (!response.ok) throw new Error('Não foi possível salvar o modelo.');
      setTemplateOpen(false);
      setTemplateName('');
      toast.success('Modelo de mensagem salvo.');
      onRefresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível salvar.'
      );
    } finally {
      setSavingTemplate(false);
    }
  }
  const [step, setStep] = useState(1);
  const [selected, setSelected] = useState(
    new Set(
      source?.group_broadcast_targets.map((item) => item.group_jid) ||
        initialGroups ||
        []
    )
  );
  const [name, setName] = useState(
    source ? `${editing ? '' : 'Cópia: '}${source.name}`.slice(0, 120) : ''
  );
  const [message, setMessage] = useState(
    stripGroupMentionAll(source?.message_text || '')
  );
  const [kind, setKind] = useState<GroupContentKind>(
    source?.content_kind || 'text'
  );
  const [mentionAll, setMentionAll] = useState(
    hasGroupMentionAll(source?.message_text || '')
  );
  const [mediaUrl, setMediaUrl] = useState(source?.media_url || null);
  const [mediaName, setMediaName] = useState(source?.media_name || null);
  const [poll, setPoll] = useState(source?.poll_options.join('\n') || '');
  const [when, setWhen] = useState<'now' | 'later'>('later');
  const [scheduledAt, setScheduledAt] = useState(
    editing && source
      ? localDate(new Date(source.scheduled_at))
      : localDate(new Date(Date.now() + 5 * 60_000))
  );
  const [recurrence, setRecurrence] = useState<GroupRecurrence>(
    source?.recurrence || 'none'
  );
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const chosen = groups.filter((group) => selected.has(group.group_jid));
  const mentionAllowed =
    chosen.length > 0 &&
    chosen.every((group) => group.is_admin) &&
    supportsGroupMentionAll(kind);
  const sender = channels.find((item) => item.id === channelId);
  const payload = () => ({
    name,
    message_text: composeGroupMessage(message, mentionAll),
    groups: chosen,
    sender_channel_id: channelId || null,
    content_kind: kind,
    media_url: mediaUrl,
    media_name: mediaName,
    poll_options: poll
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean),
    scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : '',
    recurrence: when === 'now' ? 'none' : recurrence,
    send_now: !editing && when === 'now',
  });
  function validateStage() {
    if (
      step === 1 &&
      (!chosen.length ||
        chosen.length !== selected.size ||
        chosen.length > MAX_BROADCAST_GROUPS)
    )
      return 'Selecione os grupos disponíveis no número escolhido.';
    if (step === 2) {
      if (!name.trim()) return 'Informe o nome do disparo.';
      if ((kind === 'text' || kind === 'poll' || mentionAll) && !message.trim())
        return 'Escreva a mensagem que será enviada.';
      if (composeGroupMessage(message, mentionAll).length > 4096)
        return 'A mensagem ultrapassa 4096 caracteres.';
      if (mentionAll && !mentionAllowed)
        return 'Para mencionar todos, selecione apenas grupos que este número administra.';
      if (kind !== 'text' && kind !== 'poll' && !mediaUrl)
        return 'Anexe um arquivo para continuar.';
      if (kind === 'poll') {
        const options = poll
          .split('\n')
          .map((value) => value.trim())
          .filter(Boolean);
        if (
          options.length < 2 ||
          options.length > 12 ||
          new Set(options).size !== options.length
        )
          return 'Informe de 2 a 12 opções diferentes para a enquete.';
      }
    }
    if (
      step === 3 &&
      when === 'later' &&
      (!scheduledAt || Date.parse(scheduledAt) < Date.now() + 60_000)
    )
      return 'Escolha uma data e hora com pelo menos um minuto de antecedência.';
    return null;
  }
  function next() {
    const error = validateStage();
    if (error) toast.error(error);
    else setStep((value) => value + 1);
  }
  async function upload(file: File) {
    const fileKind =
      kind === 'text'
        ? file.type.startsWith('image/')
          ? 'image'
          : file.type.startsWith('video/')
            ? 'video'
            : file.type.startsWith('audio/')
              ? 'audio'
              : 'document'
        : kind;
    if (fileKind === 'poll') return;
    if (file.size > MEDIA_MAX_BYTES_BY_KIND[fileKind]) {
      toast.error(
        fileKind === 'image'
          ? 'Escolha uma imagem de até 5 MB.'
          : 'Escolha um arquivo de até 16 MB.'
      );
      return;
    }
    setUploading(true);
    try {
      const result = await uploadAccountMedia(
        'chat-media',
        file,
        'group-broadcast'
      );
      setMediaUrl(result.publicUrl);
      setMediaName(file.name);
      setKind(fileKind);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível anexar o arquivo.'
      );
    } finally {
      setUploading(false);
    }
  }
  async function submit() {
    if (saving || !enabled) return;
    const body = payload();
    const validation = parseGroupBroadcastInput(body);
    if ('error' in validation) {
      toast.error(validation.error);
      return;
    }
    if (mentionAll && !mentionAllowed) {
      toast.error('Confira os grupos administrados antes de mencionar todos.');
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(
        editing && source
          ? `/api/whatsapp/group-broadcasts/${source.id}`
          : '/api/whatsapp/group-broadcasts',
        {
          method: editing ? 'PATCH' : 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      const result = (await response.json()) as { error?: string };
      if (!response.ok)
        throw new Error(result.error || 'Não foi possível salvar o disparo.');
      toast.success(
        editing
          ? 'Disparo atualizado.'
          : when === 'now'
            ? 'Disparo colocado na fila de envio.'
            : 'Disparo agendado.'
      );
      onSaved();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Não foi possível salvar.'
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Dialog open={templateOpen} onOpenChange={setTemplateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Salvar modelo de mensagem</DialogTitle>
            <DialogDescription>
              Reutilize este texto em outros disparos.
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-label="Nome do modelo"
            value={templateName}
            onChange={(event) => setTemplateName(event.target.value)}
            maxLength={120}
            placeholder="Ex.: Convite para o grupo"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={savingTemplate || !templateName.trim()}
              onClick={() => void saveTemplate()}
            >
              {savingTemplate ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Check className="size-4" />
              )}
              Salvar modelo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <section className="bg-card overflow-hidden rounded-2xl border">
        <header className="flex items-center justify-between gap-3 border-b p-4 sm:p-5">
          <div>
            <p className="text-primary text-xs font-medium">
              Etapa {step} de 4
            </p>
            <h2 className="mt-1 text-lg font-semibold">
              {editing ? 'Editar disparo' : 'Novo disparo para grupos'}
            </h2>
          </div>
          <Button
            variant="ghost"
            size="icon"
            disabled={saving}
            aria-label="Cancelar criação do disparo"
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </header>
        <div className="space-y-6 p-4 sm:p-6">
          <WorkflowSteps
            labels={[
              'Número e grupos',
              'Mensagem',
              'Programação',
              'Revisar e confirmar',
            ]}
            step={step}
            onBack={setStep}
            disabled={saving}
          />
          {step === 1 && (
            <div className="space-y-5">
              <label className="block space-y-2 text-sm font-medium">
                <span>Enviar pelo número</span>
                <select
                  aria-label="Número para o disparo"
                  value={channelId}
                  disabled={editing || loadingGroups}
                  onChange={(event) => {
                    setSelected(new Set());
                    setMentionAll(false);
                    onChannelChange(event.target.value);
                  }}
                  className="bg-background h-11 w-full rounded-xl border px-3 text-sm"
                >
                  <option value="">Conexão padrão da conta</option>
                  {channels.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                      {item.phone ? ` · ${item.phone}` : ''}
                      {item.status !== 'connected' ? ' · desconectado' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <GroupSelection
                groups={groups}
                selected={selected}
                onSelectionChange={setSelected}
                audiences={audiences}
                channelId={channelId}
                canManage
                loading={loadingGroups}
                onPresetSaved={onRefresh}
              />
              {selected.size !== chosen.length && !loadingGroups && (
                <p className="text-sm text-amber-600">
                  Alguns grupos da seleção não estão disponíveis neste número.
                  Confira a conexão e refaça a seleção.
                </p>
              )}
            </div>
          )}
          {step === 2 && (
            <div className="space-y-5">
              <label className="block space-y-2 text-sm font-medium">
                <span>Nome do disparo</span>
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  placeholder="Ex.: Oferta para os grupos de clientes"
                  className="h-11"
                />
              </label>
              <fieldset>
                <legend className="mb-2 text-sm font-medium">
                  O que enviar?
                </legend>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {contentTypes.map(([id, label, Icon]) => (
                    <button
                      type="button"
                      aria-pressed={kind === id}
                      key={id}
                      onClick={() => {
                        setKind(id);
                        setMediaUrl(null);
                        setMediaName(null);
                        if (!supportsGroupMentionAll(id)) setMentionAll(false);
                      }}
                      className={`flex min-h-20 flex-col items-center justify-center gap-2 rounded-xl border text-xs font-medium ${kind === id ? 'border-primary/40 bg-primary/5 text-primary' : 'text-muted-foreground hover:bg-muted/40'}`}
                    >
                      <Icon className="size-5" />
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
              {templates.length > 0 && (
                <select
                  aria-label="Usar modelo salvo"
                  defaultValue=""
                  onChange={(event) => {
                    const template = templates.find(
                      (item) => item.id === event.target.value
                    );
                    if (template) {
                      setMessage(stripGroupMentionAll(template.message_text));
                      setMentionAll(
                        hasGroupMentionAll(template.message_text) &&
                          mentionAllowed
                      );
                    }
                  }}
                  className="bg-background h-10 w-full rounded-lg border px-3 text-sm"
                >
                  <option value="">Usar uma mensagem salva</option>
                  {templates.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              )}
              <label className="block space-y-2 text-sm font-medium">
                <span>
                  {kind === 'poll'
                    ? 'Pergunta da enquete'
                    : 'Mensagem ou legenda'}
                </span>
                <textarea
                  aria-label={
                    kind === 'poll'
                      ? 'Pergunta da enquete'
                      : 'Mensagem do disparo'
                  }
                  rows={5}
                  maxLength={4096}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="Escreva sua mensagem para os grupos..."
                  className="bg-background focus:ring-primary/20 w-full rounded-xl border p-3 text-sm outline-none focus:ring-2"
                />
              </label>
              <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-xs">
                <span>
                  Use {'{{grupo}}'} para o nome do grupo e {'{{data}}'} para a
                  data.
                </span>
                <span>
                  {composeGroupMessage(message, mentionAll).length}/4096
                </span>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={!message.trim()}
                onClick={() => setTemplateOpen(true)}
              >
                <FileText className="size-4" />
                Salvar texto como modelo
              </Button>
              {kind !== 'poll' && (
                <div className="bg-primary/5 border-primary/30 rounded-xl border-2 border-dashed p-4">
                  <input
                    id={fileId}
                    type="file"
                    className="peer sr-only"
                    disabled={uploading}
                    accept={
                      kind === 'image'
                        ? 'image/*'
                        : kind === 'video'
                          ? 'video/*'
                          : kind === 'audio'
                            ? 'audio/*'
                            : undefined
                    }
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) void upload(file);
                      event.target.value = '';
                    }}
                  />
                  <label
                    htmlFor={fileId}
                    className="text-primary peer-focus-visible:ring-primary flex cursor-pointer items-center gap-3 rounded-lg peer-focus-visible:ring-2"
                  >
                    <span className="bg-primary/10 flex size-11 shrink-0 items-center justify-center rounded-xl">
                      {uploading ? (
                        <Loader2 className="size-5 animate-spin" />
                      ) : (
                        <Paperclip className="size-5" />
                      )}
                    </span>
                    <span>
                      <span className="block text-sm font-semibold">
                        {uploading
                          ? 'Enviando arquivo...'
                          : mediaUrl
                            ? 'Trocar arquivo anexado'
                            : 'Clique para anexar um arquivo'}
                      </span>
                      <span className="text-muted-foreground mt-1 block text-xs">
                        Imagem até 5 MB · vídeo, áudio ou documento até 16 MB
                      </span>
                    </span>
                  </label>
                  {mediaName && (
                    <div className="bg-background mt-3 flex items-center gap-2 rounded-lg border p-3">
                      <Paperclip className="size-4 shrink-0" />
                      <span className="min-w-0 flex-1 text-xs break-all">
                        {mediaName}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Remover anexo"
                        onClick={() => {
                          setMediaUrl(null);
                          setMediaName(null);
                        }}
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                  )}
                </div>
              )}
              {kind === 'poll' && (
                <label className="block space-y-2 text-sm font-medium">
                  <span>Opções da enquete</span>
                  <textarea
                    aria-label="Opções da enquete"
                    rows={4}
                    value={poll}
                    onChange={(event) => setPoll(event.target.value)}
                    placeholder={
                      'Uma opção por linha\nEx.: Quero saber mais\nQuero falar com a equipe'
                    }
                    className="bg-background w-full rounded-xl border p-3 text-sm"
                  />
                  <span className="text-muted-foreground block text-xs">
                    De 2 a 12 opções diferentes.
                  </span>
                </label>
              )}
              <label
                className={`flex items-start gap-3 rounded-xl border p-4 ${mentionAll ? 'bg-primary/5 border-primary/30' : 'bg-muted/15'}`}
              >
                <AtSign className="text-primary mt-0.5 size-5 shrink-0" />
                <span className="flex-1">
                  <span className="block text-sm font-semibold">
                    Mencionar todos os participantes
                  </span>
                  <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
                    {!supportsGroupMentionAll(kind)
                      ? 'Disponível para texto, imagem e vídeo.'
                      : !mentionAllowed
                        ? 'Selecione somente grupos que o número escolhido administra para habilitar.'
                        : 'A mensagem marcará todos os participantes dos grupos selecionados.'}
                  </span>
                </span>
                <input
                  type="checkbox"
                  className="accent-primary mt-1 size-4"
                  checked={mentionAll}
                  disabled={!mentionAllowed}
                  onChange={(event) => setMentionAll(event.target.checked)}
                />
              </label>
            </div>
          )}
          {step === 3 && (
            <div className="space-y-5">
              <fieldset>
                <legend className="mb-3 text-sm font-medium">
                  Quando enviar?
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(
                    [
                      [
                        'later',
                        'Agendar envio',
                        'Escolha uma data e hora.',
                        CalendarClock,
                      ],
                      [
                        'now',
                        'Enviar assim que possível',
                        'O disparo entra na fila ao confirmar.',
                        Send,
                      ],
                    ] as const
                  ).map(([id, title, detail, Icon]) => (
                    <button
                      type="button"
                      aria-pressed={when === id}
                      disabled={editing && id === 'now'}
                      onClick={() => setWhen(id)}
                      key={id}
                      className={`flex items-start gap-3 rounded-xl border p-4 text-left disabled:opacity-40 ${when === id ? 'bg-primary/5 border-primary/40' : 'hover:bg-muted/30'}`}
                    >
                      <Icon className="text-primary mt-0.5 size-5 shrink-0" />
                      <span>
                        <span className="block text-sm font-semibold">
                          {title}
                        </span>
                        <span className="text-muted-foreground mt-1 block text-xs">
                          {detail}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </fieldset>
              {when === 'later' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block space-y-2 text-sm font-medium">
                    <span>Data e hora do primeiro envio</span>
                    <Input
                      type="datetime-local"
                      aria-label="Data e hora do disparo"
                      value={scheduledAt}
                      onChange={(event) => setScheduledAt(event.target.value)}
                      className="h-11"
                    />
                  </label>
                  <label className="block space-y-2 text-sm font-medium">
                    <span>Repetição</span>
                    <select
                      value={recurrence}
                      onChange={(event) =>
                        setRecurrence(event.target.value as GroupRecurrence)
                      }
                      className="bg-background h-11 w-full rounded-lg border px-3"
                    >
                      <option value="none">Não repetir</option>
                      <option value="daily">Diariamente</option>
                      <option value="weekly">Semanalmente</option>
                      <option value="monthly">Mensalmente</option>
                    </select>
                  </label>
                  <p className="text-muted-foreground text-xs sm:col-span-2">
                    Horário do seu dispositivo:{' '}
                    {Intl.DateTimeFormat()
                      .resolvedOptions()
                      .timeZone.replaceAll('_', ' ')}
                    .
                  </p>
                </div>
              )}
              <div className="bg-muted/25 rounded-xl border p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold">
                  <ShieldCheck className="text-primary size-4" />
                  Limites de envio da conta
                </h3>
                <div className="text-muted-foreground mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs">
                  <span>Até {settings.daily_group_cap} grupos/dia</span>
                  <span>
                    Intervalo de{' '}
                    {(settings.min_interval_ms / 1000).toLocaleString('pt-BR')}{' '}
                    s
                  </span>
                  <span>
                    {settings.pause_on_error
                      ? 'Pausa ao encontrar erro'
                      : 'Continua após falhas'}
                  </span>
                </div>
              </div>
            </div>
          )}
          {step === 4 && (
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="space-y-4">
                <div className="bg-muted/20 rounded-xl border p-4">
                  <h3 className="font-semibold">{name}</h3>
                  <dl className="mt-4 space-y-3 text-sm">
                    {[
                      [
                        'Número',
                        sender
                          ? `${sender.label}${sender.phone ? ` · ${sender.phone}` : ''}`
                          : 'Conexão padrão',
                      ],
                      ['Grupos', `${chosen.length} selecionados`],
                      [
                        'Envio',
                        when === 'now'
                          ? 'Assim que possível'
                          : new Date(scheduledAt).toLocaleString('pt-BR'),
                      ],
                      [
                        'Repetição',
                        when === 'now' || recurrence === 'none'
                          ? 'Não repetir'
                          : recurrence === 'daily'
                            ? 'Diária'
                            : recurrence === 'weekly'
                              ? 'Semanal'
                              : 'Mensal',
                      ],
                      [
                        'Mencionar todos',
                        mentionAll ? 'Habilitado' : 'Desabilitado',
                      ],
                    ].map(([label, value]) => (
                      <div key={label} className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="text-right font-medium break-words">
                          {value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
                <details className="rounded-xl border p-4">
                  <summary className="cursor-pointer text-sm font-medium">
                    Conferir os {chosen.length} grupos
                  </summary>
                  <ul className="text-muted-foreground mt-3 max-h-48 space-y-2 overflow-y-auto text-xs">
                    {chosen.map((group) => (
                      <li key={group.group_jid}>{group.subject}</li>
                    ))}
                  </ul>
                </details>
              </div>
              <div>
                <p className="text-muted-foreground mb-2 text-xs font-medium">
                  Prévia da mensagem
                </p>
                <div className="bg-primary/5 border-primary/15 rounded-2xl rounded-tl-sm border p-4">
                  {mediaName && (
                    <p className="text-primary mb-3 flex items-center gap-2 text-xs break-all">
                      <Paperclip className="size-4 shrink-0" />
                      {mediaName}
                    </p>
                  )}
                  <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                    {message || 'Arquivo anexado'}
                  </p>
                  {mentionAll && (
                    <p className="text-primary mt-3 text-sm font-medium">
                      @todos
                    </p>
                  )}
                  {kind === 'poll' && (
                    <ul className="mt-3 space-y-2">
                      {poll
                        .split('\n')
                        .filter(Boolean)
                        .map((option, index) => (
                          <li
                            key={index}
                            className="bg-background rounded-lg border px-3 py-2 text-sm"
                          >
                            ○ {option}
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
        <footer className="bg-muted/15 flex items-center justify-between gap-3 border-t p-4 sm:px-6">
          <Button
            variant="outline"
            disabled={saving || uploading}
            onClick={() =>
              step === 1 ? onClose() : setStep((value) => value - 1)
            }
          >
            <ArrowLeft className="size-4" />
            {step === 1 ? 'Cancelar' : 'Voltar'}
          </Button>
          {step < 4 ? (
            <Button
              onClick={next}
              disabled={
                uploading || loadingGroups || (step === 1 && !chosen.length)
              }
            >
              Continuar
              <ArrowRight className="size-4" />
            </Button>
          ) : (
            <Button disabled={!enabled || saving} onClick={() => void submit()}>
              {saving ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Check className="size-4" />
              )}
              {editing
                ? 'Salvar alterações'
                : when === 'now'
                  ? 'Confirmar e enviar'
                  : 'Confirmar agendamento'}
            </Button>
          )}
        </footer>
      </section>
    </>
  );
}
