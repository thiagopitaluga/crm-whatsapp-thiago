import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
vi.mock('@/lib/whatsapp/meta-api', () => ({
  getMediaUrl: vi.fn(),
  downloadMedia: vi.fn(),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: vi.fn() }));
vi.mock('./usage', () => ({ logAiUsage: vi.fn() }));
import { loadTranscriptionAudio, transcribeAudio } from './transcribe-audio';
const db = {} as SupabaseClient;
const provider = vi.fn();
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubGlobal('fetch', provider);
  provider.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe('audio transcription isolation and limits', () => {
  it('reads only account-owned audio and bounds file sizes', async () => {
    provider.mockResolvedValue(
      new Response(new Uint8Array([79, 103, 103, 83]), {
        headers: { 'content-type': 'audio/ogg' },
      })
    );
    const audio = await loadTranscriptionAudio(
      db,
      'account',
      'https://project.supabase.co/storage/v1/object/public/chat-media/account-account/inbound-qr/voice.ogg',
      'whatsapp_evolution'
    );
    expect(audio.bytes).toHaveLength(4);
    expect(audio.mime).toBe('audio/ogg');
  });
  it.each([
    'https://attacker.example/audio.ogg',
    'http://127.0.0.1/secret',
    'https://project.supabase.co/storage/v1/object/public/chat-media/account-another-account/voice.ogg',
  ])('rejects untrusted audio URLs before network access %s', async (url) => {
    await expect(
      loadTranscriptionAudio(db, 'account', url, 'whatsapp_evolution')
    ).rejects.toThrow('armazenamento desta conta');
    expect(provider).not.toHaveBeenCalled();
  });
  it('rejects oversized files without reading their body', async () => {
    provider.mockResolvedValue(
      new Response('x', {
        headers: { 'content-length': String(25 * 1024 * 1024) },
      })
    );
    await expect(
      loadTranscriptionAudio(
        db,
        'account',
        'https://project.supabase.co/storage/v1/object/public/chat-media/account-account/audio.ogg',
        'whatsapp_evolution'
      )
    ).rejects.toThrow('24 MB');
  });
  it('uses the saved account key only at the transcription endpoint', async () => {
    provider.mockResolvedValue(
      new Response(JSON.stringify({ text: 'Quero agendar uma visita.' }), {
        headers: { 'content-type': 'application/json' },
      })
    );
    const result = await transcribeAudio(db, {
      accountId: 'account',
      conversationId: 'conversation',
      apiKey: 'account-key',
      audio: { bytes: new Uint8Array([79, 103, 103, 83]), mime: 'audio/ogg' },
    });
    expect(result.text).toBe('Quero agendar uma visita.');
    expect(provider.mock.calls[0][0]).toBe(
      'https://api.openai.com/v1/audio/transcriptions'
    );
    expect(provider.mock.calls[0][1].body.get('file').name).toBe('audio.ogg');
    expect(provider.mock.calls[0][1].body.get('model')).toBe('gpt-transcribe');
    expect(JSON.stringify(result)).not.toContain('account-key');
  });
  it('does not save an empty transcription', async () => {
    provider.mockResolvedValue(
      new Response(JSON.stringify({ text: '' }), {
        headers: { 'content-type': 'application/json' },
      })
    );
    await expect(
      transcribeAudio(db, {
        accountId: 'account',
        conversationId: 'conversation',
        apiKey: 'key',
        audio: { bytes: new Uint8Array([1]), mime: 'audio/ogg' },
      })
    ).rejects.toThrow('identificar fala');
  });
});
