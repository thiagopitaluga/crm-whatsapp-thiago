import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { it, expect, vi } from 'vitest';
it('stops permanently on a revoked token without retrying or exposing the secret', async () => {
  const process = {
    env: {
      ORGANIZAP_SERVER: 'https://example.com',
      ORGANIZAP_CONNECTOR_TOKEN: 'a'.repeat(64),
    },
    exitCode: 0,
    on: vi.fn(),
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ models: [{ name: 'qwen3:1.7b' }] }),
    })
    .mockResolvedValueOnce({ ok: false, status: 401 });
  const clearInterval = vi.fn();
  await runInNewContext(readFileSync('public/ollama-connector.cjs', 'utf8'), {
    process,
    fetch,
    URL,
    AbortSignal,
    Date,
    JSON,
    Error,
    setTimeout: (fn: () => void) => queueMicrotask(fn),
    setInterval: () => 1,
    clearInterval,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(process.exitCode).toBe(78);
  expect(clearInterval).toHaveBeenCalled();
});
