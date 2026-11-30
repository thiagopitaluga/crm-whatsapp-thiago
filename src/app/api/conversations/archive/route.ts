import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/automations/admin-client';

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    if (request.headers.get('origin') !== new URL(request.url).origin) {
      return NextResponse.json({ error: 'Origem inválida.' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    const dealId = typeof body?.dealId === 'string' ? body.dealId : '';
    if (!/^[0-9a-f-]{36}$/i.test(dealId)) {
      return NextResponse.json({ error: 'Negócio inválido.' }, { status: 400 });
    }

    const db = supabaseAdmin();
    const dealResult = await ctx.supabase
      .from('deals')
      .select('id,contact_id,conversation_id')
      .eq('account_id', ctx.accountId)
      .eq('id', dealId)
      .maybeSingle();
    if (dealResult.error) throw dealResult.error;
    const deal = dealResult.data;
    if (!deal) {
      return NextResponse.json(
        { error: 'Negócio não encontrado.' },
        { status: 404 }
      );
    }

    let conversation = null;
    if (deal.conversation_id) {
      const linked = await ctx.supabase
        .from('conversations')
        .select('id,status')
        .eq('account_id', ctx.accountId)
        .eq('id', deal.conversation_id)
        .maybeSingle();
      if (linked.error) throw linked.error;
      conversation = linked.data;
    }
    if (!conversation) {
      // Instagram conversations are server-only. Their deal_id identifies the
      // conversation linked to this Kanban card without relying on a phone number.
      const instagramResult = await db
        .from('instagram_conversations')
        .select('id,status')
        .eq('account_id', ctx.accountId)
        .eq('deal_id', deal.id)
        .order('last_message_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (instagramResult.error) throw instagramResult.error;
      if (instagramResult.data) {
        if (instagramResult.data.status !== 'closed') {
          const changed = await db
            .from('instagram_conversations')
            .update({ status: 'closed' })
            .eq('account_id', ctx.accountId)
            .eq('id', instagramResult.data.id)
            .select('id')
            .maybeSingle();
          if (changed.error) throw changed.error;
          if (!changed.data) throw new Error('Instagram conversation vanished');
        }
        return NextResponse.json({ archived: true });
      }
    }
    if (!conversation && deal.contact_id) {
      const latest = await ctx.supabase
        .from('conversations')
        .select('id,status')
        .eq('account_id', ctx.accountId)
        .eq('contact_id', deal.contact_id)
        .order('last_message_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();
      if (latest.error) throw latest.error;
      conversation = latest.data;
    }
    if (!conversation) {
      return NextResponse.json(
        { error: 'Este lead não possui conversa para arquivar.' },
        { status: 404 }
      );
    }

    if (conversation.status !== 'closed') {
      const changed = await ctx.supabase
        .from('conversations')
        .update({ status: 'closed' })
        .eq('account_id', ctx.accountId)
        .eq('id', conversation.id)
        .select('id')
        .maybeSingle();
      if (changed.error) throw changed.error;
      if (!changed.data) throw new Error('Conversation vanished');
    }
    return NextResponse.json({ archived: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
