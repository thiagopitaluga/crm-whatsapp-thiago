import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { generateLocalReply } from '@/lib/ai/local-bridge';
import { localConnectorInstaller } from '@/lib/ai/local-connector-install';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
import { AiError } from '@/lib/ai/types';
export const maxDuration = 120;
const fields = 'id,label,models,last_seen_at,revoked_at,created_at';
const fail = (error: string, status = 400) =>
  NextResponse.json({ error }, { status });
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const [connections, config] = await Promise.all([
      supabase
        .from('ai_local_connections')
        .select(fields)
        .eq('account_id', accountId)
        .is('revoked_at', null)
        .order('created_at', { ascending: false }),
      supabase
        .from('ai_configs')
        .select(
          'local_enabled,local_connection_id,local_model,local_fallback_enabled,local_crm_enabled,api_key,provider,model'
        )
        .eq('account_id', accountId)
        .maybeSingle(),
    ]);
    if (connections.error) throw connections.error;
    if (config.error) throw config.error;
    const c = config.data;
    return NextResponse.json(
      {
        connections: connections.data ?? [],
        enabled: c?.local_enabled ?? false,
        connection_id: c?.local_connection_id ?? '',
        model: c?.local_model ?? '',
        fallback_enabled: c?.local_fallback_enabled ?? false,
        crm_enabled: c?.local_crm_enabled ?? false,
        has_cloud_key: !!c?.api_key,
        cloud_provider: c?.provider,
        cloud_model: c?.model,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin');
    const limit = checkRateLimit(`ai-local-create:${accountId}`, {
      limit: 6,
      windowMs: 60000,
    });
    if (!limit.success) return rateLimitResponse(limit);
    const body = await request.json().catch(() => ({}));
    const label =
      typeof body.label === 'string'
        ? body.label.trim().slice(0, 80)
        : 'Meu computador';
    if (!label) return fail('Informe o nome do computador.');
    const { count, error } = await supabase
      .from('ai_local_connections')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .is('revoked_at', null);
    if (error) throw error;
    if ((count ?? 0) >= 5)
      return fail(
        'Remova uma conexão antiga antes de conectar outro computador.'
      );
    const token = randomBytes(32).toString('hex');
    const origin =
      process.env.NEXT_PUBLIC_SITE_URL || 'https://organizap.tpxdigital.com';
    if (new URL(origin).protocol !== 'https:')
      return fail('O conector exige uma URL HTTPS do Organizap.');
    // Validate installer origin before creating credentials; secrets are shown once.
    const db = supabaseAdmin();
    const { data: connection, error: createError } = await db
      .from('ai_local_connections')
      .insert({
        account_id: accountId,
        label,
        token_hash: createHash('sha256').update(token).digest('hex'),
      })
      .select('id,label')
      .single();
    if (createError) throw createError;
    const installer = localConnectorInstaller(origin, token, connection.id);
    return NextResponse.json(
      { connection, installer },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function PATCH(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin');
    const limit = checkRateLimit(`ai-local-settings:${accountId}`, {
      limit: 12,
      windowMs: 60000,
    });
    if (!limit.success) return rateLimitResponse(limit);
    const body = await request.json().catch(() => ({}));
    const { data: config, error: configError } = await supabase
      .from('ai_configs')
      .select('id,api_key')
      .eq('account_id', accountId)
      .maybeSingle();
    if (configError) throw configError;
    const db = supabaseAdmin();
    if (body.action === 'disable') {
      const { error } = await db
        .from('ai_configs')
        .update({ local_enabled: false })
        .eq('account_id', accountId);
      if (error) throw error;
      return NextResponse.json({ ok: true });
    }
    if (
      !['test', 'enable', 'revoke'].includes(body.action) ||
      typeof body.connection_id !== 'string' ||
      !/^[a-f0-9-]{36}$/i.test(body.connection_id)
    )
      return fail('Selecione uma conexão válida.');
    const { data: connection, error } = await supabase
      .from('ai_local_connections')
      .select(fields)
      .eq('account_id', accountId)
      .eq('id', body.connection_id)
      .is('revoked_at', null)
      .maybeSingle();
    if (error) throw error;
    if (!connection) return fail('Computador não encontrado nesta conta.', 404);
    if (body.action === 'revoke') {
      const { error } = await db
        .from('ai_local_connections')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', connection.id)
        .eq('account_id', accountId);
      if (error) throw error;
      const result = await db
        .from('ai_configs')
        .update({ local_enabled: false, local_connection_id: null })
        .eq('account_id', accountId)
        .eq('local_connection_id', connection.id);
      if (result.error) throw result.error;
      // Destroy any temporary payloads immediately; no CRM history is touched.
      await db
        .from('ai_local_jobs')
        .delete()
        .eq('account_id', accountId)
        .eq('connection_id', connection.id);
      return NextResponse.json({ ok: true });
    }
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    if (
      !model ||
      !Array.isArray(connection.models) ||
      !connection.models.some((m: { name?: string }) => m.name === model)
    )
      return fail('Selecione um modelo instalado no computador.');
    if (body.fallback_enabled === true && !config?.api_key)
      return fail(
        'Cadastre uma chave de OpenAI ou Anthropic para usar a alternativa na nuvem.'
      );
    const start = Date.now();
    await generateLocalReply({
      connection: {
        accountId,
        id: connection.id,
        model,
        fallbackEnabled: false,
      },
      systemPrompt: 'Responda somente OK.',
      messages: [{ role: 'user', content: 'Teste de conexão' }],
      maxTokens: 12,
      creativity: 0,
      timeoutMs: 90000,
    });
    if (body.action === 'enable') {
      const local = {
        local_enabled: true,
        local_connection_id: connection.id,
        local_model: model,
        local_fallback_enabled: body.fallback_enabled === true,
        local_crm_enabled: body.crm_enabled === true,
      };
      const result = config
        ? await db.from('ai_configs').update(local).eq('account_id', accountId)
        : await db.from('ai_configs').insert({
            account_id: accountId,
            created_by: userId,
            provider: 'openai',
            model: 'gpt-5.4-mini',
            api_key: null,
            is_active: false,
            auto_reply_enabled: false,
            ...local,
          });
      if (result.error) throw result.error;
    }
    return NextResponse.json({ ok: true, elapsed_ms: Date.now() - start });
  } catch (error) {
    if (error instanceof AiError) return fail(error.message, error.status);
    return toErrorResponse(error);
  }
}
