import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadAiConfig } from '@/lib/ai/config';
import { testLinkLimits, testTokenHash } from '@/lib/ai/agent-test';
import { isUuid } from '@/lib/ai/crm-assistant-context';
const columns =
  'id,agent_id,expires_at,max_responses,responses_used,revoked_at,created_at';
export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('admin');
    const agent = new URL(request.url).searchParams.get('agent_id');
    if (!isUuid(agent))
      return NextResponse.json(
        { error: 'Selecione um agente.' },
        { status: 400 }
      );
    const { data, error } = await supabaseAdmin()
      .from('ai_test_links')
      .select(columns)
      .eq('account_id', accountId)
      .eq('agent_id', agent)
      .order('created_at', { ascending: false })
      .limit(30);
    if (error) throw error;
    return NextResponse.json(
      { links: data ?? [] },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const { accountId, userId, supabase } = await requireRole('admin');
    const raw = await request.text();
    if (raw.length > 2000)
      return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 });
    const body = JSON.parse(raw);
    const limits = testLinkLimits(body);
    if (!limits || !isUuid(body.agent_id))
      return NextResponse.json(
        {
          error: 'Escolha um agente, de 1 a 168 horas e de 1 a 500 respostas.',
        },
        { status: 400 }
      );
    const config = await loadAiConfig(supabase, accountId, {
      requireActive: false,
      agentId: body.agent_id,
    });
    if (!config)
      return NextResponse.json(
        { error: 'Configure a IA deste agente antes de criar um link.' },
        { status: 400 }
      );
    const token = randomBytes(32).toString('base64url'),
      expires = new Date(Date.now() + limits.hours * 3600000).toISOString();
    const { data, error } = await supabaseAdmin()
      .from('ai_test_links')
      .insert({
        account_id: accountId,
        agent_id: body.agent_id,
        created_by: userId,
        token_hash: testTokenHash(token),
        expires_at: expires,
        max_responses: limits.responses,
      })
      .select(columns)
      .single();
    if (error) throw error;
    return NextResponse.json(
      { link: data, path: `/testar-agente#${token}` },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof SyntaxError)
      return NextResponse.json({ error: 'Dados inválidos.' }, { status: 400 });
    return toErrorResponse(error);
  }
}
export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('admin');
    const body = await request.json().catch(() => null);
    if (!isUuid(body?.id))
      return NextResponse.json({ error: 'Link inválido.' }, { status: 400 });
    const { data, error } = await supabaseAdmin()
      .from('ai_test_links')
      .update({ revoked_at: new Date().toISOString() })
      .eq('account_id', accountId)
      .eq('id', body.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    return NextResponse.json({ revoked: !!data });
  } catch (error) {
    return toErrorResponse(error);
  }
}
