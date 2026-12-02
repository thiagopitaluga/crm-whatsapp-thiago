import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
export const maxDuration = 30;
const fail = (error: string, status: number) =>
  NextResponse.json({ error }, { status });
export async function POST(request: Request) {
  const token =
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!/^[a-f0-9]{64}$/.test(token)) return fail('Unauthorized', 401);
  const hash = createHash('sha256').update(token).digest('hex');
  const rate = checkRateLimit(`local-worker:${hash}`, {
    limit: 90,
    windowMs: 60000,
  });
  if (!rate.success) return rateLimitResponse(rate);
  try {
    const db = supabaseAdmin();
    const { data: connection, error } = await db
      .from('ai_local_connections')
      .select('id,account_id')
      .eq('token_hash', hash)
      .is('revoked_at', null)
      .maybeSingle();
    if (error) throw error;
    if (!connection) return fail('Unauthorized', 401);
    const raw = await request.text();
    if (raw.length > 150000) return fail('Payload too large', 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail('Invalid request', 400);
    }
    if (!body || typeof body !== 'object') return fail('Invalid request', 400);
    if (body.action === 'poll' || body.action === 'heartbeat') {
      if (!Array.isArray(body.models) || body.models.length > 30)
        return fail('Invalid models', 400);
      const models = body.models
        .filter(
          (m: unknown): m is { name: string } =>
            !!m &&
            typeof m === 'object' &&
            typeof (m as { name?: unknown }).name === 'string' &&
            /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,159}$/.test(
              (m as { name: string }).name
            ) &&
            !(m as { name: string }).name.endsWith('-cloud')
        )
        .map((m: { name: string }) => ({ name: m.name }));
      if (body.action === 'heartbeat') {
        const { error } = await db
          .from('ai_local_connections')
          .update({ models, last_seen_at: new Date().toISOString() })
          .eq('id', connection.id)
          .eq('account_id', connection.account_id)
          .is('revoked_at', null);
        if (error) throw error;
        return NextResponse.json({ ok: true });
      }
      const { data, error } = await db.rpc('claim_local_ai', {
        p_connection: connection.id,
        p_models: models,
      });
      if (error) throw error;
      return NextResponse.json(
        { job: data },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    if (body.action === 'complete') {
      const uuid = (v: unknown) =>
        typeof v === 'string' && /^[a-f0-9-]{36}$/i.test(v);
      if (!uuid(body.id) || !uuid(body.lease_token))
        return fail('Invalid job', 400);
      const text =
        typeof body.result?.text === 'string'
          ? body.result.text.trim().slice(0, 60000)
          : '';
      const count = (v: unknown) =>
        Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : 0;
      const result = text
        ? {
            text,
            prompt_tokens: count(body.result?.prompt_tokens),
            completion_tokens: count(body.result?.completion_tokens),
          }
        : null;
      const { data, error } = await db.rpc('finish_local_ai', {
        p_connection: connection.id,
        p_job: body.id,
        p_lease: body.lease_token,
        p_result: result,
        p_error: result ? null : 'local_generation_failed',
      });
      if (error) throw error;
      return data
        ? NextResponse.json({ ok: true })
        : fail('Job expired or cancelled', 409);
    }
    return fail('Invalid action', 400);
  } catch {
    return fail('Conector temporariamente indisponível.', 503);
  }
}
