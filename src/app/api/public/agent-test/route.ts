import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { generateAgentTest, testTokenHash } from '@/lib/ai/agent-test';
import { isUuid } from '@/lib/ai/crm-assistant-context';
import { AiError, type ChatMessage } from '@/lib/ai/types';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
export const maxDuration = 240;
const fail = (error: string, status = 400) =>
  NextResponse.json(
    { error },
    { status, headers: { 'Cache-Control': 'no-store' } }
  );
async function linkFor(request: Request) {
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '');
  if (!token || !/^[\w-]{43}$/.test(token)) return null;
  const db = supabaseAdmin();
  const { data, error } = await db
    .from('ai_test_links')
    .select(
      'id,account_id,agent_id,expires_at,max_responses,responses_used,revoked_at'
    )
    .eq('token_hash', testTokenHash(token))
    .maybeSingle();
  if (error) throw error;
  if (!data || data.revoked_at || Date.parse(data.expires_at) <= Date.now())
    return null;
  const { data: access, error: accessError } = await db.rpc(
    'billing_effective_access',
    { p_account_id: data.account_id }
  );
  if (accessError) throw accessError;
  if (access?.features?.ai === false) return null;
  return { ...data, hash: testTokenHash(token) };
}
export async function GET(request: Request) {
  try {
    const link = await linkFor(request);
    if (!link) return fail('Este link expirou ou foi desativado.', 410);
    const { data, error } = await supabaseAdmin()
      .from('ai_agents')
      .select('name')
      .eq('account_id', link.account_id)
      .eq('id', link.agent_id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return fail('Agente indisponível.', 410);
    return NextResponse.json(
      {
        name: data.name,
        expires_at: link.expires_at,
        remaining: Math.max(0, link.max_responses - link.responses_used),
        limit: link.max_responses,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return fail('Não foi possível acessar o teste. Tente novamente.', 503);
  }
}
export async function POST(request: Request) {
  let reserved: { turn_id: string; token: string } | null = null;
  try {
    const link = await linkFor(request);
    if (!link) return fail('Este link expirou ou foi desativado.', 410);
    const limit = checkRateLimit(`public-agent-test:${link.id}`, {
      limit: 10,
      windowMs: 60000,
    });
    if (!limit.success) return rateLimitResponse(limit);
    const raw = await request.text();
    if (raw.length > 6000) return fail('A mensagem excedeu o limite.', 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail('Mensagem inválida.');
    }
    if (
      !isUuid(body?.session_id) ||
      !isUuid(body?.request_id) ||
      typeof body?.question !== 'string' ||
      !body.question.trim() ||
      body.question.trim().length > 2000
    )
      return fail('Envie uma mensagem de até 2.000 caracteres.');
    const db = supabaseAdmin();
    const { data: turn, error } = await db.rpc('reserve_agent_test', {
      p_hash: link.hash,
      p_session: body.session_id,
      p_request: body.request_id,
      p_question: body.question.trim(),
    });
    if (error) {
      if (error.message.includes('response_limit'))
        return fail('Este link atingiu o limite de respostas.', 429);
      if (error.message.includes('link_unavailable'))
        return fail('Este link expirou ou foi desativado.', 410);
      if (error.message.includes('test_busy'))
        return fail(
          'Aguarde a resposta atual antes de enviar outra mensagem.',
          409
        );
      if (error.message.includes('request_conflict'))
        return fail('Solicitação inválida.', 409);
      throw error;
    }
    if (turn.completed)
      return NextResponse.json(
        { reply: turn.reply, handoff: turn.handoff, remaining: turn.remaining },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    reserved = turn;
    const { data: previous, error: historyError } = await db
      .from('ai_test_turns')
      .select('question,reply')
      .eq('link_id', link.id)
      .eq('session_id', body.session_id)
      .not('reply', 'is', null)
      .order('created_at', { ascending: false })
      .limit(9);
    if (historyError) throw historyError;
    const messages: ChatMessage[] = [...(previous ?? [])]
      .reverse()
      .flatMap((row) => [
        { role: 'user' as const, content: row.question },
        { role: 'assistant' as const, content: row.reply },
      ]);
    messages.push({ role: 'user', content: body.question.trim() });
    const result = await generateAgentTest(
      db,
      link.account_id,
      link.agent_id,
      messages,
      true
    );
    const { data: remaining, error: finishError } = await db.rpc(
      'finish_agent_test',
      {
        p_turn: turn.turn_id,
        p_token: turn.token,
        p_reply: result.text,
        p_handoff: result.handoff,
        p_success: true,
      }
    );
    if (finishError) throw finishError;
    reserved = null;
    if (remaining < 0)
      return fail('O teste expirou ou foi desativado durante a resposta.', 410);
    return NextResponse.json(
      { reply: result.text, handoff: result.handoff, remaining },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (reserved)
      await supabaseAdmin().rpc('finish_agent_test', {
        p_turn: reserved.turn_id,
        p_token: reserved.token,
        p_reply: '',
        p_handoff: false,
        p_success: false,
      });
    return fail(
      error instanceof AiError
        ? 'O agente não conseguiu responder agora. Tente novamente ou avise quem enviou o link.'
        : 'Não foi possível obter uma resposta. Tente novamente.',
      502
    );
  }
}
