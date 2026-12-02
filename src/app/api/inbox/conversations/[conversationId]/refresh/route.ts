import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { syncEvolutionConversation } from '@/lib/inbox/sync-evolution';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit';
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');
    const { conversationId } = await params;
    const limit = checkRateLimit(`thread-refresh:${userId}`, {
      limit: 15,
      windowMs: 60_000,
    });
    if (!limit.success) return rateLimitResponse(limit);
    const { data, error } = await supabase
      .from('conversations')
      .select('id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!data)
      return NextResponse.json(
        { error: 'Conversa não encontrada.' },
        { status: 404 }
      );
    try {
      return NextResponse.json({
        synced: true,
        ...(await syncEvolutionConversation(
          supabaseAdmin(),
          accountId,
          conversationId
        )),
      });
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error
              ? error.message
              : 'Não foi possível sincronizar a conversa.',
        },
        { status: 502 }
      );
    }
  } catch (error) {
    return toErrorResponse(error);
  }
}
