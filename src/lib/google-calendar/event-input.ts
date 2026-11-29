export type CalendarEventInput = {
  requestId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  description?: string;
  location?: string;
  createMeet?: boolean;
  attendees?: string[];
  contactId?: string;
  calendarId?: string;
};

export function validateEventInput(value: unknown): CalendarEventInput {
  if (!value || typeof value !== 'object') throw new Error('Preencha os dados do evento.');
  const input = value as Record<string, unknown>;
  if (typeof input.requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(input.requestId)) throw new Error('Identificador de evento inválido.');
  if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 200) throw new Error('Informe um título de até 200 caracteres.');
  const start = typeof input.startsAt === 'string' ? new Date(input.startsAt) : new Date(NaN);
  const end = typeof input.endsAt === 'string' ? new Date(input.endsAt) : new Date(NaN);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) throw new Error('O término deve ser posterior ao início.');
  if (typeof input.timeZone !== 'string') throw new Error('Informe o fuso horário.');
  try { new Intl.DateTimeFormat('pt-BR', { timeZone: input.timeZone }).format(start); }
  catch { throw new Error('Fuso horário inválido.'); }
  for (const field of ['description', 'location', 'contactId', 'calendarId'] as const) {
    if (input[field] !== undefined && typeof input[field] !== 'string') throw new Error('Dados do evento inválidos.');
  }
  if (input.calendarId !== undefined && (!(input.calendarId as string).trim() || (input.calendarId as string).length > 1024)) throw new Error('Agenda inválida.');
  if ((input.description as string | undefined)?.length && (input.description as string).length > 8000) throw new Error('Descrição muito longa.');
  if ((input.location as string | undefined)?.length && (input.location as string).length > 500) throw new Error('Local muito longo.');
  if (input.createMeet !== undefined && typeof input.createMeet !== 'boolean') throw new Error('Tipo de reunião inválido.');
  const attendees = input.attendees ?? [];
  if (!Array.isArray(attendees) || attendees.length > 50 || attendees.some((email) => typeof email !== 'string' || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email) || email.length > 254)) throw new Error('Informe até 50 e-mails válidos para os convidados.');
  return {
    requestId: input.requestId,
    title: input.title.trim(),
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    timeZone: input.timeZone,
    description: (input.description as string | undefined)?.trim(),
    location: (input.location as string | undefined)?.trim(),
    contactId: (input.contactId as string | undefined) || undefined,
    calendarId: (input.calendarId as string | undefined)?.trim(),
    createMeet: input.createMeet === true,
    attendees: [...new Set((attendees as string[]).map((email) => email.toLowerCase()))],
  };
}
