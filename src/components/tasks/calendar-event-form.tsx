'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, Copy, ExternalLink, Video } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

type SavedEvent = { id: string; url: string | null; meet_url: string | null; meet_status: string | null };
const localDate = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function CalendarEventForm({ open, onOpenChange, onSaved, contactId, contactName }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
  contactId?: string;
  contactName?: string;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [meet, setMeet] = useState(false);
  const [guests, setGuests] = useState('');
  const [requestId, setRequestId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<SavedEvent | null>(null);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState<boolean | null>(null);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  useEffect(() => {
    if (!open) return;
    const initial = new Date(Date.now() + 60 * 60_000);
    initial.setSeconds(0, 0);
    setTitle(contactName ? `Reunião com ${contactName}` : '');
    setStart(localDate(initial));
    setEnd(localDate(new Date(initial.getTime() + 30 * 60_000)));
    setDescription(''); setLocation(''); setGuests(''); setMeet(false);
    setRequestId(crypto.randomUUID()); setSaved(null); setError(''); setConnected(null);
    let cancelled = false;
    void fetch('/api/google-calendar', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const result = await response.json() as { connected: boolean };
        if (!cancelled) setConnected(result.connected);
      }).catch(() => { if (!cancelled) { setConnected(false); setError('Não foi possível verificar a conexão com o Google Agenda.'); } });
    return () => { cancelled = true; };
  }, [open, contactName]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const startsAt = new Date(start), endsAt = new Date(end);
    if (!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || endsAt <= startsAt) { setError('O término deve ser posterior ao início.'); return; }
    setSaving(true); setError('');
    try {
      const response = await fetch('/api/google-calendar/events', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestId, title, description, location, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), timeZone, createMeet: meet, attendees: guests.split(/[,;\n]/).map((value) => value.trim()).filter(Boolean), contactId }),
      });
      const result = await response.json() as { event?: SavedEvent; error?: string };
      if (!response.ok || !result.event) throw new Error(result.error || 'Não foi possível agendar.');
      setSaved(result.event); onSaved?.(); toast.success('Evento salvo no Google Agenda.');
    } catch (err) { setError(err instanceof Error ? err.message : 'Não foi possível agendar.'); }
    finally { setSaving(false); }
  }

  return <Dialog open={open} onOpenChange={(value) => { if (!saving) onOpenChange(value); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><CalendarPlus className="size-5" />{saved ? 'Evento agendado' : 'Novo evento ou videochamada'}</DialogTitle></DialogHeader>
      {saved ? <div className="space-y-4">
        <p className="font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{new Date(start).toLocaleString()} — {new Date(end).toLocaleString()}</p>
        {saved.meet_url ? <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
          <p className="mb-2 flex items-center gap-2 font-medium"><Video className="size-4" />Google Meet</p>
          <a className="break-all text-primary underline" href={saved.meet_url} target="_blank" rel="noopener noreferrer">{saved.meet_url}</a>
          <Button type="button" variant="outline" className="mt-3" onClick={() => { void navigator.clipboard.writeText(saved.meet_url!).then(() => toast.success('Link copiado.')).catch(() => toast.error('Selecione o link para copiar.')); }}><Copy className="size-4" />Copiar link</Button>
        </div> : meet ? <p className="text-sm text-muted-foreground">{saved.meet_status === 'failure' ? 'O evento foi salvo, mas o Google não conseguiu gerar o Meet. Abra o evento no Google para adicionar a videochamada.' : 'O Google está preparando a videochamada. O link estará disponível no evento da agenda.'}</p> : null}
        {saved.url && <a className="inline-flex items-center gap-2 text-primary underline" href={saved.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" />Abrir evento no Google Agenda</a>}
        <Button type="button" className="block" onClick={() => onOpenChange(false)}>Concluir</Button>
      </div> : <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <p className="text-sm text-muted-foreground">Salvo na agenda Google selecionada para esta conta. Horários em {timeZone}.</p>
        {connected === false && <p className="rounded-lg border p-3 text-sm">Conecte sua conta antes de agendar. <Link className="text-primary underline" href="/connections?tab=google-calendar">Configurar Google Agenda</Link></p>}
        <label className="block space-y-1.5 text-sm font-medium">Título<Input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Apresentação da proposta" /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1.5 text-sm font-medium">Início<Input required type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="block space-y-1.5 text-sm font-medium">Término<Input required type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
        <label className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm font-medium"><input type="checkbox" checked={meet} onChange={(e) => setMeet(e.target.checked)} /><Video className="size-4 text-primary" />Gerar link do Google Meet</label>
        <label className="block space-y-1.5 text-sm font-medium">Local ou link externo (opcional)<Input maxLength={500} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Endereço ou link de outra plataforma" /></label>
        <label className="block space-y-1.5 text-sm font-medium">Descrição (opcional)<Textarea maxLength={8000} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="block space-y-1.5 text-sm font-medium">Convidados (opcional)<Input value={guests} onChange={(e) => setGuests(e.target.value)} placeholder="nome@empresa.com, outro@empresa.com" /><span className="block text-xs font-normal text-muted-foreground">Os e-mails informados receberão um convite do Google Agenda ao salvar.</span></label>
        {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>Cancelar</Button><Button type="submit" disabled={saving || connected !== true}>{saving ? 'Agendando...' : 'Salvar no Google Agenda'}</Button></div>
      </form>}
    </DialogContent>
  </Dialog>;
}
