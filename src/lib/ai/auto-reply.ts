import { supabaseAdmin } from './admin-client';
import { loadAiConfig } from './config';
import { buildConversationContext } from './context';
import { retrieveKnowledge, retrieveTrainingExamples } from './knowledge';
import { generateReply } from './generate';
import { buildSystemPrompt } from './defaults';
import { buildHandoffSummary } from './handoff';
import { logAiUsage } from './usage';
import { latestUserMessage } from './query';
import { scheduleAiFollowup } from './followup';
import { engineSendText } from '@/lib/flows/meta-send';
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { runAiAgentTriggers } from './agent-triggers';
import { fetchQrConnector } from '@/lib/whatsapp/qr-connector';
import { markCloudMessageAsRead } from '@/lib/whatsapp/meta-api';
import { decrypt } from '@/lib/whatsapp/encryption';

interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string;
  conversationId: string;
  contactId: string;
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string;
  channel?: string;
}

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - a human agent is assigned (they own the thread)
 *   - auto-reply was disabled for this conversation (prior handoff)
 *   - the per-conversation reply cap is reached
 *   - there's nothing to reply to
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs
): Promise<void> {
  const { accountId, conversationId, contactId, configOwnerUserId } = args;

  try {
    const db = supabaseAdmin();

    // A new customer message invalidates any outstanding no-reply follow-up.
    await db
      .from('ai_followup_jobs')
      .update({ status: 'cancelled' })
      .eq('account_id', accountId)
      .eq('conversation_id', conversationId)
      .eq('status', 'pending')
      .then(({ error }) => {
        if (error)
          console.warn(
            '[ai follow-up] could not cancel stale jobs:',
            error.message
          );
      });

    const channel = args.channel ?? 'whatsapp_cloud';
    const config = await loadAiConfig(db, accountId, { channel });
    if (!config) return;
    if (config.agentId) {
      await db.from('conversations').update({ ai_agent_id: config.agentId, channel })
        .eq('id', conversationId).eq('account_id', accountId);
    }
    if (!config.agentSettings.enabledChannels.includes(channel) &&
      !config.agentSettings.enabledChannels.includes(channel.split(':', 1)[0])) return;

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    const { data: autoResponders } = await db
      .from('automations')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match'])
      .limit(1);
    if (autoResponders && autoResponders.length > 0) return;

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count')
      .eq('id', conversationId)
      .maybeSingle();
    if (convErr || !conv) return;
    if (conv.assigned_agent_id) return; // a human owns this thread
    if (conv.ai_autoreply_disabled) return; // handed off / turned off here
    // Cheap early-out; the authoritative cap check is the atomic claim
    // below (this read can race a concurrent inbound).
    if (conv.ai_reply_count >= config.autoReplyMaxPerConversation) return;

    const messages = await buildConversationContext(db, conversationId);
    if (messages.length === 0) return;
    const latestInbound = latestUserMessage(messages);
    const triggerReplySent = await runAiAgentTriggers({
      db,
      accountId,
      userId: configOwnerUserId,
      contactId,
      conversationId,
      channel,
      eventType: 'new_message',
      replyOnly: true,
      message: latestInbound,
      config,
    });
    if (triggerReplySent || !config.autoReplyEnabled || !config.agentSettings.inboundEnabled) return;
    if (
      config.agentSettings.firstMessageOnly &&
      messages.some((message) => message.role === 'assistant')
    )
      return;
    const triggerKeywords = config.agentSettings.triggerKeywords;
    if (
      triggerKeywords.length > 0 &&
      !triggerKeywords.some((keyword) =>
        latestInbound.toLocaleLowerCase().includes(keyword.toLocaleLowerCase())
      )
    )
      return;

    // Account-wide throttle on the shared BYO key. The per-conversation
    // cap bounds one thread; this bounds a burst across many threads (a
    // marketing blast landing 200 replies at once) so we never run the
    // owner's key past the provider's rate limit. Over the limit → skip
    // the auto-reply; the inbound still sits in the inbox for a human.
    const acctLimit = checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount
    );
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`
      );
      return;
    }

    // Ground the reply in the account's knowledge base (best-effort).
    const knowledge = await retrieveKnowledge(
      db,
      accountId,
      config,
      latestInbound
    );
    const trainingExamples = config.agentSettings.autoTrainingEnabled
      ? await retrieveTrainingExamples(db, accountId, latestInbound, 3, config.agentId)
      : [];

    const systemPrompt = buildSystemPrompt({
      userPrompt: config.systemPrompt,
      mode: 'auto_reply',
      knowledge,
      agentSettings: config.agentSettings,
      trainingExamples,
    });

    const { text, handoff, usage } = await generateReply({
      config,
      systemPrompt,
      messages,
    });

    // Record token spend on the account's BYO key. Fire-and-forget so it
    // never adds latency to the customer-facing send: `logAiUsage`
    // swallows its own errors, so the floating promise can't reject.
    // Logged regardless of handoff — the provider call happened either
    // way.
    void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage,
    });

    if (handoff || !text) {
      // The model can't (or shouldn't) answer — stop auto-replying on
      // this thread and hand it to a human. We (a) pause the bot here
      // (sticky until re-enabled), (b) route the conversation to the
      // configured handoff agent — null leaves it in the shared queue —
      // and (c) leave a short internal note so whoever picks it up has
      // context. Assigning fires the `on_conversation_assigned` trigger,
      // which notifies the agent.
      const summary = buildHandoffSummary({
        messages,
        replyCount: conv.ai_reply_count ?? 0,
      });
      const update: Record<string, unknown> = {
        ai_autoreply_disabled: true,
        ai_handoff_summary: summary,
      };
      // Only set the assignee when a target is configured AND the thread
      // isn't already owned — never stomp an existing human assignment.
      if (config.handoffAgentId && !conv.assigned_agent_id) {
        update.assigned_agent_id = config.handoffAgentId;
      }
      await db.from('conversations').update(update).eq('id', conversationId);
      return;
    }

    // Atomically claim a reply slot: the cap check + increment happen in
    // one UPDATE, so concurrent inbounds can never overshoot the cap. If
    // another inbound just took the last slot, `claimed` is false and we
    // skip the send. (We consume a slot slightly before the send lands —
    // fail-safe: under-reply rather than over-reply.)
    const { data: claimed, error: claimErr } = await db.rpc(
      'claim_ai_reply_slot',
      {
        conversation_id: conversationId,
        max_replies: config.autoReplyMaxPerConversation,
      }
    );
    if (claimErr) {
      // A real error here (vs. losing the cap race) is almost always a
      // deploy issue — e.g. `claim_ai_reply_slot` not EXECUTE-able by the
      // service role, or the migration not applied. Log it loudly: a
      // silent return makes "auto-reply never fires" undiagnosable.
      console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr);
      return;
    }
    if (claimed !== true) return; // lost the per-conversation cap race

    if (config.agentSettings.confirmReadBeforeReply) {
      await markLatestInboundAsRead({ db, accountId, conversationId, contactId, channel });
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    const speed = config.agentSettings.responseSpeed;
    const responseDelay = speed === 'fast' ? 1000
      : speed === 'normal' ? 2500
        : speed === 'slow' ? 5000
          : speed === 'custom' ? config.agentSettings.customResponseDelayMs
            : Math.min(5000, 700 + text.length * 6);
    if (responseDelay > 0) await new Promise((resolve) => setTimeout(resolve, responseDelay));

    const blocks = config.agentSettings.splitMessages
      ? splitReplyIntoBlocks(text, config.agentSettings.charactersPerBlock)
      : [text];
    let sent: Awaited<ReturnType<typeof engineSendText>> | null = null;
    for (let index = 0; index < blocks.length; index++) {
      if (index > 0 && config.agentSettings.pauseBetweenBlocksMs > 0)
        await new Promise((resolve) => setTimeout(resolve, config.agentSettings.pauseBetweenBlocksMs));
      sent = await engineSendText({
        accountId,
        userId: configOwnerUserId,
        conversationId,
        contactId,
        text: blocks[index],
        aiGenerated: true,
      });
    }
    if (!sent) return;
    if (
      config.agentSettings.followUpEnabled &&
      config.agentSettings.followUpDelaysHours.length > 0
    ) {
      await scheduleAiFollowup({
        db,
        accountId,
        conversationId,
        contactId,
        userId: configOwnerUserId,
        channel,
        anchorMessageId: sent.message_id,
        sequenceIndex: 0,
        delays: config.agentSettings.followUpDelaysHours,
        window: config.agentSettings,
      });
    }
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err);
  }
}

function splitReplyIntoBlocks(text: string, maxChars: number): string[] {
  const remaining = text.trim();
  if (!remaining) return [];
  const blocks: string[] = [];
  let rest = remaining;
  while (rest.length > maxChars && blocks.length < 9) {
    const window = rest.slice(0, maxChars + 1);
    const candidates = [window.lastIndexOf('\n'), window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '), window.lastIndexOf(' ')]
      .filter((position) => position >= Math.floor(maxChars * 0.55));
    const cut = candidates.length ? Math.max(...candidates) + (window[Math.max(...candidates)] === ' ' ? 0 : 1) : maxChars;
    const block = rest.slice(0, cut).trim();
    if (!block) break;
    blocks.push(block);
    rest = rest.slice(cut).trim();
  }
  if (rest) blocks.push(rest);
  return blocks;
}

async function markLatestInboundAsRead(args: {
  db: ReturnType<typeof supabaseAdmin>;
  accountId: string;
  conversationId: string;
  contactId: string;
  channel: string;
}) {
  const { data: message } = await args.db.from('messages')
    .select('message_id').eq('conversation_id', args.conversationId)
    .eq('sender_type', 'customer').not('message_id', 'is', null)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (typeof message?.message_id !== 'string') return;
  try {
    if (args.channel.startsWith('whatsapp_evolution')) {
      const { data: contact } = await args.db.from('contacts').select('phone').eq('id', args.contactId).maybeSingle();
      if (typeof contact?.phone !== 'string') return;
      const { data: channel } = await args.db.from('whatsapp_channels').select('evolution_instance_name, channel_key').eq('account_id', args.accountId).eq('channel_key', args.channel).maybeSingle();
      const response = await fetchQrConnector(args.accountId, 'messages/read', {
        method: 'POST', body: JSON.stringify({ phone: contact.phone, messageId: message.message_id }),
      }, channel?.evolution_instance_name ? { instanceName: channel.evolution_instance_name, channelKey: channel.channel_key } : {});
      if (!response.ok) throw new Error(`Evolution read receipt failed (${response.status})`);
      return;
    }
    let configQuery = args.db.from('whatsapp_config').select('phone_number_id, access_token').eq('account_id', args.accountId);
    const numberId = args.channel.startsWith('whatsapp_cloud:') ? args.channel.slice('whatsapp_cloud:'.length) : '';
    if (numberId) configQuery = configQuery.eq('phone_number_id', numberId);
    else configQuery = configQuery.order('created_at', { ascending: true }).limit(1);
    const { data: config } = await configQuery.maybeSingle();
    if (!config?.phone_number_id || !config.access_token) return;
    await markCloudMessageAsRead({
      phoneNumberId: config.phone_number_id,
      accessToken: decrypt(config.access_token),
      messageId: message.message_id,
    });
  } catch (error) {
    console.warn('[ai auto-reply] could not mark inbound message as read:', error instanceof Error ? error.message : 'unknown error');
  }
}
