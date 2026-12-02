import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({
  db: {} as unknown,
  message: null as Record<string, unknown> | null,
  selections: [] as string[],
  filters: [] as unknown[],
  updates: [] as unknown[],
  config: vi.fn(),
  audio: vi.fn(),
  transcribe: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    supabase: h.db,
    accountId: 'own-account',
    userId: 'user',
  }),
  toErrorResponse: () => new Response('{}', { status: 500 }),
}));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => h.db }));
vi.mock('@/lib/ai/config', () => ({ loadAiConfig: h.config }));
vi.mock('@/lib/ai/transcribe-audio', () => ({
  loadTranscriptionAudio: h.audio,
  transcribeAudio: h.transcribe,
}));
import { POST } from './route';
import { __resetRateLimitForTests } from '@/lib/rate-limit';
const invoke = () =>
  POST(new Request('https://example.com', { method: 'POST' }), {
    params: Promise.resolve({ messageId: 'message' }),
  });
beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitForTests();
  h.selections = [];
  h.filters = [];
  h.updates = [];
  h.message = {
    id: 'message',
    conversation_id: 'conversation',
    sender_type: 'customer',
    content_type: 'audio',
    media_url: 'own-audio',
    audio_transcription_status: null,
    conversations: {
      account_id: 'own-account',
      whatsapp_channel_key: 'whatsapp_evolution:own',
    },
  };
  h.db = {
    from: () => {
      let updating = false;
      const q = {
        select: (selection: string) => {
          h.selections.push(selection);
          return q;
        },
        eq: (...args: unknown[]) => {
          h.filters.push(args);
          return q;
        },
        or: () => q,
        update: (value: unknown) => {
          updating = true;
          h.updates.push(value);
          return q;
        },
        maybeSingle: async () => ({
          data: updating ? { id: 'message' } : h.message,
          error:
            !updating &&
            !h.selections[0]?.includes(
              'conversations!messages_conversation_id_fkey!inner'
            )
              ? { code: 'PGRST201' }
              : null,
        }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ error: null }).then(resolve),
      };
      return q;
    },
  };
  h.config.mockResolvedValue({ provider: 'openai', apiKey: 'private-key' });
  h.audio.mockResolvedValue({ bytes: new Uint8Array([1]), mime: 'audio/ogg' });
  h.transcribe.mockResolvedValue({
    text: 'Podemos conversar amanhã?',
    model: 'test',
  });
});
describe('received audio transcription route', () => {
  it('resolves the direct message relationship and scopes access to the current account', async () => {
    const response = await invoke();
    expect(response.status).toBe(200);
    expect(h.filters).toContainEqual([
      'conversations.account_id',
      'own-account',
    ]);
    expect(h.updates).toContainEqual(
      expect.objectContaining({
        audio_transcription_status: 'done',
        audio_transcription: 'Podemos conversar amanhã?',
      })
    );
    expect(JSON.stringify(await response.json())).not.toContain('private-key');
  });
  it('returns a saved transcription without another provider request', async () => {
    h.message!.audio_transcription = 'Já salvo';
    expect((await invoke()).status).toBe(200);
    expect(h.config).not.toHaveBeenCalled();
    expect(h.transcribe).not.toHaveBeenCalled();
  });
  it.each([
    null,
    { sender_type: 'agent', content_type: 'audio' },
    { sender_type: 'customer', content_type: 'text' },
  ])('rejects inaccessible or unsupported messages', async (message) => {
    h.message = message;
    expect((await invoke()).status).toBe(404);
    expect(h.transcribe).not.toHaveBeenCalled();
  });
  it('does not start a second transcription while the first is running', async () => {
    Object.assign(h.message!, {
      audio_transcription_status: 'processing',
      audio_transcription_at: new Date().toISOString(),
    });
    expect((await invoke()).status).toBe(409);
    expect(h.audio).not.toHaveBeenCalled();
  });
  it('keeps the original message intact on a provider failure', async () => {
    h.transcribe.mockRejectedValue(Error('Tente novamente'));
    expect((await invoke()).status).toBe(422);
    expect(h.updates).toContainEqual({ audio_transcription_status: 'failed' });
    expect(
      h.updates.every(
        (value) =>
          !('content_text' in (value as object)) &&
          !('media_url' in (value as object))
      )
    ).toBe(true);
  });
});
