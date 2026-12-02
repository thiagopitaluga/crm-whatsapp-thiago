import { afterEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ worker: vi.fn() }));
vi.mock('@/lib/ai/pipeline-analysis', () => ({
  processPipelineAnalysis: h.worker,
}));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({from:()=>({delete:()=>({lt:async()=>({error:null})})})}) }));
vi.mock('@/lib/ai/autotraining', () => ({
  processAutoTraining: vi.fn().mockResolvedValue({ processed: 0 }),
}));
import { GET } from './route';
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
describe('pipeline analysis scheduler access', () => {
  it('rejects callers without the worker secret', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'secret');
    expect((await GET(new Request('https://example.com'))).status).toBe(401);
    expect(h.worker).not.toHaveBeenCalled();
  });
  it('runs the bounded worker only with a valid cron credential', async () => {
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'secret');
    h.worker.mockResolvedValue({ processed: 0 });
    expect(
      (
        await GET(
          new Request('https://example.com', {
            headers: { Authorization: 'Bearer secret' },
          })
        )
      ).status
    ).toBe(200);
    expect(h.worker).toHaveBeenCalledOnce();
  });
});
