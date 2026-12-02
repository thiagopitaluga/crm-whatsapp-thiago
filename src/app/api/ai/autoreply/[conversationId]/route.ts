import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getCurrentAccount } from '@/lib/auth/account';
import { loadAiConfig } from '@/lib/ai/config';
import { analysisChannelAllowed } from '@/lib/ai/conversation-analysis';

type Params = { params: Promise<{ conversationId: string }> };

/**
 * POST /api/ai/autoreply/[conversationId]  (agent+)
 *
 * Toggle the AI auto-reply bot for one conversation from the inbox — the
 * "Take over" / "Resume AI" banner.
 *
 * Body: { paused: boolean, assign_to_me?: boolean }
 *   - paused: true  → pause the bot here (a human is taking over). When
 *                     `assign_to_me` is set, also assign the thread to the
 *                     caller (the usual "Take over" flow). Assignment
 *                     fires the `on_conversation_assigned` trigger.
 *   - paused: false → hand the thread back to the bot: clear the pause,
 *                     reset the per-conversation reply count so it gets
 *                     fresh slots, and clear the handoff note. If the
 *                     caller currently owns the thread, unassign it too so
 *                     the bot isn't blocked by the "human owns this" gate.
 *
 * Writes go through the RLS-scoped SSR client, so a conversation outside
 * the caller's account simply isn't found (404).
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');

    // Reuse the send bucket: this is a cheap per-user inbox action and
    // toggling it in a tight loop has no legitimate use.
    const limit = checkRateLimit(`ai-takeover:${userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);

    const { conversationId } = await params;
    const body = await request.json().catch(() => null);
    if (!body || typeof body.paused !== 'boolean') {
      return NextResponse.json(
        { error: 'paused (boolean) is required' },
        { status: 400 }
      );
    }
    const paused = body.paused as boolean;
    const assignToMe = body.assign_to_me === true;

    // Confirm the conversation is in the caller's account before writing.
    const { data: conv, error: convErr } = await supabase
      .from('conversations')
      .select('id,channel,whatsapp_channel_key')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (convErr) {
      console.error('[ai/autoreply] conversation lookup error:', convErr);
      return NextResponse.json(
        { error: 'Failed to load conversation' },
        { status: 500 }
      );
    }
    if (!conv) {
      return NextResponse.json(
        { error: 'Conversation not found' },
        { status: 404 }
      );
    }

    if (!paused) {
      const channel =
        conv.whatsapp_channel_key || conv.channel || 'whatsapp_cloud';
      const config = await loadAiConfig(supabase, accountId, {
        channel,
        requireActive: false,
      });
      if (
        !config?.isActive ||
        !config.autoReplyEnabled ||
        !config.agentSettings.inboundEnabled ||
        !analysisChannelAllowed(config, channel)
      )
        return NextResponse.json(
          {
            error:
              'Ative o atendimento automático deste canal em Agentes de IA antes de devolver a conversa.',
          },
          { status: 400 }
        );
    }
    const update: Record<string, unknown> = {
      ai_autoreply_disabled: paused,
      ai_control_updated_at: new Date().toISOString(),
    };
    if (paused) update.ai_handoff_summary = null;

    if (paused) {
      if (assignToMe) update.assigned_agent_id = userId;
    } else {
      // Resuming hands the thread *back to the bot*. Clear the pause and
      // the handoff note, and — crucially — release ANY assignment, not
      // just the caller's own: the auto-reply eligibility gate stands
      // down whenever a human is assigned, so leaving a stale assignee
      // (e.g. the agent a prior handoff routed to) would silently keep
      // the bot muted and make "Resume AI" a no-op. This is the explicit
      // choice to let the bot own the thread again.
      update.assigned_agent_id = null;
      // Give the bot a fresh reply budget on this thread. This is a
      // deliberate, manual, rate-limited action (not automatable), so it
      // can't be used to bypass the per-conversation cap at scale — it's
      // a human choosing to re-engage the assistant.
      update.ai_reply_count = 0;
      update.ai_handoff_summary = null;
    }

    const { error: upErr } = await supabase
      .from('conversations')
      .update(update)
      .eq('id', conversationId)
      .eq('account_id', accountId);
    if (upErr) {
      console.error('[ai/autoreply] update error:', upErr);
      return NextResponse.json(
        { error: 'Failed to update conversation' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, paused, patch: update });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await getCurrentAccount();
    const { conversationId } = await params;
    const { data: conversation, error } = await supabase
      .from('conversations')
      .select(
        'id,channel,whatsapp_channel_key,ai_autoreply_disabled,ai_handoff_summary,ai_reply_count,assigned_agent_id,status'
      )
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle();
    if (error) throw error;
    if (!conversation)
      return NextResponse.json(
        { error: 'Conversa não encontrada.' },
        { status: 404 }
      );
    const channel =
      conversation.whatsapp_channel_key ||
      conversation.channel ||
      'whatsapp_cloud';
    const config = await loadAiConfig(supabase, accountId, {
      channel,
      requireActive: false,
    });
    const configured = Boolean(
      config && analysisChannelAllowed(config, channel)
    );
    return NextResponse.json({
      configured,
      active: Boolean(
        configured &&
        config?.isActive &&
        config.autoReplyEnabled &&
        config.agentSettings.inboundEnabled
      ),
      maxReplies: config?.autoReplyMaxPerConversation ?? 3,
      conversation,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
