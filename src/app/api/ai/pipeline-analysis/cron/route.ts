import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { processPipelineAnalysis } from '@/lib/ai/pipeline-analysis';
import { processAutoTraining } from '@/lib/ai/autotraining';
export const maxDuration = 240;
export async function GET(request: Request) {
  const expected =
    process.env.AUTOMATION_CRON_SECRET || process.env.CRON_SECRET;
  const supplied =
    request.headers.get('x-cron-secret') ||
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ||
    '';
  if (!expected)
    return NextResponse.json(
      { error: 'Worker não configurado.' },
      { status: 503 }
    );
  const a = Buffer.from(expected),
    b = Buffer.from(supplied);
  if (a.length !== b.length || !timingSafeEqual(a, b))
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const db = supabaseAdmin();
    // Also clear expired transport if a PC is never connected again.
    const cleanup = await db.from('ai_local_jobs').delete().lt('expires_at',new Date().toISOString());
    if(cleanup.error)console.error('[local AI] expired transport cleanup failed');
    const [pipeline, training] = await Promise.all([
      processPipelineAnalysis(db),
      processAutoTraining(db).catch(() => ({
        error: 'Autotraining temporariamente indisponível.',
      })),
    ]);
    return NextResponse.json({ ...pipeline, training });
  } catch (error) {
    console.error('[pipeline AI] worker failed', error);
    return NextResponse.json(
      { error: 'Falha no processamento de análises.' },
      { status: 500 }
    );
  }
}
