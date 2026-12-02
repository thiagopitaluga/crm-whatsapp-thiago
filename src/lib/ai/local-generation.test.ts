import { beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ local: vi.fn(), cloud: vi.fn() }));
vi.mock('./local-bridge', () => ({ generateLocalReply: h.local }));
vi.mock('./providers/openai', () => ({ generateOpenAi: h.cloud }));
import { generateReply } from './generate';
import { DEFAULT_AI_AGENT_SETTINGS } from './agent-settings';
const args = {
  config: {
    provider: 'openai' as const,
    model: 'gpt-test',
    apiKey: 'private-key',
    systemPrompt: null,
    isActive: false,
    autoReplyEnabled: false,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
    agentSettings: DEFAULT_AI_AGENT_SETTINGS,
    localConnection: {
      accountId: 'account',
      id: 'connection',
      model: 'qwen3:1.7b',
      fallbackEnabled: false,
    },
  },
  systemPrompt: 'Persona',
  messages: [{ role: 'user' as const, content: 'Oi' }],
};
beforeEach(() => {
  vi.clearAllMocks();
  h.local.mockResolvedValue({ text: 'Resposta local', usage: null });
  h.cloud.mockResolvedValue({ text: 'Resposta na nuvem', usage: null });
});
describe('explicit cloud fallback', () => {
  it('never sends cloud credentials to the PC and uses no cloud call on success', async () => {
    expect((await generateReply(args)).text).toBe('Resposta local');
    expect(h.local.mock.calls[0][0]).not.toHaveProperty('apiKey');
    expect(h.cloud).not.toHaveBeenCalled();
  });
  it('stays local when fallback has not been authorized', async () => {
    h.local.mockRejectedValue(new Error('offline'));
    await expect(generateReply(args)).rejects.toThrow('offline');
    expect(h.cloud).not.toHaveBeenCalled();
  });
  it('uses existing cloud credentials only after local failure and explicit opt-in', async () => {
    h.local.mockRejectedValue(new Error('offline'));
    const config = {
      ...args.config,
      localConnection: {
        ...args.config.localConnection,
        fallbackEnabled: true,
      },
    };
    expect((await generateReply({ ...args, config })).text).toBe(
      'Resposta na nuvem'
    );
    expect(h.cloud).toHaveBeenCalledOnce();
    expect(h.cloud.mock.calls[0][0]).toMatchObject({
      apiKey: 'private-key',
      model: 'gpt-test',
    });
  });
  it('never attempts a keyless cloud fallback', async () => {
    h.local.mockRejectedValue(new Error('offline'));
    const config = {
      ...args.config,
      apiKey: '',
      localConnection: {
        ...args.config.localConnection,
        fallbackEnabled: true,
      },
    };
    await expect(generateReply({ ...args, config })).rejects.toThrow();
    expect(h.cloud).not.toHaveBeenCalled();
  });
});
